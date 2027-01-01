import { splitName } from "@/lib/school/validation";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { getAdminDashboard } from "@/lib/school/admin-dashboard";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The administrator's dashboard, from real records. "Today" is Wednesday 30 December 2026 (a school day:
// the school days are Saturday to Wednesday). The school's zone is UTC here.

const NOW = new Date("2026-12-30T10:00:00.000Z");
const THURSDAY = new Date("2026-12-31T10:00:00.000Z"); // not a school day
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC" } });
  const user = (role: Role, name: string, status: UserStatus = "ACTIVE") => createTestUser({ role, status, fullName: name, email: `${name.replace(/\s/g, "")}@example.invalid` });
  const admin = await user("ADMIN", "Admin One");
  const t1 = await user("TEACHER", "Teacher One");
  await user("TEACHER", "Teacher Two");
  await user("TEACHER", "Suspended Teacher", "SUSPENDED");
  const parent = await user("PARENT", "Parent One");
  await user("PARENT", "Parent Two");
  await user("PARENT", "Waiting Parent", "PENDING");
  await user("TEACHER", "Waiting Teacher", "PENDING");
  await user("PARENT", "Removed Parent", "REMOVED");

  const classA = await prisma.class.create({ data: { name: "Class A" } });
  const classB = await prisma.class.create({ data: { name: "Class B" } });
  await prisma.class.create({ data: { name: "Old Class", isActive: false } });
  const student = (fullName: string, classId: number, over: Record<string, unknown> = {}) => prisma.student.create({ data: { fullName, ...splitName(fullName), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId, ...over } });
  const a1 = await student("Amina", classA.id);
  const a2 = await student("Aisha", classA.id);
  const aLeft = await student("Left Student", classA.id, { isActive: false, leftOn: day("2026-11-01") });
  const aLater = await student("Joins Tomorrow", classA.id, { joinedOn: day("2026-12-31") });
  const b1 = await student("Bilal", classB.id);
  const b2 = await student("Bashir", classB.id);

  const mark = (studentId: number, date: string, status: "PRESENT" | "LATE" | "ABSENT" | "EXCUSED") => prisma.attendance.create({ data: { studentId, date: day(date), status } });
  await mark(a1.id, "2026-12-30", "PRESENT");
  await mark(a2.id, "2026-12-30", "ABSENT");
  await mark(aLeft.id, "2026-12-30", "ABSENT"); // left the school: not counted
  await mark(b1.id, "2026-12-30", "LATE");
  await mark(a1.id, "2026-12-29", "ABSENT"); // yesterday: not counted today
  return { admin, t1, parent, classA, classB, a1, a2, aLeft, aLater, b1, b2 };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const flag = (studentId: number, severity: "LOW" | "MEDIUM" | "HIGH", over: Record<string, unknown> = {}) =>
  prisma.studentFlag.create({ data: { studentId, kind: "NO_RECENT_LESSON", severity, evidence: { daysSinceLastLesson: 9, thresholdDays: 7 }, ...over } });

describe("the numbers in the row of cards", () => {
  it("counts only what is active, and the sign-ups that are waiting", async () => {
    const { counts } = await getAdminDashboard(w.admin, NOW);
    expect(counts).toEqual({
      students: 5, // Amina, Aisha, Joins Tomorrow, Bilal, Bashir (not the one who left)
      teachers: 2, // not the suspended one, not the one waiting
      parents: 2, // not the one waiting, not the removed one
      classes: 2, // not the inactive class
      pendingApprovals: 2, // a parent and a teacher
    });
  });

  it("an empty school gives zeros and empty lists, not made-up numbers", async () => {
    await resetDatabase();
    const admin = await createTestUser({ role: "ADMIN", email: "only@example.invalid" });
    const data = await getAdminDashboard(admin, NOW);
    expect(data.counts).toEqual({ students: 0, teachers: 0, parents: 0, classes: 0, pendingApprovals: 0 });
    expect(data.attendance).toMatchObject({ students: 0, marked: 0, present: 0, late: 0, absent: 0, excused: 0, classes: [] });
    expect(data.flags).toEqual({ open: 0, items: [] });
    expect(data.activity).toEqual([]);
  });
});

describe("today's attendance", () => {
  it("counts the marks of today for the students at the school, by status", async () => {
    const { attendance, isSchoolDay } = await getAdminDashboard(w.admin, NOW);
    expect(isSchoolDay).toBe(true);
    // 4 students could be marked (a student who left, and one who joins tomorrow, are not expected);
    // 3 were marked: one present, one late, one absent. The mark of the student who left is not counted.
    expect(attendance).toMatchObject({ students: 4, marked: 3, present: 1, late: 1, absent: 1, excused: 0 });
  });

  it("is by class, the class with the most students still unmarked first", async () => {
    const { attendance } = await getAdminDashboard(w.admin, NOW);
    expect(attendance.classes.map((c) => [c.name, c.students, c.marked, c.present, c.late, c.absent, c.excused])).toEqual([
      ["Class B", 2, 1, 0, 1, 0, 0],
      ["Class A", 2, 2, 1, 0, 1, 0],
    ]);
    expect(attendance.classesWithStudents).toBe(2);
  });

  it("a day's marks do not leak into another day", async () => {
    await prisma.attendance.deleteMany({ where: { date: day("2026-12-30") } });
    const { attendance } = await getAdminDashboard(w.admin, NOW);
    expect(attendance).toMatchObject({ students: 4, marked: 0, present: 0 });
  });

  it("a class with no students, or an inactive class, is not listed", async () => {
    await prisma.class.create({ data: { name: "Empty Class" } });
    const { attendance } = await getAdminDashboard(w.admin, NOW);
    expect(attendance.classes.map((c) => c.name).sort()).toEqual(["Class A", "Class B"]);
  });

  it("says when today is not a school day, and shows whatever was marked", async () => {
    const thursday = await getAdminDashboard(w.admin, THURSDAY);
    expect(thursday.isSchoolDay).toBe(false);
    expect(thursday.attendance.marked).toBe(0);
    await prisma.attendance.create({ data: { studentId: w.b2.id, date: day("2026-12-31"), status: "EXCUSED" } });
    expect((await getAdminDashboard(w.admin, THURSDAY)).attendance).toMatchObject({ marked: 1, excused: 1 });
  });

  it("follows the school's own school days and time zone", async () => {
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { schoolDays: [1, 2] } }); // Monday and Tuesday only
    expect((await getAdminDashboard(w.admin, NOW)).isSchoolDay).toBe(false);
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { schoolDays: [6, 7, 1, 2, 3], timezone: "Africa/Nairobi" } });
    // 22:30 in UTC is already the next day (Thursday) in Nairobi.
    const late = new Date("2026-12-30T22:30:00.000Z");
    const data = await getAdminDashboard(w.admin, late);
    expect(data.today).toEqual(day("2026-12-31"));
    expect(data.isSchoolDay).toBe(false);
  });
});

describe("open flags", () => {
  it("counts the open flags of students at the school, most serious first, and shows each student", async () => {
    await flag(w.a1.id, "LOW");
    await flag(w.a2.id, "HIGH", { kind: "LOW_ATTENDANCE", evidence: { ratePercent: 33, recordedDays: 6, weeks: 4, thresholdPercent: 75 } });
    await flag(w.b1.id, "MEDIUM");
    const { flags } = await getAdminDashboard(w.admin, NOW);
    expect(flags.open).toBe(3);
    expect(flags.items.map((f) => [f.severity, f.student.fullName])).toEqual([
      ["HIGH", "Aisha"],
      ["MEDIUM", "Bilal"],
      ["LOW", "Amina"],
    ]);
  });

  it("leaves out decided flags, and the flags of a student who left", async () => {
    await flag(w.a1.id, "HIGH", { status: "DISMISSED", decidedById: w.t1.id, decidedAt: NOW });
    await flag(w.aLeft.id, "HIGH");
    await flag(w.b2.id, "LOW");
    const { flags } = await getAdminDashboard(w.admin, NOW);
    expect(flags.open).toBe(1);
    expect(flags.items.map((f) => f.student.fullName)).toEqual(["Bashir"]);
  });

  it("shows five and still counts them all", async () => {
    const kinds = ["NO_RECENT_LESSON", "LOW_ATTENDANCE", "REVISION_OVERDUE", "REPEATED_MISTAKES", "BEHIND_PLAN", "DROPPING_PERFORMANCE"] as const;
    for (const kind of kinds) await flag(w.a1.id, "LOW", { kind });
    await flag(w.a2.id, "HIGH");
    const { flags } = await getAdminDashboard(w.admin, NOW);
    expect(flags.open).toBe(7);
    expect(flags.items).toHaveLength(5);
    expect(flags.items[0].severity).toBe("HIGH");
  });
});

describe("recent activity", () => {
  const audit = (summary: string, actorId: number | null, createdAt = NOW) => prisma.auditLog.create({ data: { actorId, action: "TEST", entityType: "test", summary, createdAt } });

  it("is the latest ten entries, newest first, with who did each", async () => {
    for (let i = 1; i <= 12; i++) await audit(`Action ${i}`, i % 2 === 0 ? w.admin.id : w.t1.id);
    const { activity } = await getAdminDashboard(w.admin, NOW);
    expect(activity).toHaveLength(10);
    expect(activity[0]).toMatchObject({ summary: "Action 12", actorName: "Admin One" });
    expect(activity[1]).toMatchObject({ summary: "Action 11", actorName: "Teacher One" });
    expect(activity.at(-1)?.summary).toBe("Action 3");
  });

  it("an entry made when nobody was signed in (a public sign-up) has no name", async () => {
    await audit("Requested an account", null);
    expect((await getAdminDashboard(w.admin, NOW)).activity[0]).toMatchObject({ summary: "Requested an account", actorName: null });
  });

  it("shows only the short summary, nothing from the details of an entry", async () => {
    await prisma.auditLog.create({ data: { actorId: w.admin.id, action: "TEST", entityType: "student", entityId: "7", summary: "Changed a student", details: { secret: "do not show" }, ipAddress: "10.0.0.1" } });
    const row = (await getAdminDashboard(w.admin, NOW)).activity[0];
    expect(Object.keys(row).sort()).toEqual(["actorName", "createdAt", "id", "summary"]);
    expect(JSON.stringify(row)).not.toMatch(/secret|10\.0\.0\.1/);
  });
});

describe("the two charts", () => {
  it("the weekly attendance counts present and late as attended, in four blocks of seven days ending today", async () => {
    const { trend } = await getAdminDashboard(w.admin, NOW);
    expect(trend).toHaveLength(4);
    expect(trend[3].end).toEqual(day("2026-12-30"));
    expect(trend[3].start).toEqual(day("2026-12-24"));
    expect(trend[0].end).toEqual(day("2026-12-09"));
    // the last block: today (present, absent, late) and yesterday (absent); the student who left is not counted
    expect(trend[3]).toMatchObject({ marked: 4, attended: 2, rate: 50 });
  });

  it("a week with nothing marked has no rate (a gap), never 0%", async () => {
    const { trend } = await getAdminDashboard(w.admin, NOW);
    expect(trend.slice(0, 3).map((week) => [week.marked, week.rate])).toEqual([
      [0, null],
      [0, null],
      [0, null],
    ]);
  });

  it("an earlier week is counted in its own block, on the edges too", async () => {
    await prisma.attendance.create({ data: { studentId: w.b2.id, date: day("2026-12-23"), status: "PRESENT" } }); // last day of block 3
    await prisma.attendance.create({ data: { studentId: w.b1.id, date: day("2026-12-17"), status: "ABSENT" } }); // first day of block 3
    await prisma.attendance.create({ data: { studentId: w.b1.id, date: day("2026-12-02"), status: "PRESENT" } }); // before the four blocks: ignored
    const { trend } = await getAdminDashboard(w.admin, NOW);
    expect(trend[2]).toMatchObject({ marked: 2, attended: 1, rate: 50 });
    expect(trend[0].marked).toBe(0);
  });

  it("an empty school has four empty blocks and no class sizes", async () => {
    await resetDatabase();
    const admin = await createTestUser({ role: "ADMIN", email: "only2@example.invalid" });
    const data = await getAdminDashboard(admin, NOW);
    expect(data.trend.map((week) => week.rate)).toEqual([null, null, null, null]);
    expect(data.classSizes).toEqual([]);
  });

  it("the class sizes count the students at the school, biggest first, and leave out empty and inactive classes", async () => {
    await prisma.student.create({ data: { fullName: "Extra", ...splitName("Extra"), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: w.classB.id } });
    await prisma.class.create({ data: { name: "Empty Class" } });
    const { classSizes } = await getAdminDashboard(w.admin, NOW);
    // Class A: Amina, Aisha (not the one who left, not the one who joins tomorrow); Class B: Bilal, Bashir, Extra
    expect(classSizes.map((c) => [c.name, c.students])).toEqual([
      ["Class B", 3],
      ["Class A", 2],
    ]);
  });
});

describe("only an administrator can read the dashboard", () => {
  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher", () => w.t1],
    ["a parent", () => w.parent],
    ["an unknown role", () => ({ id: w.admin.id, role: "NOBODY" as Role })],
  ])("refuses %s", async (_name, who) => {
    await expect(getAdminDashboard(who(), NOW)).rejects.toThrow("Only an administrator can read this.");
  });
});
