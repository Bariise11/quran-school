import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { STUDENT_PAGE_SIZE, pageStudentTable, type StudentTableFilter } from "@/lib/school/student-table";
import { splitName } from "@/lib/school/validation";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The administrator's Students table: the search, the filters, the sorting and the paging.

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let f: Awaited<ReturnType<typeof build>>;

async function build() {
  await resetDatabase();
  const admin = await createTestUser({ role: "ADMIN", email: "admin@example.invalid" });
  const teacher = await createTestUser({ role: "TEACHER", email: "teacher@example.invalid" });
  const parent = await createTestUser({ role: "PARENT", email: "parent@example.invalid", fullName: "Parent One" });
  await prisma.user.update({ where: { id: parent.id }, data: { phone: "+252 61 000 0001" } });
  const mine = await prisma.class.create({ data: { name: "Mine" } });
  const other = await prisma.class.create({ data: { name: "Other" } });
  await prisma.classTeacher.create({ data: { classId: mine.id, teacherId: teacher.id, role: "MAIN" } });
  const student = (fullName: string, over: Record<string, unknown>) =>
    prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), ...over } });
  // Created in this order, so the admission numbers also run in this order.
  const amina = await student("Amina Yusuf", { classId: mine.id, program: "HIFZ", gender: "FEMALE", joinedOn: day("2025-09-01") });
  const aminah = await student("Aminah Noor", { classId: other.id, program: "NAZRAH", joinedOn: day("2024-09-01") });
  const bilal = await student("Bilal Omar", { classId: mine.id, program: "TAJWEED", joinedOn: day("2026-01-01") });
  const gone = await student("Gone Student", { classId: mine.id, isActive: false, leftOn: day("2026-11-01") });
  const classless = await student("Classless Kid", { classId: null, dateOfBirth: null, joinedOn: day("2026-03-01") });
  await prisma.studentGuardian.create({ data: { studentId: amina.id, parentId: parent.id, relationship: "MOTHER", isPrimary: true } });
  await prisma.guardianContact.create({ data: { studentId: aminah.id, fullName: "Zeinab Noor", phone: "+252 61 222 3333", relationship: "MOTHER", isPrimary: true } });
  return { admin, teacher, parent, mine, other, amina, aminah, bilal, gone, classless };
}

beforeEach(async () => {
  f = await build();
});
afterAll(disconnect);

const names = async (filter: StudentTableFilter = {}) => (await pageStudentTable(f.admin, filter)).rows.map((s) => s.fullName);

describe("the table", () => {
  it("lists every student by default, in name order, with the main guardian's name and phone", async () => {
    const r = await pageStudentTable(f.admin);
    expect(r.rows.map((s) => s.fullName)).toEqual(["Amina Yusuf", "Aminah Noor", "Bilal Omar", "Classless Kid", "Gone Student"]);
    expect(r).toMatchObject({ total: 5, page: 1, pages: 1, from: 1, to: 5, capped: false });
    expect(r.rows[0]).toMatchObject({ program: "HIFZ", className: "Mine", guardian: { name: "Parent One", phone: "+252 61 000 0001", more: 0 } });
    expect(r.rows[0].admissionNo).toMatch(/^QSA-\d{4}-\d{3,}$/);
  });

  it("shows a parent with no account (a contact) as the guardian too, and nothing for a student with none", async () => {
    const byName = Object.fromEntries((await pageStudentTable(f.admin)).rows.map((s) => [s.fullName, s]));
    expect(byName["Aminah Noor"].guardian).toEqual({ name: "Zeinab Noor", phone: "+252 61 222 3333", more: 0 });
    expect(byName["Bilal Omar"].guardian).toBeNull();
    expect(byName["Classless Kid"].className).toBeNull();
  });

  it("names the main contact and counts the others, accounts and contacts together", async () => {
    const other = await createTestUser({ role: "PARENT", email: "p2@example.invalid", fullName: "Second Parent" });
    await prisma.studentGuardian.create({ data: { studentId: f.bilal.id, parentId: other.id, relationship: "FATHER", isPrimary: false } });
    await prisma.guardianContact.create({ data: { studentId: f.bilal.id, fullName: "Contact Main", phone: "+252 61 999 0000", relationship: "MOTHER", isPrimary: true } });
    const bilal = (await pageStudentTable(f.admin)).rows.find((s) => s.id === f.bilal.id);
    expect(bilal?.guardian).toEqual({ name: "Contact Main", phone: "+252 61 999 0000", more: 1 });
  });
});

describe("search", () => {
  it("finds part of a name, ignoring capital letters and spaces around", async () => {
    expect(await names({ search: "amin" })).toEqual(["Amina Yusuf", "Aminah Noor"]);
    expect(await names({ search: "  BILAL " })).toEqual(["Bilal Omar"]);
    expect(await names({ search: "nobody" })).toEqual([]);
  });

  it("finds a student by the admission number, whole or in part", async () => {
    const no = (await pageStudentTable(f.admin)).rows.find((s) => s.id === f.bilal.id)!.admissionNo;
    expect(await names({ search: no.toLowerCase() })).toEqual(["Bilal Omar"]);
    expect(await names({ search: "QSA-" })).toHaveLength(5);
  });

  it("treats quote marks and SQL in the search as plain text", async () => {
    expect(await pageStudentTable(f.admin, { search: "x'; DROP TABLE students; --" })).toMatchObject({ total: 0 });
    expect(await prisma.student.count()).toBe(5);
  });
});

describe("filters", () => {
  it("filters by status and by archived (a student who left)", async () => {
    expect(await names({ status: "left" })).toEqual(["Gone Student"]);
    expect(await names({ status: "active" })).toHaveLength(4);
    expect(await names({ archived: "yes" })).toEqual(["Gone Student"]);
    expect(await names({ archived: "no" })).toHaveLength(4);
    expect(await names({ status: "left", archived: "no" })).toEqual([]);
  });

  it("filters by program, including students whose program is not set", async () => {
    expect(await names({ program: "HIFZ" })).toEqual(["Amina Yusuf"]);
    expect(await names({ program: "none" })).toEqual(["Classless Kid", "Gone Student"]);
  });

  it("filters by class, including students with no class yet", async () => {
    expect(await names({ classId: f.other.id })).toEqual(["Aminah Noor"]);
    expect(await names({ classId: "none" })).toEqual(["Classless Kid"]);
    expect(await names({ classId: f.mine.id, search: "amin" })).toEqual(["Amina Yusuf"]);
  });
});

describe("sorting", () => {
  it("sorts by name, both ways", async () => {
    expect((await names({ sort: "name", dir: "desc" }))[0]).toBe("Gone Student");
  });

  it("sorts by admission number in the order the students were added", async () => {
    expect(await names({ sort: "admission" })).toEqual(["Amina Yusuf", "Aminah Noor", "Bilal Omar", "Gone Student", "Classless Kid"]);
    expect((await names({ sort: "admission", dir: "desc" }))[0]).toBe("Classless Kid");
  });

  it("sorts by program by its name, with the students who have none always last", async () => {
    expect(await names({ sort: "program" })).toEqual(["Amina Yusuf", "Aminah Noor", "Bilal Omar", "Classless Kid", "Gone Student"]); // Hifz, Nazrah, Tajweed, then the two without
    expect(await names({ sort: "program", dir: "desc" })).toEqual(["Bilal Omar", "Aminah Noor", "Amina Yusuf", "Classless Kid", "Gone Student"]);
  });

  it("sorts by class, the student with no class always last", async () => {
    expect((await names({ sort: "class" })).at(-1)).toBe("Classless Kid");
    expect((await names({ sort: "class", dir: "desc" })).at(-1)).toBe("Classless Kid");
    expect((await names({ sort: "class" }))[0]).toBe("Amina Yusuf"); // class Mine, then by name
  });

  it("sorts by the main guardian's name, the students with none last", async () => {
    const order = await names({ sort: "guardian" });
    expect(order.slice(0, 2)).toEqual(["Amina Yusuf", "Aminah Noor"]); // Parent One, Zeinab Noor
    expect(order.slice(2)).toEqual(["Bilal Omar", "Classless Kid", "Gone Student"]);
    expect((await names({ sort: "guardian", dir: "desc" })).slice(0, 2)).toEqual(["Aminah Noor", "Amina Yusuf"]);
  });

  it("sorts by the enrolment date and by status", async () => {
    expect((await names({ sort: "enrolled" }))[0]).toBe("Aminah Noor"); // 2024
    expect((await names({ sort: "enrolled", dir: "desc" }))[0]).toBe("Classless Kid"); // March 2026
    expect((await names({ sort: "status" })).at(-1)).toBe("Gone Student");
    expect((await names({ sort: "status", dir: "desc" }))[0]).toBe("Gone Student");
  });

  it("keeps the filters while sorting", async () => {
    expect(await names({ status: "active", sort: "name", dir: "desc" })).toEqual(["Classless Kid", "Bilal Omar", "Aminah Noor", "Amina Yusuf"]);
  });
});

describe("who may read it", () => {
  it("refuses a teacher and a parent: the table shows the parents' phone numbers", async () => {
    await expect(pageStudentTable(f.teacher)).rejects.toThrow("Only an administrator");
    await expect(pageStudentTable(f.parent)).rejects.toThrow("Only an administrator");
    await expect(pageStudentTable({ id: f.admin.id, role: "PARENT" })).rejects.toThrow("Only an administrator");
  });
});

describe("paging", () => {
  async function addMany(count: number) {
    await prisma.student.createMany({
      data: Array.from({ length: count }, (_, i) => ({ fullName: `Pupil ${String(i).padStart(3, "0")}`, ...splitName(`Pupil ${String(i).padStart(3, "0")}`), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: f.mine.id })),
    });
  }

  it("shows one page at a time and says which rows these are", async () => {
    await addMany(STUDENT_PAGE_SIZE + 5); // 5 + 25 = 30 students
    const first = await pageStudentTable(f.admin, { page: 1 });
    expect(first).toMatchObject({ total: 30, pages: 2, page: 1, from: 1, to: STUDENT_PAGE_SIZE });
    expect(first.rows).toHaveLength(STUDENT_PAGE_SIZE);
    const second = await pageStudentTable(f.admin, { page: 2 });
    expect(second).toMatchObject({ page: 2, from: STUDENT_PAGE_SIZE + 1, to: 30 });
    const firstIds = new Set(first.rows.map((s) => s.id));
    expect(second.rows.some((s) => firstIds.has(s.id))).toBe(false);
  });

  it("a page number that is too big, too small or not a number shows a real page", async () => {
    await addMany(STUDENT_PAGE_SIZE);
    expect((await pageStudentTable(f.admin, { page: 99 })).page).toBe(2);
    expect((await pageStudentTable(f.admin, { page: 0 })).page).toBe(1);
    expect((await pageStudentTable(f.admin, { page: -4 })).page).toBe(1);
    expect((await pageStudentTable(f.admin, { page: Number.NaN })).page).toBe(1);
  });

  it("no match gives zero rows and from 0 to 0", async () => {
    expect(await pageStudentTable(f.admin, { search: "zzz" })).toMatchObject({ total: 0, pages: 1, page: 1, from: 0, to: 0, rows: [] });
  });
});
