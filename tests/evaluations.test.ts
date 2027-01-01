import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { listEvaluationsFor, saveEvaluation, voidEvaluation } from "@/lib/school/evaluations";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Behavior and performance ratings with notes. "Today" is Wednesday 30 December 2026 (the school's zone is UTC here);
// the school week starts on Saturday, so this week began on Saturday 26 December.

const NOW = new Date("2026-12-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const SECRET_NOTE = "Private worry about the family zzq";

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC" } });
  const user = (role: Role, name: string, status: UserStatus = "ACTIVE") => createTestUser({ role, status, fullName: name, email: `${name.replace(/\s/g, "")}@example.invalid` });
  const teacher = await user("TEACHER", "Teacher One");
  const assistant = await user("TEACHER", "Assistant Teacher");
  const other = await user("TEACHER", "Teacher Two");
  const admin = await user("ADMIN", "Admin");
  const parent = await user("PARENT", "Parent");
  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.classTeacher.createMany({
    data: [
      { classId: classA.id, teacherId: teacher.id, role: "MAIN" },
      { classId: classA.id, teacherId: assistant.id, role: "ASSISTANT" },
      { classId: classB.id, teacherId: other.id, role: "MAIN" },
    ],
  });
  const student = (fullName: string, classId: number) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId } });
  const s1 = await student("Student One", classA.id);
  const s2 = await student("Student Two", classB.id);
  await prisma.studentGuardian.create({ data: { studentId: s1.id, parentId: parent.id, relationship: "MOTHER" } });
  return { teacher, assistant, other, admin, parent, classA, classB, s1, s2 };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const form = (over: Record<string, unknown> = {}) => ({ studentId: String(w.s1.id), period: "WEEK", date: "2026-12-30", behavior: "4", performance: "5", note: "", share: "", ...over });
const save = (who: { id: number; role: Role }, over: Record<string, unknown> = {}, ip: string | null = "10.0.0.4") => saveEvaluation(who, form(over) as Parameters<typeof saveEvaluation>[1], ip, NOW);
const rows = () => prisma.studentEvaluation.findMany({ orderBy: { id: "asc" } });
const audit = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((a) => a.action);

describe("saving a rating", () => {
  it("saves a week: the week's first day, both ratings, private by default, and an audit entry without the note", async () => {
    const result = await save(w.teacher, { note: SECRET_NOTE });
    expect(result).toMatchObject({ ok: true, studentId: w.s1.id, created: true });
    expect(await rows()).toEqual([expect.objectContaining({ studentId: w.s1.id, authorId: w.teacher.id, period: "WEEK", periodStart: day("2026-12-26"), behaviorRating: 4, performanceRating: 5, note: SECRET_NOTE, shareWithParent: false, voidedAt: null })]);
    const entry = await prisma.auditLog.findFirstOrThrow();
    expect(entry).toMatchObject({ actorId: w.teacher.id, action: "EVALUATION_SAVED", entityType: "student", entityId: String(w.s1.id), ipAddress: "10.0.0.4" });
    expect(entry.details).toMatchObject({ period: "WEEK", periodStart: "2026-12-26", shared: false, hasNote: true });
    expect(JSON.stringify(entry)).not.toContain(SECRET_NOTE);
  });

  it("a day is stored as that day", async () => {
    await save(w.teacher, { period: "DAY", date: "2026-12-28" });
    expect((await rows())[0]).toMatchObject({ period: "DAY", periodStart: day("2026-12-28") });
  });

  it.each([
    ["a Saturday (the first day of the week)", "2026-12-26", "2026-12-26"],
    ["a Wednesday", "2026-12-30", "2026-12-26"],
    ["a Friday, which belongs to the week before", "2026-12-25", "2026-12-19"],
  ])("a week containing %s starts on the Saturday before or on it", async (_name, date, start) => {
    await save(w.teacher, { date });
    expect((await rows())[0].periodStart).toEqual(day(start));
  });

  it("the week follows the school's setting for the first day of the week", async () => {
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { weekStartDay: 1 } }); // Monday
    await save(w.teacher, { date: "2026-12-30" });
    expect((await rows())[0].periodStart).toEqual(day("2026-12-28"));
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { weekStartDay: 6 } });
  });

  it("is shared with the parents only when the box is ticked", async () => {
    await save(w.teacher, { share: "on" });
    expect((await rows())[0].shareWithParent).toBe(true);
    await save(w.teacher, { period: "DAY", share: "yes" }); // anything but "on" is private
    expect((await rows())[1].shareWithParent).toBe(false);
  });

  it("saving the same week again changes that entry: one live entry per student, period and author", async () => {
    await save(w.teacher, { behavior: "2", performance: "2", note: "first" });
    const again = await saveEvaluation(w.teacher, form({ date: "2026-12-27", behavior: "5", performance: "4", note: "second", share: "on" }) as Parameters<typeof saveEvaluation>[1], null, NOW);
    expect(again).toMatchObject({ ok: true, created: false });
    expect(await rows()).toEqual([expect.objectContaining({ behaviorRating: 5, performanceRating: 4, note: "second", shareWithParent: true, updatedAt: NOW })]);
    expect(await audit()).toEqual(["EVALUATION_SAVED", "EVALUATION_UPDATED"]);
  });

  it("different authors, or a day and a week, are separate entries", async () => {
    await save(w.teacher);
    await save(w.assistant);
    await save(w.teacher, { period: "DAY" });
    expect(await prisma.studentEvaluation.count()).toBe(3);
  });

  it("a voided entry does not block a new one for the same period", async () => {
    await save(w.teacher);
    await voidEvaluation(w.teacher, (await rows())[0].id, null, NOW);
    expect(await save(w.teacher, { behavior: "1" })).toMatchObject({ ok: true, created: true });
    expect(await prisma.studentEvaluation.count()).toBe(2);
    expect(await prisma.studentEvaluation.count({ where: { voidedAt: null } })).toBe(1);
  });

  it("two saves of the same entry at the same moment leave one live entry", async () => {
    const results = await Promise.all([save(w.teacher, { behavior: "3" }), save(w.teacher, { behavior: "4" })]);
    expect(results.some((r) => r.ok)).toBe(true);
    expect(await prisma.studentEvaluation.count({ where: { voidedAt: null } })).toBe(1);
  });

  describe("the note", () => {
    it("is trimmed, keeps line breaks, and empty means no note", async () => {
      await save(w.teacher, { note: "  Line one\nLine two  " });
      expect((await rows())[0].note).toBe("Line one\nLine two");
      await save(w.teacher, { note: "   " });
      expect((await rows())[0].note).toBeNull();
    });
    it("can be 1000 characters, not 1001", async () => {
      expect(await save(w.teacher, { note: "x".repeat(1000) })).toMatchObject({ ok: true });
      expect(await save(w.teacher, { note: "x".repeat(1001) })).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { note: [expect.stringContaining("too long")] } });
    });
    it("refuses control characters", async () => {
      expect(await save(w.teacher, { note: "bad\u0000text" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(Array) } });
    });
    it("may be Arabic or anything a teacher writes (it is shown as text, never as code)", async () => {
      expect(await save(w.teacher, { note: "ما شاء الله <b>bold</b> & 'quotes'" })).toMatchObject({ ok: true });
    });
  });

  describe("what is refused, with a message under the right field", () => {
    const refused = async (over: Record<string, unknown>) => {
      const result = await save(w.teacher, over);
      expect(await prisma.studentEvaluation.count()).toBe(0);
      expect(await audit()).toEqual([]);
      return result.ok === false && result.reason === "invalid_input" ? Object.keys(result.fieldErrors) : result;
    };
    it.each([
      ["a behavior of 0", { behavior: "0" }, "behavior"],
      ["a behavior of 6", { behavior: "6" }, "behavior"],
      ["a behavior with a decimal", { behavior: "3.5" }, "behavior"],
      ["a negative behavior", { behavior: "-1" }, "behavior"],
      ["a behavior that is text", { behavior: "good" }, "behavior"],
      ["no behavior chosen", { behavior: "" }, "behavior"],
      ["a performance of 0", { performance: "0" }, "performance"],
      ["a performance of 10", { performance: "10" }, "performance"],
      ["no performance chosen", { performance: "" }, "performance"],
      ["an unknown period", { period: "MONTH" }, "period"],
      ["no period", { period: "" }, "period"],
      ["a date in the future", { date: "2027-01-02" }, "date"],
      ["a date more than 31 days ago", { date: "2026-11-20" }, "date"],
      ["a date that does not exist", { date: "2026-02-30" }, "date"],
      ["no date", { date: "" }, "date"],
    ])("%s", async (_name, over, field) => {
      expect(await refused(over)).toEqual([field]);
    });

    it("reads a rating typed with Arabic digits", async () => {
      expect(await save(w.teacher, { behavior: "٣", performance: "۴" })).toMatchObject({ ok: true });
      expect(await rows()).toEqual([expect.objectContaining({ behaviorRating: 3, performanceRating: 4 })]);
    });

    it("a date before the student joined", async () => {
      await prisma.student.update({ where: { id: w.s1.id }, data: { joinedOn: day("2026-12-29") } });
      expect(await refused({ period: "DAY", date: "2026-12-20" })).toEqual(["date"]);
    });

    it("a week that began before the student joined is fine if the chosen day is after", async () => {
      await prisma.student.update({ where: { id: w.s1.id }, data: { joinedOn: day("2026-12-28") } });
      expect(await save(w.teacher, { date: "2026-12-30" })).toMatchObject({ ok: true });
      expect((await rows())[0].periodStart).toEqual(day("2026-12-26"));
    });
  });

  describe("who may write", () => {
    it.each<[string, () => { id: number; role: Role }]>([
      ["a teacher of another class", () => w.other],
      ["an administrator", () => w.admin],
      ["a parent of that very student", () => w.parent],
    ])("refuses %s and saves nothing", async (_name, who) => {
      expect((await save(who())).ok).toBe(false);
      expect(await prisma.studentEvaluation.count()).toBe(0);
      expect(await audit()).toEqual([]);
    });

    it.each<[string, UserStatus]>([
      ["suspended", "SUSPENDED"],
      ["removed", "REMOVED"],
      ["pending", "PENDING"],
    ])("refuses a %s teacher", async (_name, status) => {
      const gone = await createTestUser({ role: "TEACHER", status, email: "gone@example.invalid" });
      await prisma.classTeacher.create({ data: { classId: w.classA.id, teacherId: gone.id, role: "ASSISTANT" } });
      expect(await save(gone)).toMatchObject({ ok: false, reason: "not_allowed" });
      expect(await prisma.studentEvaluation.count()).toBe(0);
    });

    it("a caller who only CLAIMS to be a teacher is refused (the account is checked in the database)", async () => {
      expect(await save({ id: w.parent.id, role: "TEACHER" })).toMatchObject({ ok: false, reason: "not_allowed" });
    });

    it("refuses a student who left, a closed class and a teacher who was unassigned", async () => {
      await prisma.student.update({ where: { id: w.s1.id }, data: { isActive: false, leftOn: day("2026-12-01") } });
      expect(await save(w.teacher)).toMatchObject({ ok: false, reason: "not_found" });
      await prisma.student.update({ where: { id: w.s1.id }, data: { isActive: true, leftOn: null, leftReason: null } });
      await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: false } });
      expect(await save(w.teacher)).toMatchObject({ ok: false, reason: "not_found" });
      await prisma.class.update({ where: { id: w.classA.id }, data: { isActive: true } });
      await prisma.classTeacher.delete({ where: { classId_teacherId: { classId: w.classA.id, teacherId: w.teacher.id } } });
      expect(await save(w.teacher)).toMatchObject({ ok: false, reason: "not_found" });
      expect(await prisma.studentEvaluation.count()).toBe(0);
    });

    it("a student that does not exist looks the same as another class's student", async () => {
      expect(await save(w.teacher, { studentId: String(w.s2.id) })).toEqual(await save(w.teacher, { studentId: "99999" }));
      expect(await save(w.teacher, { studentId: "abc" })).toMatchObject({ ok: false, reason: "not_found" });
    });
  });
});

describe("voiding a rating", () => {
  const made = async () => {
    await save(w.teacher, { note: SECRET_NOTE, share: "on" });
    return (await rows())[0];
  };

  it("keeps the row, marks who and when, and logs it", async () => {
    const entry = await made();
    expect(await voidEvaluation(w.teacher, entry.id, "10.0.0.5", NOW)).toMatchObject({ ok: true, studentId: w.s1.id });
    expect(await prisma.studentEvaluation.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({ voidedAt: NOW, voidedById: w.teacher.id });
    expect(await audit()).toEqual(["EVALUATION_SAVED", "EVALUATION_VOIDED"]);
  });

  it("only the author can void: another teacher of the same class is refused, one of another class does not see it", async () => {
    const entry = await made();
    expect(await voidEvaluation(w.assistant, entry.id, null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
    expect(await voidEvaluation(w.other, entry.id, null, NOW)).toEqual(await voidEvaluation(w.other, 99999, null, NOW));
    expect((await prisma.studentEvaluation.findUniqueOrThrow({ where: { id: entry.id } })).voidedAt).toBeNull();
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["an administrator", () => w.admin],
    ["a parent", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    const entry = await made();
    expect((await voidEvaluation(who(), entry.id, null, NOW)).ok).toBe(false);
    expect((await prisma.studentEvaluation.findUniqueOrThrow({ where: { id: entry.id } })).voidedAt).toBeNull();
  });

  it("can only be done once, even by two clicks at the same moment", async () => {
    const entry = await made();
    const results = await Promise.all([voidEvaluation(w.teacher, entry.id, null, NOW), voidEvaluation(w.teacher, entry.id, null, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await voidEvaluation(w.teacher, entry.id, null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await prisma.auditLog.count({ where: { action: "EVALUATION_VOIDED" } })).toBe(1);
  });

  it("a rating that does not exist, or whose number is not a number, is 'not found'", async () => {
    expect(await voidEvaluation(w.teacher, "abc", null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await voidEvaluation(w.teacher, 99999, null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("what a teacher sees of a student's ratings", () => {
  it("every teacher of the student sees every live entry, including another teacher's private note", async () => {
    await save(w.assistant, { note: SECRET_NOTE });
    const seen = await listEvaluationsFor(w.teacher, w.s1.id);
    expect(seen).toEqual([expect.objectContaining({ note: SECRET_NOTE, shareWithParent: false, authorName: "Assistant Teacher", mine: false })]);
    expect((await listEvaluationsFor(w.assistant, w.s1.id))[0].mine).toBe(true);
  });

  it("newest period first, voided entries left out", async () => {
    await save(w.teacher, { period: "DAY", date: "2026-12-20" });
    await save(w.teacher, { period: "DAY", date: "2026-12-28" });
    await save(w.teacher, { period: "DAY", date: "2026-12-29" });
    await voidEvaluation(w.teacher, (await rows())[2].id, null, NOW);
    expect((await listEvaluationsFor(w.teacher, w.s1.id)).map((e) => e.periodStart.toISOString().slice(0, 10))).toEqual(["2026-12-28", "2026-12-20"]);
  });

  it("a teacher of another class, an administrator, a parent and an unknown role get nothing", async () => {
    await save(w.teacher, { note: SECRET_NOTE });
    for (const who of [w.other, w.admin, w.parent, { id: w.teacher.id, role: "NOBODY" as Role }]) expect(await listEvaluationsFor(who, w.s1.id)).toEqual([]);
  });

  it("a teacher loses the entries when the student moves to another class", async () => {
    await save(w.teacher);
    await prisma.student.update({ where: { id: w.s1.id }, data: { classId: w.classB.id } });
    expect(await listEvaluationsFor(w.teacher, w.s1.id)).toEqual([]);
    expect(await listEvaluationsFor(w.other, w.s1.id)).toHaveLength(1);
  });
});

describe("the database rules, even if the code is bypassed", () => {
  const raw = (over: Record<string, unknown> = {}) =>
    prisma.studentEvaluation.create({ data: { studentId: w.s1.id, authorId: w.teacher.id, period: "DAY", periodStart: day("2026-12-29"), behaviorRating: 3, performanceRating: 3, ...over } });

  it("accepts the ends of the scale", async () => {
    await expect(raw({ behaviorRating: 1, performanceRating: 5 })).resolves.toBeTruthy();
  });
  it.each([
    ["behavior 0", { behaviorRating: 0 }, /behavior_range/],
    ["behavior 6", { behaviorRating: 6 }, /behavior_range/],
    ["performance 0", { performanceRating: 0 }, /performance_range/],
    ["performance 6", { performanceRating: 6 }, /performance_range/],
    ["an empty note", { note: "   " }, /note_length/],
    ["a note of 1001 characters", { note: "x".repeat(1001) }, /note_length/],
  ])("refuses %s", async (_name, over, message) => {
    await expect(raw(over)).rejects.toThrow(message);
  });
  it("a voided entry must say who voided it, and a normal one must not", async () => {
    const entry = await raw();
    await expect(prisma.studentEvaluation.update({ where: { id: entry.id }, data: { voidedAt: NOW } })).rejects.toThrow(/void_consistent/);
    await expect(prisma.studentEvaluation.update({ where: { id: entry.id }, data: { voidedById: w.teacher.id } })).rejects.toThrow(/void_consistent/);
  });
  it("one live entry per student, period, day and author; others are fine", async () => {
    await raw();
    await expect(raw()).rejects.toThrow();
    await expect(raw({ authorId: w.assistant.id })).resolves.toBeTruthy();
    await expect(raw({ period: "WEEK" })).resolves.toBeTruthy();
  });
  it("a student's entries are removed only with the student (nothing is deleted by accident): the author can not be deleted while entries exist", async () => {
    await raw();
    await expect(prisma.user.delete({ where: { id: w.teacher.id } })).rejects.toThrow();
  });
});
