import { splitName } from "@/lib/school/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countsFor, getClassFor, getStudentFor, listClassesFor, listStudentsFor, studentScope } from "@/lib/school/access";
import { getStudentAdminDetails, listAssignableTeachers, listLinkableParents } from "@/lib/school/admin-school";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// THE AUTHORIZATION MATRIX: every kind of person against every class and
// student, for every way the app reads them. The fixture is made directly in
// the database (not with the admin code), so these tests do not depend on the
// code they check.
//
//   classes:   Hifz A (active), Hifz B (active), Old Class (not active)
//   students:  Amina (Hifz A), Bilal (Hifz B), Carim (Hifz A, has LEFT), Dina (Old Class, has left)
//   teachers:  Main (Hifz A), Assistant (Hifz A), Other (Hifz B), Idle (none), Retired (Old Class)
//   parents:   OfAmina, OfBilal, OfBoth (Amina and Bilal), OfCarim, Nobody

const D = new Date("2015-05-05T00:00:00.000Z");

type Fixture = Awaited<ReturnType<typeof build>>;
let f: Fixture;

async function build() {
  await resetDatabase();
  const user = (role: "ADMIN" | "TEACHER" | "PARENT", name: string) => createTestUser({ role, fullName: name, email: `${name.toLowerCase().replace(/\s/g, "")}@example.invalid` });

  const admin = await user("ADMIN", "Admin");
  const [tMain, tAssistant, tOther, tIdle, tRetired] = [await user("TEACHER", "Main"), await user("TEACHER", "Assistant"), await user("TEACHER", "Other"), await user("TEACHER", "Idle"), await user("TEACHER", "Retired")];
  const [pAmina, pBilal, pBoth, pCarim, pNobody] = [await user("PARENT", "OfAmina"), await user("PARENT", "OfBilal"), await user("PARENT", "OfBoth"), await user("PARENT", "OfCarim"), await user("PARENT", "Nobody")];

  const hifzA = await prisma.class.create({ data: { name: "Hifz A" } });
  const hifzB = await prisma.class.create({ data: { name: "Hifz B" } });
  const old = await prisma.class.create({ data: { name: "Old Class", isActive: false } });

  const student = (fullName: string, classId: number, left = false) =>
    prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: D, joinedOn: D, classId, ...(left ? { isActive: false, leftOn: D, leftReason: "private reason" } : {}) } });
  const amina = await student("Amina", hifzA.id);
  const bilal = await student("Bilal", hifzB.id);
  const carim = await student("Carim", hifzA.id, true);
  const dina = await student("Dina", old.id, true);

  await prisma.classTeacher.createMany({
    data: [
      { classId: hifzA.id, teacherId: tMain.id, role: "MAIN" },
      { classId: hifzA.id, teacherId: tAssistant.id, role: "ASSISTANT" },
      { classId: hifzB.id, teacherId: tOther.id, role: "MAIN" },
      { classId: old.id, teacherId: tRetired.id, role: "MAIN" },
    ],
  });
  const link = (s: { id: number }, p: { id: number }) => ({ studentId: s.id, parentId: p.id, relationship: "MOTHER" as const });
  await prisma.studentGuardian.createMany({ data: [link(amina, pAmina), link(bilal, pBilal), link(amina, pBoth), link(bilal, pBoth), link(carim, pCarim)] });

  return { admin, tMain, tAssistant, tOther, tIdle, tRetired, pAmina, pBilal, pBoth, pCarim, pNobody, hifzA, hifzB, old, amina, bilal, carim, dina };
}

beforeAll(async () => {
  f = await build();
});
afterAll(disconnect);

const names = (rows: { name?: string; fullName?: string }[]) => rows.map((r) => r.name ?? r.fullName).sort();

describe("classes: which classes a person can list", () => {
  it.each([
    ["the administrator", () => f.admin, ["Hifz A", "Hifz B", "Old Class"]],
    ["the main teacher of Hifz A", () => f.tMain, ["Hifz A"]],
    ["the assistant teacher of Hifz A", () => f.tAssistant, ["Hifz A"]],
    ["the teacher of Hifz B", () => f.tOther, ["Hifz B"]],
    ["a teacher with no class", () => f.tIdle, []],
    ["a teacher whose only class is not active", () => f.tRetired, []],
    ["a parent (parents have no class pages)", () => f.pAmina, []],
    ["a parent with two children", () => f.pBoth, []],
  ])("%s sees %j", async (_who, person, expected) => {
    expect(names(await listClassesFor(person()))).toEqual(expected);
  });
});

describe("classes: which class a person can open", () => {
  const people = () => ({ admin: f.admin, main: f.tMain, assistant: f.tAssistant, other: f.tOther, idle: f.tIdle, retired: f.tRetired, parent: f.pAmina, parentOfBoth: f.pBoth });
  const classes = () => ({ A: f.hifzA.id, B: f.hifzB.id, old: f.old.id });

  // [person, class] -> may open?
  it.each([
    ["admin", "A", true], ["admin", "B", true], ["admin", "old", true],
    ["main", "A", true], ["main", "B", false], ["main", "old", false],
    ["assistant", "A", true], ["assistant", "B", false], ["assistant", "old", false],
    ["other", "A", false], ["other", "B", true], ["other", "old", false],
    ["idle", "A", false], ["idle", "B", false], ["idle", "old", false],
    ["retired", "A", false], ["retired", "B", false], ["retired", "old", false],
    ["parent", "A", false], ["parent", "B", false], ["parent", "old", false],
    ["parentOfBoth", "A", false], ["parentOfBoth", "B", false], ["parentOfBoth", "old", false],
  ] as const)("%s opening class %s: %s", async (person, cls, allowed) => {
    const result = await getClassFor(people()[person], classes()[cls]);
    expect(result !== null).toBe(allowed);
  });

  it("a class that does not exist looks the same as one the person may not open", async () => {
    expect(await getClassFor(f.tMain, 999999)).toBeNull();
    expect(await getClassFor(f.tMain, f.hifzB.id)).toBeNull();
  });

  it("a teacher sees the students who are still at the school; the administrator also sees who left", async () => {
    expect(names((await getClassFor(f.tMain, f.hifzA.id))!.students)).toEqual(["Amina"]);
    expect(names((await getClassFor(f.admin, f.hifzA.id))!.students)).toEqual(["Amina", "Carim"]);
  });
});

describe("students: which students a person can list", () => {
  it.each([
    ["the administrator", () => f.admin, ["Amina", "Bilal", "Carim", "Dina"]],
    ["the main teacher of Hifz A", () => f.tMain, ["Amina"]],
    ["the assistant teacher of Hifz A", () => f.tAssistant, ["Amina"]],
    ["the teacher of Hifz B", () => f.tOther, ["Bilal"]],
    ["a teacher with no class", () => f.tIdle, []],
    ["a teacher of a class that is not active", () => f.tRetired, []],
    ["the parent of Amina", () => f.pAmina, ["Amina"]],
    ["the parent of Bilal", () => f.pBilal, ["Bilal"]],
    ["the parent of both", () => f.pBoth, ["Amina", "Bilal"]],
    ["the parent of a child who has left", () => f.pCarim, ["Carim"]],
    ["a parent with no children linked", () => f.pNobody, []],
  ])("%s sees %j", async (_who, person, expected) => {
    expect(names(await listStudentsFor(person()))).toEqual(expected);
  });

  it("the class filter can only narrow, never widen, what a person sees", async () => {
    expect(names(await listStudentsFor(f.tMain, { classId: f.hifzA.id }))).toEqual(["Amina"]);
    expect(await listStudentsFor(f.tMain, { classId: f.hifzB.id })).toEqual([]);
    expect(await listStudentsFor(f.pAmina, { classId: f.hifzB.id })).toEqual([]);
  });

  it("the left filter works inside the person's scope", async () => {
    expect(names(await listStudentsFor(f.admin, { left: true }))).toEqual(["Carim", "Dina"]);
    expect(names(await listStudentsFor(f.admin, { left: false }))).toEqual(["Amina", "Bilal"]);
    expect(await listStudentsFor(f.tMain, { left: true })).toEqual([]);
  });
});

describe("students: which student a person can open", () => {
  const people = () => ({ admin: f.admin, main: f.tMain, assistant: f.tAssistant, other: f.tOther, idle: f.tIdle, retired: f.tRetired, pAmina: f.pAmina, pBilal: f.pBilal, pBoth: f.pBoth, pCarim: f.pCarim, pNobody: f.pNobody });
  const students = () => ({ amina: f.amina.id, bilal: f.bilal.id, carim: f.carim.id, dina: f.dina.id });

  it.each([
    ["admin", "amina", true], ["admin", "bilal", true], ["admin", "carim", true], ["admin", "dina", true],
    ["main", "amina", true], ["main", "bilal", false], ["main", "carim", false], ["main", "dina", false],
    ["assistant", "amina", true], ["assistant", "bilal", false], ["assistant", "carim", false], ["assistant", "dina", false],
    ["other", "amina", false], ["other", "bilal", true], ["other", "carim", false], ["other", "dina", false],
    ["idle", "amina", false], ["idle", "bilal", false], ["idle", "carim", false], ["idle", "dina", false],
    ["retired", "amina", false], ["retired", "bilal", false], ["retired", "carim", false], ["retired", "dina", false],
    ["pAmina", "amina", true], ["pAmina", "bilal", false], ["pAmina", "carim", false], ["pAmina", "dina", false],
    ["pBilal", "amina", false], ["pBilal", "bilal", true], ["pBilal", "carim", false], ["pBilal", "dina", false],
    ["pBoth", "amina", true], ["pBoth", "bilal", true], ["pBoth", "carim", false], ["pBoth", "dina", false],
    ["pCarim", "amina", false], ["pCarim", "bilal", false], ["pCarim", "carim", true], ["pCarim", "dina", false],
    ["pNobody", "amina", false], ["pNobody", "bilal", false], ["pNobody", "carim", false], ["pNobody", "dina", false],
  ] as const)("%s opening %s: %s", async (person, student, allowed) => {
    const result = await getStudentFor(people()[person], students()[student]);
    expect(result !== null).toBe(allowed);
  });

  it("a student that does not exist looks the same as one the person may not open", async () => {
    expect(await getStudentFor(f.pAmina, 999999)).toBeNull();
    expect(await getStudentFor(f.pAmina, f.bilal.id)).toBeNull();
  });

  it("what a teacher or parent gets back has no date of birth, leaving reason or parent contact details", async () => {
    for (const person of [f.tMain, f.pAmina, f.pCarim]) {
      const student = await getStudentFor(person, person === f.pCarim ? f.carim.id : f.amina.id);
      const text = JSON.stringify(student);
      expect(student).not.toBeNull();
      expect(student).not.toHaveProperty("dateOfBirth");
      expect(student).not.toHaveProperty("leftReason");
      expect(student).not.toHaveProperty("guardians");
      expect(text).not.toContain("private reason");
      expect(text).not.toContain("@example.invalid");
    }
  });
});

describe("the role decides first, the links second", () => {
  it("a parent who is also listed as a teacher of a class still has no class access", async () => {
    await prisma.classTeacher.create({ data: { classId: f.hifzB.id, teacherId: f.pNobody.id, role: "ASSISTANT" } });
    try {
      expect(await listClassesFor(f.pNobody)).toEqual([]);
      expect(await getClassFor(f.pNobody, f.hifzB.id)).toBeNull();
      expect(await listStudentsFor(f.pNobody)).toEqual([]);
    } finally {
      await prisma.classTeacher.delete({ where: { classId_teacherId: { classId: f.hifzB.id, teacherId: f.pNobody.id } } });
    }
  });

  it("a teacher who is also linked as a parent gets no student through that link", async () => {
    await prisma.studentGuardian.create({ data: { studentId: f.bilal.id, parentId: f.tIdle.id, relationship: "OTHER" } });
    try {
      expect(await listStudentsFor(f.tIdle)).toEqual([]);
      expect(await getStudentFor(f.tIdle, f.bilal.id)).toBeNull();
    } finally {
      await prisma.studentGuardian.delete({ where: { studentId_parentId: { studentId: f.bilal.id, parentId: f.tIdle.id } } });
    }
  });

  it("an unknown role gets nothing (fails closed)", async () => {
    const stranger = { id: f.admin.id, role: "SOMETHING_ELSE" } as never;
    expect(await listStudentsFor(stranger)).toEqual([]);
    expect(await listClassesFor(stranger)).toEqual([]);
    expect(studentScope(stranger)).toEqual({ id: { in: [] } });
  });
});

describe("access follows the links at once", () => {
  it("a parent loses a child the moment the link is removed, and gets it back when it is added again", async () => {
    await prisma.studentGuardian.delete({ where: { studentId_parentId: { studentId: f.amina.id, parentId: f.pAmina.id } } });
    expect(await getStudentFor(f.pAmina, f.amina.id)).toBeNull();
    expect(await listStudentsFor(f.pAmina)).toEqual([]);

    await prisma.studentGuardian.create({ data: { studentId: f.amina.id, parentId: f.pAmina.id, relationship: "MOTHER" } });
    expect(await getStudentFor(f.pAmina, f.amina.id)).not.toBeNull();
  });

  it("a teacher loses a class the moment they are unassigned", async () => {
    await prisma.classTeacher.delete({ where: { classId_teacherId: { classId: f.hifzB.id, teacherId: f.tOther.id } } });
    try {
      expect(await getClassFor(f.tOther, f.hifzB.id)).toBeNull();
      expect(await getStudentFor(f.tOther, f.bilal.id)).toBeNull();
    } finally {
      await prisma.classTeacher.create({ data: { classId: f.hifzB.id, teacherId: f.tOther.id, role: "MAIN" } });
    }
  });

  it("a teacher loses a student who moves to another class", async () => {
    await prisma.student.update({ where: { id: f.amina.id }, data: { classId: f.hifzB.id } });
    try {
      expect(await getStudentFor(f.tMain, f.amina.id)).toBeNull();
      expect(await getStudentFor(f.tOther, f.amina.id)).not.toBeNull();
    } finally {
      await prisma.student.update({ where: { id: f.amina.id }, data: { classId: f.hifzA.id } });
    }
  });
});

describe("dashboard counts stay inside the person's scope", () => {
  it.each([
    ["the administrator", () => f.admin, { classes: 2, students: 2 }],
    ["the main teacher", () => f.tMain, { classes: 1, students: 1 }],
    ["the teacher of a class that is not active", () => f.tRetired, { classes: 0, students: 0 }],
    ["the parent of both", () => f.pBoth, { classes: 0, students: 2 }],
    ["the parent of a child who has left", () => f.pCarim, { classes: 0, students: 0 }],
    ["a parent with no children", () => f.pNobody, { classes: 0, students: 0 }],
  ])("%s", async (_who, person, expected) => {
    expect(await countsFor(person())).toEqual(expected);
  });
});

describe("the administrator's own reads refuse everyone else", () => {
  it("shows contact details and the date of birth only to an administrator", async () => {
    const details = await getStudentAdminDetails(f.admin, f.amina.id);
    expect(details?.guardians.map((g) => g.parent.fullName).sort()).toEqual(["OfAmina", "OfBoth"]);
    expect(details?.dateOfBirth).toEqual(D);
    expect((await listAssignableTeachers(f.admin)).length).toBe(5);
    expect((await listLinkableParents(f.admin)).length).toBe(5);

    for (const person of [f.tMain, f.pAmina]) {
      await expect(getStudentAdminDetails(person, f.amina.id)).rejects.toThrow("Only an administrator");
      await expect(listAssignableTeachers(person)).rejects.toThrow("Only an administrator");
      await expect(listLinkableParents(person)).rejects.toThrow("Only an administrator");
    }
  });
});
