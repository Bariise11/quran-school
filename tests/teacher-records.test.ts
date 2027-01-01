import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { getClassDay, getLessonFormContext, getStudentRecords } from "@/lib/school/records";
import { recordLesson, saveAttendance, voidLesson } from "@/lib/school/teacher-records";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { seedMiniReference } from "./helpers/quran";

const NOW = new Date("2026-06-30T10:00:00.000Z"); // the school's "today" is 2026-06-30 (UTC)
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type World = Awaited<ReturnType<typeof build>>;
let w: World;

// Two classes, each with its own teacher; one student in each; a parent for the
// first student; an admin. Made directly in the database.
async function build() {
  await resetDatabase();
  await seedMiniReference();
  // The settings row is not emptied by the reset, so put back the value a test may change.
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { revisionOverdueDays: 14, timezone: "UTC" } });
  const user = (role: Role, name: string, status: UserStatus = "ACTIVE") => createTestUser({ role, status, fullName: name, email: `${name}@example.invalid` });
  const admin = await user("ADMIN", "admin");
  const t1 = await user("TEACHER", "t1");
  const t2 = await user("TEACHER", "t2");
  const parent = await user("PARENT", "parent");
  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.classTeacher.createMany({
    data: [
      { classId: classA.id, teacherId: t1.id, role: "MAIN" },
      { classId: classB.id, teacherId: t2.id, role: "MAIN" },
    ],
  });
  const student = (fullName: string, classId: number) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-01-01"), joinedOn: day("2026-01-01"), classId } });
  const s1 = await student("Student One", classA.id);
  const s1b = await student("Student Two", classA.id);
  const s2 = await student("Student Three", classB.id);
  await prisma.studentGuardian.create({ data: { studentId: s1.id, parentId: parent.id, relationship: "MOTHER" } });
  return { admin, t1, t2, parent, classA, classB, s1, s1b, s2 };
}

// The same fixture is rebuilt for each test: the data tests change it.
beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const lessonForm = (studentId: number, over: Record<string, string> = {}) => ({
  studentId: String(studentId),
  lessonDate: "2026-06-29",
  surahNumber: "1",
  startAyah: "1",
  endAyah: "5",
  lessonType: "NEW",
  status: "PASSED",
  forgotten: "",
  tajweed: "",
  pronunciation: "",
  skipped: "",
  ...over,
});
const counts = async () => ({ lessons: await prisma.lesson.count(), mistakes: await prisma.mistake.count(), attendance: await prisma.attendance.count(), audit: await prisma.auditLog.count() });
const NOTHING = { lessons: 0, mistakes: 0, attendance: 0, audit: 0 };

describe("recording a lesson", () => {
  it("saves the lesson and its mistakes, and one audit entry with numbers only", async () => {
    const result = await recordLesson(w.t1, lessonForm(w.s1.id, { forgotten: "2, 4", tajweed: "3", skipped: "5" }), "10.0.0.1", NOW);
    expect(result).toMatchObject({ ok: true, classId: w.classA.id });

    const lesson = await prisma.lesson.findFirstOrThrow({ include: { mistakes: { orderBy: [{ mistakeType: "asc" }, { ayahNumber: "asc" }] } } });
    expect(lesson).toMatchObject({ studentId: w.s1.id, lessonDate: day("2026-06-29"), surahNumber: 1, startAyah: 1, endAyah: 5, lessonType: "NEW", status: "PASSED", voidedAt: null });
    expect(lesson.mistakes.map((m) => [m.mistakeType, m.ayahNumber])).toEqual([
      ["FORGOTTEN", 2],
      ["FORGOTTEN", 4],
      ["TAJWEED", 3],
      ["SKIPPED", 5],
    ]);

    const audit = await prisma.auditLog.findMany();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: w.t1.id, action: "LESSON_RECORDED", entityType: "student", entityId: String(w.s1.id), ipAddress: "10.0.0.1" });
    expect(JSON.stringify(audit[0])).not.toMatch(/Student One|t1@example/);
  });

  it("accepts a lesson of today, and ayah numbers typed with Arabic digits", async () => {
    const result = await recordLesson(w.t1, lessonForm(w.s1.id, { lessonDate: "2026-06-30", startAyah: "١", endAyah: "٣", forgotten: "٢" }), null, NOW);
    expect(result.ok).toBe(true);
    expect(await prisma.mistake.count()).toBe(1);
  });

  it("a lesson with no mistakes saves no mistake rows", async () => {
    await recordLesson(w.t1, lessonForm(w.s1.id), null, NOW);
    expect(await counts()).toEqual({ lessons: 1, mistakes: 0, attendance: 0, audit: 1 });
  });

  describe("who may record", () => {
    it.each<[string, () => { id: number; role: Role }]>([
      ["a teacher of another class", () => w.t2],
      ["an administrator", () => w.admin],
      ["a parent of that very student", () => w.parent],
    ])("refuses %s and saves nothing", async (_name, who) => {
      const result = await recordLesson(who(), lessonForm(w.s1.id), null, NOW);
      expect(result.ok).toBe(false);
      expect(await counts()).toEqual(NOTHING);
    });

    it.each<[string, UserStatus]>([
      ["suspended", "SUSPENDED"],
      ["removed", "REMOVED"],
      ["pending", "PENDING"],
    ])("refuses a %s teacher", async (_name, status) => {
      const teacher = await createTestUser({ role: "TEACHER", status, email: "gone@example.invalid" });
      await prisma.classTeacher.create({ data: { classId: w.classA.id, teacherId: teacher.id, role: "ASSISTANT" } });
      expect(await recordLesson(teacher, lessonForm(w.s1.id), null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
      expect(await counts()).toEqual(NOTHING);
    });

    it("a teacher cannot use another person's id: the account is checked in the database, not taken from the caller", async () => {
      // The caller CLAIMS to be a teacher, but this id is the parent's.
      const result = await recordLesson({ id: w.parent.id, role: "TEACHER" }, lessonForm(w.s1.id), null, NOW);
      expect(result).toMatchObject({ ok: false, reason: "not_allowed" });
      expect(await counts()).toEqual(NOTHING);
    });

    it("refuses a student who has left, a closed class, and a teacher who was unassigned", async () => {
      await prisma.student.update({ where: { id: w.s1b.id }, data: { isActive: false, leftOn: day("2026-06-01") } });
      expect(await recordLesson(w.t1, lessonForm(w.s1b.id), null, NOW)).toMatchObject({ ok: false, reason: "not_found" });

      await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: false } });
      expect(await recordLesson(w.t1, lessonForm(w.s1.id), null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
      await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: true } });

      await prisma.classTeacher.delete({ where: { classId_teacherId: { classId: w.classA.id, teacherId: w.t1.id } } });
      expect(await recordLesson(w.t1, lessonForm(w.s1.id), null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
      expect(await counts()).toEqual(NOTHING);
    });

    it("a student that does not exist looks the same as one in another class", async () => {
      const other = await recordLesson(w.t1, lessonForm(w.s2.id), null, NOW);
      const missing = await recordLesson(w.t1, lessonForm(99999), null, NOW);
      const bad = await recordLesson(w.t1, lessonForm(0, { studentId: "abc" }), null, NOW);
      expect(other).toEqual(missing);
      expect(bad).toMatchObject({ ok: false, reason: "not_found" });
    });
  });

  describe("what is refused, with a message under the right field", () => {
    const fieldErrors = async (over: Record<string, string>) => {
      const result = await recordLesson(w.t1, lessonForm(w.s1.id, over), null, NOW);
      expect(await counts()).toEqual(NOTHING);
      return result.ok === false && result.reason === "invalid_input" ? Object.keys(result.fieldErrors) : result;
    };

    it("an ayah beyond the end of the surah", async () => expect(await fieldErrors({ startAyah: "5", endAyah: "8" })).toEqual(["endAyah"]));
    it("a surah that is not in the reference table", async () => expect(await fieldErrors({ surahNumber: "3" })).toEqual(["endAyah"]));
    it("a last ayah before the first", async () => expect(await fieldErrors({ startAyah: "4", endAyah: "2" })).toEqual(["endAyah"]));
    it("a mistake outside the lesson", async () => expect(await fieldErrors({ forgotten: "6" })).toEqual(["forgotten"]));
    it("a lesson in the future", async () => expect(await fieldErrors({ lessonDate: "2026-07-02" })).toEqual(["lessonDate"]));
    it("a lesson more than 31 days ago", async () => expect(await fieldErrors({ lessonDate: "2026-05-01" })).toEqual(["lessonDate"]));
    it("a lesson before the student joined", async () => {
      await prisma.student.update({ where: { id: w.s1.id }, data: { joinedOn: day("2026-06-20") } });
      expect(await fieldErrors({ lessonDate: "2026-06-10" })).toEqual(["lessonDate"]);
    });
    it("no result chosen", async () => expect(await fieldErrors({ status: "" })).toEqual(["status"]));
  });
});

describe("the database refuses impossible lessons even if the code is bypassed", () => {
  const insertLesson = (over: Record<string, unknown> = {}) =>
    prisma.lesson.create({ data: { studentId: w.s1.id, lessonDate: day("2026-06-29"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED", ...over } });

  it("accepts the last real ayah of a surah", async () => {
    await expect(insertLesson()).resolves.toBeTruthy();
  });
  it("refuses an end ayah beyond the surah", async () => {
    await expect(insertLesson({ endAyah: 8 })).rejects.toThrow(/does not exist in surah 1/);
  });
  it("refuses a surah missing from the reference table", async () => {
    await expect(insertLesson({ surahNumber: 3, endAyah: 1 })).rejects.toThrow(/does not exist in surah 3/);
  });
  it("refuses a mistake outside the lesson's ayahs, and accepts one inside", async () => {
    const lesson = await insertLesson({ startAyah: 2, endAyah: 4 });
    await expect(prisma.mistake.create({ data: { lessonId: lesson.id, ayahNumber: 5, mistakeType: "TAJWEED" } })).rejects.toThrow(/not inside lesson/);
    await expect(prisma.mistake.create({ data: { lessonId: lesson.id, ayahNumber: 1, mistakeType: "TAJWEED" } })).rejects.toThrow(/not inside lesson/);
    await expect(prisma.mistake.create({ data: { lessonId: lesson.id, ayahNumber: 4, mistakeType: "TAJWEED" } })).resolves.toBeTruthy();
  });
  it("a voided lesson must say who voided it, and a normal one must not", async () => {
    const lesson = await insertLesson();
    await expect(prisma.lesson.update({ where: { id: lesson.id }, data: { voidedAt: NOW } })).rejects.toThrow(/lessons_void_consistent/);
    await expect(prisma.lesson.update({ where: { id: lesson.id }, data: { voidedById: w.t1.id } })).rejects.toThrow(/lessons_void_consistent/);
    await expect(prisma.lesson.update({ where: { id: lesson.id }, data: { voidedAt: NOW, voidedById: w.t1.id } })).resolves.toBeTruthy();
  });
});

describe("voiding a lesson", () => {
  const record = async () => {
    await recordLesson(w.t1, lessonForm(w.s1.id, { forgotten: "2" }), null, NOW);
    return prisma.lesson.findFirstOrThrow();
  };

  it("keeps the lesson and its mistakes, marks who and when, and writes an audit entry", async () => {
    const lesson = await record();
    expect(await voidLesson(w.t1, lesson.id, "10.0.0.2", NOW)).toMatchObject({ ok: true, studentId: w.s1.id });
    expect(await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).toMatchObject({ voidedAt: NOW, voidedById: w.t1.id });
    expect(await prisma.mistake.count()).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "LESSON_VOIDED" } });
    expect(audit).toMatchObject({ actorId: w.t1.id, entityId: String(w.s1.id), ipAddress: "10.0.0.2" });
  });

  it("a lesson can be voided only once", async () => {
    const lesson = await record();
    await voidLesson(w.t1, lesson.id, null, NOW);
    expect(await voidLesson(w.t1, lesson.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await prisma.auditLog.count({ where: { action: "LESSON_VOIDED" } })).toBe(1);
  });

  it("two clicks at the same moment void it once", async () => {
    const lesson = await record();
    const results = await Promise.all([voidLesson(w.t1, lesson.id, null, NOW), voidLesson(w.t1, lesson.id, null, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: "LESSON_VOIDED" } })).toBe(1);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.t2],
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    const lesson = await record();
    expect((await voidLesson(who(), lesson.id, null, NOW)).ok).toBe(false);
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).voidedAt).toBeNull();
  });

  it("a lesson that does not exist looks the same as another class's lesson", async () => {
    const lesson = await record();
    expect(await voidLesson(w.t2, lesson.id, null, NOW)).toEqual(await voidLesson(w.t2, 99999, null, NOW));
  });
});

describe("saving attendance", () => {
  const marks = (...pairs: [number, string][]) => pairs.map(([studentId, status]) => ({ studentId, status }));
  const save = (who: { id: number; role: Role }, classId: number, entries: { studentId: unknown; status: unknown }[], date = "2026-06-29") => saveAttendance(who, { classId, date, entries }, "10.0.0.3", NOW);

  it("saves one mark per student and one audit entry", async () => {
    const result = await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"], [w.s1b.id, "ABSENT"]));
    expect(result).toMatchObject({ ok: true, classId: w.classA.id, saved: 2 });
    const rows = await prisma.attendance.findMany({ orderBy: { studentId: "asc" } });
    expect(rows.map((r) => [r.studentId, r.date, r.status])).toEqual([
      [w.s1.id, day("2026-06-29"), "PRESENT"],
      [w.s1b.id, day("2026-06-29"), "ABSENT"],
    ]);
    const audit = await prisma.auditLog.findMany();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "ATTENDANCE_SAVED", entityType: "class", entityId: String(w.classA.id) });
    expect(audit[0].details).toMatchObject({ date: "2026-06-29", students: 2, alreadyRecorded: 0, changed: 0 });
  });

  it("saving the same day again changes the marks and keeps one record per student", async () => {
    await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"], [w.s1b.id, "ABSENT"]));
    await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"], [w.s1b.id, "EXCUSED"]));
    expect(await prisma.attendance.count()).toBe(2);
    expect((await prisma.attendance.findFirstOrThrow({ where: { studentId: w.s1b.id } })).status).toBe("EXCUSED");
    const second = (await prisma.auditLog.findMany({ orderBy: { id: "desc" }, take: 1 }))[0];
    expect(second.details).toMatchObject({ alreadyRecorded: 2, changed: 1 });
  });

  it("the same two saves at the same moment still leave one record per student", async () => {
    await Promise.all([save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"])), save(w.t1, w.classA.id, marks([w.s1.id, "LATE"]))]);
    expect(await prisma.attendance.count()).toBe(1);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.t2],
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    expect((await save(who(), w.classA.id, marks([w.s1.id, "PRESENT"]))).ok).toBe(false);
    expect(await counts()).toEqual(NOTHING);
  });

  it("refuses a student from another class mixed into the list, and saves none of the list", async () => {
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"], [w.s2.id, "PRESENT"]))).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await counts()).toEqual(NOTHING);
  });

  it("refuses a student who has left", async () => {
    await prisma.student.update({ where: { id: w.s1b.id }, data: { isActive: false, leftOn: day("2026-06-01") } });
    expect(await save(w.t1, w.classA.id, marks([w.s1b.id, "PRESENT"]))).toMatchObject({ ok: false, reason: "invalid_target" });
  });

  it("refuses a student on a day before they joined", async () => {
    await prisma.student.update({ where: { id: w.s1.id }, data: { joinedOn: day("2026-06-20") } });
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"]), "2026-06-10")).toMatchObject({ ok: false, reason: "invalid_target" });
  });

  it.each([
    ["an unknown status", marks([1, "SICK"])],
    ["no marks", []],
    ["a student twice", marks([1, "PRESENT"], [1, "ABSENT"])],
    ["a student id that is not a number", [{ studentId: "x", status: "PRESENT" }]],
  ])("refuses %s", async (_name, entries) => {
    expect((await save(w.t1, w.classA.id, entries)).ok).toBe(false);
    expect(await counts()).toEqual(NOTHING);
  });

  it("refuses a date in the future or more than 31 days ago", async () => {
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"]), "2026-07-02")).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { date: expect.any(Array) } });
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"]), "2026-05-01")).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { date: expect.any(Array) } });
  });

  it("refuses a suspended teacher and a class that is closed", async () => {
    await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: false } });
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"]))).toMatchObject({ ok: false, reason: "not_found" });
    await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: true } });
    await prisma.user.update({ where: { id: w.t1.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: NOW } });
    expect(await save(w.t1, w.classA.id, marks([w.s1.id, "PRESENT"]))).toMatchObject({ ok: false, reason: "not_allowed" });
  });
});

describe("reading a student's records", () => {
  const record = (over: Record<string, string>, who = w.t1) => recordLesson(who, lessonForm(w.s1.id, over), null, NOW);

  it("an empty history shows empty numbers, not invented ones", async () => {
    const records = await getStudentRecords(w.t1, w.s1.id, NOW);
    expect(records?.progress).toMatchObject({ ayahsMemorized: 0, pagesMemorized: 0, juzMemorized: [], overduePages: [], lastLessonOn: null });
    expect(records?.attendance).toMatchObject({ recorded: 0, ratePercent: null });
    expect(records?.recentLessons).toEqual([]);
  });

  it("only the student's own teacher and the administrator can read them; a parent gets nothing", async () => {
    await record({});
    expect(await getStudentRecords(w.t1, w.s1.id, NOW)).not.toBeNull();
    expect(await getStudentRecords(w.admin, w.s1.id, NOW)).not.toBeNull();
    expect(await getStudentRecords(w.t2, w.s1.id, NOW)).toBeNull();
    expect(await getStudentRecords(w.parent, w.s1.id, NOW)).toBeNull();
    expect(await getStudentRecords({ id: w.t1.id, role: "NOBODY" as Role }, w.s1.id, NOW)).toBeNull();
    expect(await getStudentRecords(w.t1, 99999, NOW)).toBeNull();
  });

  it("a teacher loses the records when the student moves to another class", async () => {
    await record({});
    await prisma.student.update({ where: { id: w.s1.id }, data: { classId: w.classB.id } });
    expect(await getStudentRecords(w.t1, w.s1.id, NOW)).toBeNull();
    expect(await getStudentRecords(w.t2, w.s1.id, NOW)).not.toBeNull();
  });

  it("a lesson updates pages and juz; a voided lesson stops counting", async () => {
    await record({ startAyah: "1", endAyah: "7" }); // all of surah 1 = page 1 and juz... not all of juz 1
    await record({ surahNumber: "2", startAyah: "1", endAyah: "3" }); // page 2, completes juz 1
    let records = await getStudentRecords(w.t1, w.s1.id, NOW);
    expect(records?.progress).toMatchObject({ ayahsMemorized: 10, pagesMemorized: 2, juzMemorized: [1] });

    const second = await prisma.lesson.findFirstOrThrow({ where: { surahNumber: 2 } });
    await voidLesson(w.t1, second.id, null, NOW);
    records = await getStudentRecords(w.t1, w.s1.id, NOW);
    expect(records?.progress).toMatchObject({ ayahsMemorized: 7, pagesMemorized: 1, juzMemorized: [] });
    // The voided lesson stays visible in the history, marked as voided.
    expect(records?.recentLessons.map((l) => [l.surahNumber, l.voidedAt !== null])).toEqual([
      [2, true],
      [1, false],
    ]);
  });

  it("shows the lesson's mistakes and the surah name from the reference table", async () => {
    await record({ forgotten: "2", tajweed: "2, 3" });
    const [lesson] = (await getStudentRecords(w.t1, w.s1.id, NOW))!.recentLessons;
    expect(lesson.surahName).toBe("Test One");
    expect(lesson.mistakes.map((m) => [m.mistakeType, m.ayahNumber])).toEqual([
      ["FORGOTTEN", 2],
      ["TAJWEED", 2],
      ["TAJWEED", 3],
    ]);
  });

  it("another student's lessons never mix in", async () => {
    await recordLesson(w.t2, lessonForm(w.s2.id, { startAyah: "1", endAyah: "7" }), null, NOW);
    expect((await getStudentRecords(w.t1, w.s1.id, NOW))?.progress.ayahsMemorized).toBe(0);
  });

  it("revision becomes overdue after the school's threshold, which is read from the settings", async () => {
    await record({ startAyah: "1", endAyah: "7", lessonDate: "2026-06-17" }); // 13 days ago
    expect((await getStudentRecords(w.t1, w.s1.id, NOW))?.progress.overduePages).toEqual([]);
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { revisionOverdueDays: 13 } });
    expect((await getStudentRecords(w.t1, w.s1.id, NOW))?.progress.overduePages).toEqual([1]);
  });

  it("attendance is summarised from the recorded days only", async () => {
    await saveAttendance(w.t1, { classId: w.classA.id, date: "2026-06-29", entries: [{ studentId: w.s1.id, status: "PRESENT" }] }, null, NOW);
    await saveAttendance(w.t1, { classId: w.classA.id, date: "2026-06-28", entries: [{ studentId: w.s1.id, status: "ABSENT" }] }, null, NOW);
    expect((await getStudentRecords(w.t1, w.s1.id, NOW))?.attendance).toMatchObject({ present: 1, absent: 1, recorded: 2, ratePercent: 50, weeks: 4 });
  });
});

describe("the lesson form's starting point", () => {
  it("is empty for a student with no new lesson, and for anyone but their own teacher", async () => {
    expect((await getLessonFormContext(w.t1, w.s1.id, NOW))?.next).toBeNull();
    expect(await getLessonFormContext(w.t2, w.s1.id, NOW)).toBeNull();
    expect(await getLessonFormContext(w.admin, w.s1.id, NOW)).toBeNull();
    expect(await getLessonFormContext(w.parent, w.s1.id, NOW)).toBeNull();
  });

  it("continues after the last new lesson, in the same surah, then in the next one", async () => {
    await recordLesson(w.t1, lessonForm(w.s1.id, { startAyah: "1", endAyah: "3" }), null, NOW);
    expect((await getLessonFormContext(w.t1, w.s1.id, NOW))?.next).toEqual({ surahNumber: 1, startAyah: 4 });
    await recordLesson(w.t1, lessonForm(w.s1.id, { startAyah: "4", endAyah: "7", lessonDate: "2026-06-30" }), null, NOW);
    expect((await getLessonFormContext(w.t1, w.s1.id, NOW))?.next).toEqual({ surahNumber: 2, startAyah: 1 });
  });

  it("ignores revision lessons and voided lessons", async () => {
    await recordLesson(w.t1, lessonForm(w.s1.id, { startAyah: "1", endAyah: "2" }), null, NOW);
    await recordLesson(w.t1, lessonForm(w.s1.id, { startAyah: "3", endAyah: "6", lessonType: "REVISION", lessonDate: "2026-06-30" }), null, NOW);
    expect((await getLessonFormContext(w.t1, w.s1.id, NOW))?.next).toEqual({ surahNumber: 1, startAyah: 3 });
    await voidLesson(w.t1, (await prisma.lesson.findFirstOrThrow({ where: { lessonType: "NEW" } })).id, null, NOW);
    expect((await getLessonFormContext(w.t1, w.s1.id, NOW))?.next).toBeNull();
  });
});

describe("a class on one day", () => {
  it("shows each student's mark and lessons for that day, for the class's own teacher only", async () => {
    await saveAttendance(w.t1, { classId: w.classA.id, date: "2026-06-29", entries: [{ studentId: w.s1.id, status: "LATE" }] }, null, NOW);
    await recordLesson(w.t1, lessonForm(w.s1.id), null, NOW);
    await recordLesson(w.t1, lessonForm(w.s1.id, { lessonDate: "2026-06-28" }), null, NOW);

    const view = await getClassDay(w.t1, w.classA.id, day("2026-06-29"));
    expect(view?.students.map((s) => [s.id, s.attendance, s.lessonsToday])).toEqual([
      [w.s1.id, "LATE", 1],
      [w.s1b.id, null, 0],
    ]);
    expect(await getClassDay(w.t2, w.classA.id, day("2026-06-29"))).toBeNull();
    expect(await getClassDay(w.parent, w.classA.id, day("2026-06-29"))).toBeNull();
  });

  it("does not count a voided lesson", async () => {
    await recordLesson(w.t1, lessonForm(w.s1.id), null, NOW);
    await voidLesson(w.t1, (await prisma.lesson.findFirstOrThrow()).id, null, NOW);
    expect((await getClassDay(w.t1, w.classA.id, day("2026-06-29")))?.students[0].lessonsToday).toBe(0);
  });
});
