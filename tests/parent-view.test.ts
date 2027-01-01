import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { juzRanges, getAttendanceMonth, getAttendanceMonths, getChildProgress, listApprovedPlansFor, listSharedEvaluationsFor } from "@/lib/school/parent-view";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

// THE PARENT PORTAL, read by read. "Today" is Wednesday 30 December 2026 (UTC; the school's zone is set to UTC here).
// Mini reference (tests/helpers/quran.ts): surah 1 = 7 ayahs on page 1 (juz 1); surah 2 = 6 ayahs, 1-3 on page 2 (juz 1), 4-6 on page 3 (juz 2).

const NOW = new Date("2026-12-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await seedMiniReference();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC" } });
  const user = (role: Role, name: string) => createTestUser({ role, fullName: name, email: `${name.replace(/\s/g, "")}@example.invalid` });
  const teacher = await user("TEACHER", "Teacher One");
  const admin = await user("ADMIN", "Admin");
  const mother = await user("PARENT", "Mother");
  const other = await user("PARENT", "Other Parent");
  const nobody = await user("PARENT", "Unlinked Parent");
  const cls = await prisma.class.create({ data: { name: "Class A" } });
  await prisma.classTeacher.create({ data: { classId: cls.id, teacherId: teacher.id, role: "MAIN" } });
  const child = (fullName: string, over: Record<string, unknown> = {}) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: cls.id, ...over } });
  const amina = await child("Amina");
  const left = await child("Zayd Who Left", { isActive: false, leftOn: day("2026-11-01") });
  const bilal = await child("Bilal");
  await prisma.studentGuardian.createMany({
    data: [
      { studentId: amina.id, parentId: mother.id, relationship: "MOTHER" },
      { studentId: left.id, parentId: mother.id, relationship: "MOTHER" },
      { studentId: bilal.id, parentId: other.id, relationship: "FATHER" },
    ],
  });
  const lesson = (studentId: number, over: Record<string, unknown>) =>
    prisma.lesson.create({ data: { studentId, lessonDate: day("2026-12-01"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED", ...over } });
  return { teacher, admin, mother, other, nobody, cls, amina, left, bilal, lesson };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

describe("progress: pages, juz and the current position", () => {
  it("is empty for a child with no lessons (nothing is invented)", async () => {
    expect(await getChildProgress(w.mother, w.amina.id, NOW)).toMatchObject({ pagesMemorized: 0, totalPages: 604, juzMemorized: [], memorizedPages: [], current: null });
  });

  it("counts pages and juz from passed new lessons, and names the current position", async () => {
    await w.lesson(w.amina.id, {}); // surah 1, ayahs 1-7: page 1
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-10"), surahNumber: 2, startAyah: 1, endAyah: 5 }); // page 2 and part of page 3
    const progress = await getChildProgress(w.mother, w.amina.id, NOW);
    expect(progress).toMatchObject({ pagesMemorized: 2, totalPages: 604, juzMemorized: [1], memorizedPages: [1, 2], current: { surahNumber: 2, surahName: "Test Two", ayah: 5 } }); // pages 1 and 2 are all of juz 1
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-12"), surahNumber: 2, startAyah: 6, endAyah: 6 });
    expect(await getChildProgress(w.mother, w.amina.id, NOW)).toMatchObject({ pagesMemorized: 3, juzMemorized: [1, 2], current: { surahNumber: 2, ayah: 6 } });
  });

  it("gives the map the memorized pages and where each juz starts and ends", async () => {
    await w.lesson(w.amina.id, {});
    const progress = await getChildProgress(w.mother, w.amina.id, NOW);
    expect(progress!.memorizedPages).toEqual([1]);
    expect(progress!.juzRanges).toEqual([
      { juz: 1, firstPage: 1, lastPage: 2 },
      { juz: 2, firstPage: 3, lastPage: 3 },
    ]);
  });

  it("a page shared by two juz belongs to the earlier one, so every page is in exactly one juz", () => {
    const ayah = (page: number, juz: number) => ({ page, juz });
    // juz 2 starts in the middle of page 3: page 3 holds ayahs of juz 1 and of juz 2
    const ranges = juzRanges([ayah(1, 1), ayah(2, 1), ayah(3, 1), ayah(3, 2), ayah(4, 2), ayah(5, 3)]);
    expect(ranges).toEqual([
      { juz: 1, firstPage: 1, lastPage: 3 },
      { juz: 2, firstPage: 4, lastPage: 4 },
      { juz: 3, firstPage: 5, lastPage: 5 },
    ]);
    const pages = ranges.flatMap((r) => Array.from({ length: r.lastPage - r.firstPage + 1 }, (_, i) => r.firstPage + i));
    expect(pages).toEqual([1, 2, 3, 4, 5]); // no page twice, none missing
  });

  it("a weak or incomplete lesson, a revision and a voided lesson move nothing", async () => {
    await w.lesson(w.amina.id, {});
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-10"), surahNumber: 2, startAyah: 1, endAyah: 3, status: "WEAK" });
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-11"), surahNumber: 2, startAyah: 1, endAyah: 3, status: "INCOMPLETE" });
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-12"), surahNumber: 2, startAyah: 1, endAyah: 3, lessonType: "REVISION" });
    await w.lesson(w.amina.id, { lessonDate: day("2026-12-13"), surahNumber: 2, startAyah: 1, endAyah: 3, voidedAt: NOW, voidedById: w.teacher.id });
    expect(await getChildProgress(w.mother, w.amina.id, NOW)).toMatchObject({ pagesMemorized: 1, current: { surahNumber: 1, ayah: 7 } });
  });

  it("shows only the numbers a parent may know: no lessons, results, mistakes or dates", async () => {
    const lesson = await w.lesson(w.amina.id, {});
    await prisma.mistake.create({ data: { lessonId: lesson.id, ayahNumber: 3, mistakeType: "TAJWEED" } });
    const progress = await getChildProgress(w.mother, w.amina.id, NOW);
    expect(Object.keys(progress!).sort()).toEqual(["current", "juzMemorized", "juzRanges", "memorizedPages", "pagesMemorized", "totalPages"]);
    expect(JSON.stringify(progress)).not.toMatch(/mistake|TAJWEED|PASSED|status|date|Amina|dateOfBirth/i);
  });

  it("another child's lessons never mix in", async () => {
    await w.lesson(w.bilal.id, {});
    expect(await getChildProgress(w.mother, w.amina.id, NOW)).toMatchObject({ pagesMemorized: 0, current: null });
  });
});

describe("attendance by month and by day", () => {
  const mark = (studentId: number, date: string, status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED") => prisma.attendance.create({ data: { studentId, date: day(date), status } });

  beforeEach(async () => {
    await mark(w.amina.id, "2026-12-26", "PRESENT");
    await mark(w.amina.id, "2026-12-27", "LATE");
    await mark(w.amina.id, "2026-12-28", "ABSENT");
    await mark(w.amina.id, "2026-12-29", "EXCUSED");
    await mark(w.amina.id, "2026-11-30", "PRESENT");
    await mark(w.amina.id, "2026-11-29", "ABSENT");
    await mark(w.bilal.id, "2026-12-26", "ABSENT");
  });

  it("the current month by default: each marked day in order, and the month's summary", async () => {
    const month = await getAttendanceMonth(w.mother, w.amina.id, undefined, NOW);
    expect(month).toMatchObject({ month: "2026-12", label: "December 2026", previous: "2026-11", next: null });
    expect(month!.days.map((d) => [d.date.toISOString().slice(0, 10), d.status])).toEqual([
      ["2026-12-26", "PRESENT"],
      ["2026-12-27", "LATE"],
      ["2026-12-28", "ABSENT"],
      ["2026-12-29", "EXCUSED"],
    ]);
    // present + late out of present + late + absent; the excused day is left out.
    expect(month!.summary).toMatchObject({ present: 1, late: 1, absent: 1, excused: 1, recorded: 4, ratePercent: 67 });
  });

  it("another month on request, with a way forward and back", async () => {
    const month = await getAttendanceMonth(w.mother, w.amina.id, "2026-11", NOW);
    expect(month).toMatchObject({ month: "2026-11", label: "November 2026", previous: "2026-10", next: "2026-12" });
    expect(month!.days.map((d) => d.date.toISOString().slice(0, 10))).toEqual(["2026-11-29", "2026-11-30"]);
    expect(month!.summary).toMatchObject({ present: 1, absent: 1, ratePercent: 50 });
  });

  it("a month with nothing marked is empty, with no rate (nothing is invented)", async () => {
    const month = await getAttendanceMonth(w.mother, w.amina.id, "2026-10", NOW);
    expect(month!.days).toEqual([]);
    expect(month!.summary).toMatchObject({ recorded: 0, ratePercent: null });
  });

  it.each([
    ["not a month", "banana"],
    ["a month with a bad number", "2026-13"],
    ["a date, not a month", "2026-12-01"],
    ["a month in the future", "2027-01"],
    ["a month before the child joined", "2025-12"],
    ["a month more than two years back", "2020-01"],
    ["an empty value", ""],
    ["a list of values", ["2026-11", "2026-10"]],
    ["a number", 202611],
  ])("%s means the current month", async (_name, requested) => {
    expect((await getAttendanceMonth(w.mother, w.amina.id, requested, NOW))!.month).toBe("2026-12");
  });

  it("there is no earlier month than the one the child joined in", async () => {
    expect((await getAttendanceMonth(w.mother, w.amina.id, "2026-01", NOW))!.previous).toBeNull();
    expect((await getAttendanceMonth(w.mother, w.amina.id, "2026-01", NOW))!.month).toBe("2026-01");
  });

  it("only this child's days: another child's marks never appear", async () => {
    const month = await getAttendanceMonth(w.mother, w.amina.id, undefined, NOW);
    expect(month!.days).toHaveLength(4);
    expect(await getAttendanceMonth(w.mother, w.bilal.id, undefined, NOW)).toBeNull();
  });

  it("the last six months side by side, the current one first, from the child's joining month on", async () => {
    const months = await getAttendanceMonths(w.mother, w.amina.id, NOW);
    expect(months!.map((m) => m.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
    expect(months![0]).toMatchObject({ label: "December 2026", present: 1, late: 1, absent: 1, excused: 1, recorded: 4, ratePercent: 67 });
    expect(months![1]).toMatchObject({ present: 1, absent: 1, recorded: 2, ratePercent: 50 });
    expect(months![2]).toMatchObject({ recorded: 0, ratePercent: null });
    await prisma.student.update({ where: { id: w.amina.id }, data: { joinedOn: day("2026-11-15") } });
    expect((await getAttendanceMonths(w.mother, w.amina.id, NOW))!.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
  });
});

describe("plans: approved ones only", () => {
  const plan = (studentId: number, weekStart: string, status: "PENDING" | "APPROVED" | "REJECTED", lessonSurah = 2) =>
    prisma.plan.create({
      data: {
        studentId,
        weekStart: day(weekStart),
        status,
        edited: true,
        ...(status === "PENDING" ? {} : { decidedById: w.teacher.id, decidedAt: day("2026-12-20") }),
        items: { create: [{ planDate: day(weekStart), lessonType: "NEW", surahNumber: lessonSurah, startAyah: 1, endAyah: 3, reason: "NEXT_NEW" }] },
      },
    });

  it("shows an approved plan with pages, juz and the surah name", async () => {
    await plan(w.amina.id, "2026-12-26", "APPROVED");
    const plans = await listApprovedPlansFor(w.mother, w.amina.id, NOW);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ weekStart: day("2026-12-26"), approvedOn: day("2026-12-20") });
    expect(plans[0].items).toEqual([expect.objectContaining({ lessonType: "NEW", surahName: "Test Two", startAyah: 1, endAyah: 3, firstPage: 2, lastPage: 2, juz: 1, reason: "NEXT_NEW" })]);
  });

  it("hides a pending plan and a rejected plan completely", async () => {
    await plan(w.amina.id, "2026-12-26", "PENDING");
    await plan(w.amina.id, "2026-12-19", "REJECTED");
    expect(await listApprovedPlansFor(w.mother, w.amina.id, NOW)).toEqual([]);
  });

  it("a plan that is rejected after being drafted next to an approved one never shows", async () => {
    await plan(w.amina.id, "2026-12-26", "REJECTED");
    await plan(w.amina.id, "2026-12-26", "APPROVED");
    expect((await listApprovedPlansFor(w.mother, w.amina.id, NOW)).map((p) => p.weekStart.toISOString().slice(0, 10))).toEqual(["2026-12-26"]);
  });

  it("shows the next week's plan once approved, the last four weeks, and not older plans; newest first", async () => {
    await plan(w.amina.id, "2027-01-02", "APPROVED");
    await plan(w.amina.id, "2026-12-26", "APPROVED");
    await plan(w.amina.id, "2026-12-05", "APPROVED");
    await plan(w.amina.id, "2026-11-21", "APPROVED"); // more than four weeks back
    expect((await listApprovedPlansFor(w.mother, w.amina.id, NOW)).map((p) => p.weekStart.toISOString().slice(0, 10))).toEqual(["2027-01-02", "2026-12-26", "2026-12-05"]);
  });

  it("does not tell a parent who decided, or whether a teacher edited it", async () => {
    await plan(w.amina.id, "2026-12-26", "APPROVED");
    const [first] = await listApprovedPlansFor(w.mother, w.amina.id, NOW);
    expect(Object.keys(first).sort()).toEqual(["approvedOn", "id", "items", "weekStart"]);
    expect(JSON.stringify(first)).not.toMatch(/edited|decidedBy|status|Teacher/);
  });
});

describe("teacher comments: only what the teacher chose to share", () => {
  const entry = (studentId: number, over: Record<string, unknown> = {}) =>
    prisma.studentEvaluation.create({ data: { studentId, authorId: w.teacher.id, period: "WEEK", periodStart: day("2026-12-26"), behaviorRating: 4, performanceRating: 5, note: "Shared note", shareWithParent: true, ...over } });

  it("shows a shared entry with its ratings and note", async () => {
    await entry(w.amina.id);
    expect(await listSharedEvaluationsFor(w.mother, w.amina.id)).toEqual([expect.objectContaining({ period: "WEEK", periodStart: day("2026-12-26"), behaviorRating: 4, performanceRating: 5, note: "Shared note" })]);
  });

  it("a private entry, with its ratings and its note, does not exist for a parent", async () => {
    await entry(w.amina.id, { shareWithParent: false, note: "PRIVATE note" });
    expect(await listSharedEvaluationsFor(w.mother, w.amina.id)).toEqual([]);
  });

  it("a voided entry is gone, even if it was shared", async () => {
    await entry(w.amina.id, { voidedAt: NOW, voidedById: w.teacher.id });
    expect(await listSharedEvaluationsFor(w.mother, w.amina.id)).toEqual([]);
  });

  it("a shared entry may have no note", async () => {
    await entry(w.amina.id, { note: null });
    expect((await listSharedEvaluationsFor(w.mother, w.amina.id))[0].note).toBeNull();
  });

  it("newest period first, and nothing about who wrote it", async () => {
    await entry(w.amina.id, { periodStart: day("2026-12-12"), note: "older" });
    await entry(w.amina.id, { periodStart: day("2026-12-26"), note: "newer" });
    const list = await listSharedEvaluationsFor(w.mother, w.amina.id);
    expect(list.map((e) => e.note)).toEqual(["newer", "older"]);
    expect(Object.keys(list[0]).sort()).toEqual(["behaviorRating", "id", "note", "performanceRating", "period", "periodStart"]);
    expect(JSON.stringify(list)).not.toMatch(/author|Teacher One|share/i);
  });

  it("only this child's entries, only for their own parent; teachers, administrators and unknown roles get nothing", async () => {
    await entry(w.amina.id);
    await entry(w.bilal.id, { note: "A note about the other child" });
    expect(await listSharedEvaluationsFor(w.mother, w.bilal.id)).toEqual([]);
    expect(await listSharedEvaluationsFor(w.other, w.amina.id)).toEqual([]);
    expect(await listSharedEvaluationsFor(w.nobody, w.amina.id)).toEqual([]);
    for (const who of [w.teacher, w.admin, { id: w.mother.id, role: "NOBODY" as Role }]) expect(await listSharedEvaluationsFor(who, w.amina.id)).toEqual([]);
    expect((await listSharedEvaluationsFor(w.mother, w.amina.id)).map((e) => e.note)).toEqual(["Shared note"]);
  });

  it("is lost the moment the link is removed", async () => {
    await entry(w.amina.id);
    await prisma.studentGuardian.delete({ where: { studentId_parentId: { studentId: w.amina.id, parentId: w.mother.id } } });
    expect(await listSharedEvaluationsFor(w.mother, w.amina.id)).toEqual([]);
  });
});

describe("THE SAME RULES FOR EVERYTHING: only a parent, only their own child", () => {
  beforeEach(async () => {
    await w.lesson(w.amina.id, {});
    await prisma.attendance.create({ data: { studentId: w.amina.id, date: day("2026-12-28"), status: "PRESENT" } });
    await prisma.plan.create({ data: { studentId: w.amina.id, weekStart: day("2026-12-26"), status: "APPROVED", decidedById: w.teacher.id, decidedAt: NOW, items: { create: [{ planDate: day("2026-12-26"), lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 3, reason: "NEXT_NEW" }] } } });
  });

  const everyRead = (who: { id: number; role: Role }, studentId: number) => [
    getChildProgress(who, studentId, NOW),
    getAttendanceMonth(who, studentId, undefined, NOW),
    getAttendanceMonths(who, studentId, NOW),
    listApprovedPlansFor(who, studentId, NOW),
  ];
  const nothing = [null, null, null, []];

  it("the child's own parent gets all four", async () => {
    const [progress, month, months, plans] = await Promise.all(everyRead(w.mother, w.amina.id));
    expect(progress).not.toBeNull();
    expect(month).not.toBeNull();
    expect(months).not.toBeNull();
    expect(plans).toHaveLength(1);
  });

  it("a parent of another child, and a parent with no child, get nothing", async () => {
    expect(await Promise.all(everyRead(w.other, w.amina.id))).toEqual(nothing);
    expect(await Promise.all(everyRead(w.nobody, w.amina.id))).toEqual(nothing);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of the class", () => w.teacher],
    ["an administrator", () => w.admin],
    ["an unknown role", () => ({ id: w.mother.id, role: "NOBODY" as Role })],
  ])("%s gets nothing from the parent reads (they have their own pages)", async (_name, who) => {
    expect(await Promise.all(everyRead(who(), w.amina.id))).toEqual(nothing);
  });

  it("a child that does not exist looks the same as another family's child", async () => {
    expect(await Promise.all(everyRead(w.other, w.amina.id))).toEqual(await Promise.all(everyRead(w.other, 99999)));
  });

  it("a parent loses everything the moment the link is removed, and gets it back when it is added again", async () => {
    await prisma.studentGuardian.delete({ where: { studentId_parentId: { studentId: w.amina.id, parentId: w.mother.id } } });
    expect(await Promise.all(everyRead(w.mother, w.amina.id))).toEqual(nothing);
    await prisma.studentGuardian.create({ data: { studentId: w.amina.id, parentId: w.mother.id, relationship: "MOTHER" } });
    expect((await getChildProgress(w.mother, w.amina.id, NOW))?.pagesMemorized).toBe(1);
  });

  it("a child who has left is still the parent's to see; only their own parent can", async () => {
    await prisma.lesson.create({ data: { studentId: w.left.id, lessonDate: day("2026-10-01"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED" } });
    expect((await getChildProgress(w.mother, w.left.id, NOW))?.pagesMemorized).toBe(1);
    expect(await getChildProgress(w.other, w.left.id, NOW)).toBeNull();
  });

  it("a parent with two children sees each child's own data, never the other's", async () => {
    await prisma.attendance.create({ data: { studentId: w.left.id, date: day("2026-12-28"), status: "ABSENT" } });
    expect((await getAttendanceMonth(w.mother, w.amina.id, undefined, NOW))!.days.map((d) => d.status)).toEqual(["PRESENT"]);
    expect((await getAttendanceMonth(w.mother, w.left.id, undefined, NOW))!.days.map((d) => d.status)).toEqual(["ABSENT"]);
  });
});
