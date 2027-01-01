import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { decideFlag, describeFlag, listOpenFlagsFor } from "@/lib/school/student-flags";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const NOW = new Date("2026-06-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  const user = (role: Role, name: string) => createTestUser({ role, fullName: name, email: `${name}@example.invalid` });
  const teacher = await user("TEACHER", "t1");
  const other = await user("TEACHER", "t2");
  const admin = await user("ADMIN", "admin");
  const parent = await user("PARENT", "parent");
  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.classTeacher.createMany({
    data: [
      { classId: classA.id, teacherId: teacher.id, role: "MAIN" },
      { classId: classB.id, teacherId: other.id, role: "MAIN" },
    ],
  });
  const student = (fullName: string, classId: number) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId } });
  const s1 = await student("Student One", classA.id);
  const s2 = await student("Student Two", classB.id);
  await prisma.studentGuardian.create({ data: { studentId: s1.id, parentId: parent.id, relationship: "MOTHER" } });
  const flag = (studentId: number, kind: "NO_RECENT_LESSON" | "LOW_ATTENDANCE" | "REVISION_OVERDUE", severity: "LOW" | "MEDIUM" | "HIGH") =>
    prisma.studentFlag.create({ data: { studentId, kind, severity, evidence: { daysSinceLastLesson: 9, thresholdDays: 7 } } });
  const low = await flag(s1.id, "NO_RECENT_LESSON", "LOW");
  const high = await flag(s1.id, "LOW_ATTENDANCE", "HIGH");
  const mid = await flag(s1.id, "REVISION_OVERDUE", "MEDIUM");
  const foreign = await flag(s2.id, "NO_RECENT_LESSON", "HIGH");
  return { teacher, other, admin, parent, s1, s2, low, high, mid, foreign };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

describe("who sees the open flags", () => {
  it("a teacher sees the open flags of their own students only, the most serious first", async () => {
    const flags = await listOpenFlagsFor(w.teacher);
    expect(flags.map((f) => [f.kind, f.severity, f.student.fullName])).toEqual([
      ["LOW_ATTENDANCE", "HIGH", "Student One"],
      ["REVISION_OVERDUE", "MEDIUM", "Student One"],
      ["NO_RECENT_LESSON", "LOW", "Student One"],
    ]);
    expect((await listOpenFlagsFor(w.other)).map((f) => f.student.fullName)).toEqual(["Student Two"]);
  });

  it("can be narrowed to one student, but never widened beyond the teacher's own", async () => {
    expect(await listOpenFlagsFor(w.teacher, w.s1.id)).toHaveLength(3);
    expect(await listOpenFlagsFor(w.teacher, w.s2.id)).toEqual([]);
  });

  it("decided flags are not listed; parents, administrators and unknown roles see none", async () => {
    await decideFlag(w.teacher, w.high.id, "DISMISSED", null, NOW);
    expect(await listOpenFlagsFor(w.teacher, w.s1.id)).toHaveLength(2);
    for (const who of [w.parent, w.admin, { id: w.teacher.id, role: "NOBODY" as Role }]) expect(await listOpenFlagsFor(who)).toEqual([]);
  });

  it("a teacher loses the flags when the student moves to another class", async () => {
    await prisma.student.update({ where: { id: w.s1.id }, data: { classId: (await prisma.class.findFirstOrThrow({ where: { name: "Class B" } })).id } });
    expect(await listOpenFlagsFor(w.teacher)).toEqual([]);
  });
});

describe("acknowledging and dismissing", () => {
  it.each(["ACKNOWLEDGED", "DISMISSED"] as const)("%s records who and when, and writes an audit entry", async (decision) => {
    expect(await decideFlag(w.teacher, w.high.id, decision, "10.0.0.9", NOW)).toMatchObject({ ok: true, studentId: w.s1.id });
    expect(await prisma.studentFlag.findUniqueOrThrow({ where: { id: w.high.id } })).toMatchObject({ status: decision, decidedById: w.teacher.id, decidedAt: NOW });
    const entry = await prisma.auditLog.findFirstOrThrow();
    expect(entry).toMatchObject({ actorId: w.teacher.id, action: decision === "ACKNOWLEDGED" ? "FLAG_ACKNOWLEDGED" : "FLAG_DISMISSED", entityId: String(w.s1.id), ipAddress: "10.0.0.9" });
    expect(JSON.stringify(entry)).not.toMatch(/Student One/);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent of the student", () => w.parent],
  ])("is refused for %s", async (_name, who) => {
    expect((await decideFlag(who(), w.high.id, "DISMISSED", null, NOW)).ok).toBe(false);
    expect((await prisma.studentFlag.findUniqueOrThrow({ where: { id: w.high.id } })).status).toBe("OPEN");
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("a flag that does not exist looks the same as another class's flag", async () => {
    expect(await decideFlag(w.other, w.high.id, "DISMISSED", null, NOW)).toEqual(await decideFlag(w.other, 99999, "DISMISSED", null, NOW));
    expect(await decideFlag(w.teacher, "abc", "DISMISSED", null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("a flag is decided once; two clicks at the same moment decide it once", async () => {
    const results = await Promise.all([decideFlag(w.teacher, w.high.id, "DISMISSED", null, NOW), decideFlag(w.teacher, w.high.id, "ACKNOWLEDGED", null, NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.auditLog.count()).toBe(1);
    expect(await decideFlag(w.teacher, w.high.id, "DISMISSED", null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
  });

  it("a suspended teacher can not decide", async () => {
    await prisma.user.update({ where: { id: w.teacher.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: NOW } });
    expect(await decideFlag(w.teacher, w.high.id, "DISMISSED", null, NOW)).toMatchObject({ ok: false, reason: "not_allowed" });
  });
});

describe("the database rules", () => {
  it("refuses a decided flag with nobody named, and a named decision on an open flag", async () => {
    await expect(prisma.studentFlag.update({ where: { id: w.high.id }, data: { status: "DISMISSED" } })).rejects.toThrow(/student_flags_decision_consistent/);
    await expect(prisma.studentFlag.update({ where: { id: w.high.id }, data: { decidedById: w.teacher.id } })).rejects.toThrow(/student_flags_decision_consistent/);
  });
  it("allows one open flag of each kind per student, but a new one after a decision", async () => {
    const again = () => prisma.studentFlag.create({ data: { studentId: w.s1.id, kind: "LOW_ATTENDANCE", severity: "LOW", evidence: {} } });
    await expect(again()).rejects.toThrow();
    await decideFlag(w.teacher, w.high.id, "DISMISSED", null, NOW);
    await expect(again()).resolves.toBeTruthy();
  });
});

describe("the sentences shown to the teacher come from the saved numbers", () => {
  it("says what the numbers say", () => {
    expect(describeFlag("NO_RECENT_LESSON", { daysSinceLastLesson: 15, thresholdDays: 7 })).toBe("No lesson for 15 days (the school's limit is 7).");
    expect(describeFlag("LOW_ATTENDANCE", { ratePercent: 33, recordedDays: 6, weeks: 4, thresholdPercent: 75 })).toBe("Attendance 33% over 4 weeks, from 6 marked days (the school's minimum is 75%).");
    expect(describeFlag("REVISION_OVERDUE", { overduePages: 1, oldestDaysSinceRevised: 29, thresholdDays: 14 })).toBe("1 memorized page needs revision; the oldest was last revised 29 days ago (the limit is 14).");
    expect(describeFlag("REVISION_OVERDUE", { overduePages: 3, oldestDaysSinceRevised: 29, thresholdDays: 14 })).toContain("3 memorized pages need revision");
    expect(describeFlag("REPEATED_MISTAKES", { repeatedAyahs: 3, mistakesInWeeks: 6, weeks: 8 })).toBe("The same mistake on 3 ayahs in different lessons within 8 weeks (6 mistakes in all).");
    expect(describeFlag("DROPPING_PERFORMANCE", { earlierAverage: 4.4, recentAverage: 3.2, earlierRatings: 3, recentRatings: 2, windowDays: 14 })).toBe("The average performance rating fell from 4.4 to 3.2 (3 ratings in the two weeks before, 2 in the last 14 days).");
    expect(describeFlag("BEHIND_PLAN", { plannedLessonsDue: 3, lessonsHeld: 0 })).toBe("Only 0 of 3 lessons of the approved plan that were due have been held.");
  });
});
