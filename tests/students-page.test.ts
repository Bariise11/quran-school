import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { STUDENT_PAGE_SIZE, pageStudentsFor } from "@/lib/school/access";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The students table: the search, the filters and the paging, inside each person's own scope.

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let f: Awaited<ReturnType<typeof build>>;

async function build() {
  await resetDatabase();
  const admin = await createTestUser({ role: "ADMIN", email: "admin@example.invalid" });
  const teacher = await createTestUser({ role: "TEACHER", email: "teacher@example.invalid" });
  const parent = await createTestUser({ role: "PARENT", email: "parent@example.invalid" });
  const mine = await prisma.class.create({ data: { name: "Mine" } });
  const other = await prisma.class.create({ data: { name: "Other" } });
  await prisma.classTeacher.create({ data: { classId: mine.id, teacherId: teacher.id, role: "MAIN" } });
  const student = (fullName: string, classId: number, over: Record<string, unknown> = {}) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId, ...over } });
  const amina = await student("Amina Yusuf", mine.id);
  const aminah = await student("Aminah Noor", other.id);
  const bilal = await student("Bilal Omar", mine.id);
  const gone = await student("Gone Student", mine.id, { isActive: false, leftOn: day("2026-11-01") });
  await prisma.studentGuardian.create({ data: { studentId: amina.id, parentId: parent.id, relationship: "MOTHER", isPrimary: true } });
  return { admin, teacher, parent, mine, other, amina, aminah, bilal, gone };
}

beforeEach(async () => {
  f = await build();
});
afterAll(disconnect);

const names = (r: Awaited<ReturnType<typeof pageStudentsFor>>) => r.rows.map((s) => s.fullName);

describe("search and filters", () => {
  it("lists the students at the school by default, in name order, with the number of linked parents", async () => {
    const r = await pageStudentsFor(f.admin);
    expect(names(r)).toEqual(["Amina Yusuf", "Aminah Noor", "Bilal Omar"]);
    expect(r.rows.map((s) => s._count.guardians)).toEqual([1, 0, 0]);
    expect(r).toMatchObject({ total: 3, page: 1, pages: 1, from: 1, to: 3 });
  });

  it("searches part of a name, ignoring capital letters", async () => {
    expect(names(await pageStudentsFor(f.admin, { search: "amin" }))).toEqual(["Amina Yusuf", "Aminah Noor"]);
    expect(names(await pageStudentsFor(f.admin, { search: "  BILAL " }))).toEqual(["Bilal Omar"]);
    expect(names(await pageStudentsFor(f.admin, { search: "nobody" }))).toEqual([]);
  });

  it("treats quote marks and SQL in the search as plain text", async () => {
    expect(await pageStudentsFor(f.admin, { search: "x'; DROP TABLE students; --" })).toMatchObject({ total: 0 });
    expect(await prisma.student.count()).toBe(4);
  });

  it("filters by status and by class", async () => {
    expect(names(await pageStudentsFor(f.admin, { status: "left" }))).toEqual(["Gone Student"]);
    expect(names(await pageStudentsFor(f.admin, { status: "all" }))).toHaveLength(4);
    expect(names(await pageStudentsFor(f.admin, { classId: f.other.id }))).toEqual(["Aminah Noor"]);
    expect(names(await pageStudentsFor(f.admin, { classId: f.mine.id, search: "amin" }))).toEqual(["Amina Yusuf"]);
  });
});

describe("who may see which students", () => {
  it("a teacher gets only the students of their own classes, even when searching for another class", async () => {
    expect(names(await pageStudentsFor(f.teacher))).toEqual(["Amina Yusuf", "Bilal Omar"]);
    expect(names(await pageStudentsFor(f.teacher, { classId: f.other.id }))).toEqual([]);
    expect(names(await pageStudentsFor(f.teacher, { search: "Aminah" }))).toEqual([]);
  });

  it("a parent gets only their linked children", async () => {
    expect(names(await pageStudentsFor(f.parent))).toEqual(["Amina Yusuf"]);
  });
});

describe("paging", () => {
  async function addMany(count: number) {
    await prisma.student.createMany({
      data: Array.from({ length: count }, (_, i) => ({ fullName: `Pupil ${String(i).padStart(3, "0")}`, ...splitName(`Pupil ${String(i).padStart(3, "0")}`), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: f.mine.id })),
    });
  }

  it("shows one page at a time and says which rows these are", async () => {
    await addMany(STUDENT_PAGE_SIZE + 5); // 3 + 20 = 23 at the school
    const first = await pageStudentsFor(f.admin, { page: 1 });
    expect(first).toMatchObject({ total: 23, pages: 2, page: 1, from: 1, to: STUDENT_PAGE_SIZE });
    expect(first.rows).toHaveLength(STUDENT_PAGE_SIZE);
    const second = await pageStudentsFor(f.admin, { page: 2 });
    expect(second).toMatchObject({ page: 2, from: STUDENT_PAGE_SIZE + 1, to: 23 });
    const firstIds = new Set(first.rows.map((s) => s.id));
    expect(second.rows.some((s) => firstIds.has(s.id))).toBe(false);
  });

  it("a page number that is too big, too small or not a number shows a real page", async () => {
    await addMany(STUDENT_PAGE_SIZE);
    expect((await pageStudentsFor(f.admin, { page: 99 })).page).toBe(2);
    expect((await pageStudentsFor(f.admin, { page: 0 })).page).toBe(1);
    expect((await pageStudentsFor(f.admin, { page: -4 })).page).toBe(1);
    expect((await pageStudentsFor(f.admin, { page: Number.NaN })).page).toBe(1);
  });

  it("no match gives zero rows and from 0 to 0", async () => {
    expect(await pageStudentsFor(f.admin, { search: "zzz" })).toMatchObject({ total: 0, pages: 1, page: 1, from: 0, to: 0, rows: [] });
  });
});
