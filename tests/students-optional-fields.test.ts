import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadFacts } from "@/lib/agent/facts";
import { getStudentFor, listStudentsFor } from "@/lib/school/access";
import { pageStudentTable } from "@/lib/school/student-table";
import { markStudentLeft, moveStudent, reactivateStudent } from "@/lib/school/admin-school";
import { splitName } from "@/lib/school/validation";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

// A student may now have no class and no date of birth. These tests check that this
// never opens a door: who can see such a student, and that nothing breaks.

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const NOW = new Date("2026-06-30T10:00:00.000Z");

beforeEach(resetDatabase);
afterAll(disconnect);

async function world() {
  const admin = await createTestUser({ role: "ADMIN" });
  const teacher = await createTestUser({ role: "TEACHER", email: "t@example.invalid" });
  const linkedParent = await createTestUser({ role: "PARENT", email: "p1@example.invalid" });
  const otherParent = await createTestUser({ role: "PARENT", email: "p2@example.invalid" });
  const klass = await prisma.class.create({ data: { name: "Hifz A" } });
  await prisma.classTeacher.create({ data: { classId: klass.id, teacherId: teacher.id, role: "MAIN" } });
  const make = (fullName: string, over: Record<string, unknown>) =>
    prisma.student.create({ data: { fullName, ...splitName(fullName), joinedOn: day("2026-01-01"), ...over } });
  const inClass = await make("Amina In Class", { classId: klass.id, dateOfBirth: day("2015-03-09") });
  const noClass = await make("Bilal No Class", { classId: null, dateOfBirth: null });
  await prisma.studentGuardian.create({ data: { studentId: noClass.id, parentId: linkedParent.id, relationship: "MOTHER", isPrimary: true } });
  return { admin, teacher, linkedParent, otherParent, klass, inClass, noClass };
}

describe("a student without a class", () => {
  it("is seen by the administrator and by the parent who is linked, and by nobody else", async () => {
    const w = await world();
    const names = async (user: { id: number; role: "ADMIN" | "TEACHER" | "PARENT" }) => (await listStudentsFor(user)).map((s) => s.fullName).sort();

    expect(await names(w.admin)).toEqual(["Amina In Class", "Bilal No Class"]);
    expect(await names(w.teacher)).toEqual(["Amina In Class"]);
    expect(await names(w.linkedParent)).toEqual(["Bilal No Class"]);
    expect(await names(w.otherParent)).toEqual([]);
  });

  it("can not be opened or found by a teacher, exactly like a student who does not exist", async () => {
    const w = await world();
    expect(await getStudentFor(w.teacher, w.noClass.id)).toBeNull();
    expect(await getStudentFor(w.otherParent, w.noClass.id)).toBeNull();
    expect(await getStudentFor(w.admin, w.noClass.id)).toMatchObject({ fullName: "Bilal No Class", class: null });
    expect((await pageStudentTable(w.admin, { search: "Bilal" })).total).toBe(1);
    expect((await pageStudentTable(w.admin, { classId: "none" })).rows.map((s) => s.fullName)).toEqual(["Bilal No Class"]);
  });

  it("can be given a class, and can leave and come back while it has none", async () => {
    const w = await world();
    expect(await markStudentLeft(w.admin.id, w.noClass.id, { reason: "moved away", leftOn: "" }, null, NOW)).toMatchObject({ ok: true });
    expect(await reactivateStudent(w.admin.id, w.noClass.id)).toMatchObject({ ok: true });
    expect(await moveStudent(w.admin.id, w.noClass.id, w.klass.id)).toMatchObject({ ok: true });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.noClass.id } })).classId).toBe(w.klass.id);
    expect((await listStudentsFor(w.teacher)).map((s) => s.fullName).sort()).toEqual(["Amina In Class", "Bilal No Class"]);
  });
});

describe("a student without a date of birth", () => {
  it("gives the agent no age instead of a wrong one", async () => {
    const w = await world();
    await seedMiniReference();
    await prisma.lesson.create({ data: { studentId: w.noClass.id, lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED" } });
    await prisma.lesson.create({ data: { studentId: w.inClass.id, lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED" } });

    expect((await loadFacts(w.noClass.id, NOW))?.facts.ageYears).toBeNull();
    expect((await loadFacts(w.inClass.id, NOW))?.facts.ageYears).toBe(11);
  });
});
