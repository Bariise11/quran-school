import { splitName } from "@/lib/school/validation";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { MessageKind, Role } from "@/generated/prisma/enums";
import type { AgentConfig } from "@/lib/agent/config";
import { checkStudentForFlags } from "@/lib/agent/flag-run";
import { draftParentMessage } from "@/lib/agent/message-run";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { fakeApi, message, planItem, toolUse, type Reply } from "./helpers/fake-api";
import { seedMiniReference } from "./helpers/quran";

// The flag agent and the message agent, tested with a fake API: no network, no key, no cost.
// "Today" is Tuesday 30 June 2026. Student One crosses all five thresholds:
//   last lesson 15 days ago (limit 7)                      -> NO_RECENT_LESSON, main number 15
//   2 of 6 marked days attended = 33% (minimum 75)         -> LOW_ATTENDANCE, 33
//   page 1 memorized, last passed 29 days ago (limit 14)   -> REVISION_OVERDUE, 1
//   three ayahs with the same mistake in two lessons       -> REPEATED_MISTAKES, 3
//   an approved plan with 3 lessons due and none held      -> BEHIND_PLAN, 3
// Student Two is healthy (a lesson yesterday, full attendance).

const NOW = new Date("2026-06-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const CONFIG: AgentConfig = { apiKey: "test-key", model: "test-model", maxRunsPerDay: 30 };

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await seedMiniReference();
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
  const s2 = await student("Student Two", classA.id);
  await prisma.studentGuardian.create({ data: { studentId: s1.id, parentId: parent.id, relationship: "MOTHER", isPrimary: true } });

  const lesson = async (studentId: number, over: Record<string, unknown>, mistakes: number[] = []) => {
    const created = await prisma.lesson.create({ data: { studentId, lessonDate: day("2026-06-01"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED", ...over } });
    if (mistakes.length) await prisma.mistake.createMany({ data: mistakes.map((ayahNumber) => ({ lessonId: created.id, ayahNumber, mistakeType: "TAJWEED" as const })) });
    return created;
  };
  await lesson(s1.id, {});
  await lesson(s1.id, { lessonDate: day("2026-06-10"), lessonType: "REVISION", status: "WEAK" }, [1, 2, 3]);
  await lesson(s1.id, { lessonDate: day("2026-06-15"), lessonType: "REVISION", status: "WEAK" }, [1, 2, 3]);
  const marks = [["2026-06-23", "PRESENT"], ["2026-06-24", "PRESENT"], ["2026-06-25", "ABSENT"], ["2026-06-27", "ABSENT"], ["2026-06-28", "ABSENT"], ["2026-06-29", "ABSENT"]] as const;
  await prisma.attendance.createMany({ data: marks.map(([date, status]) => ({ studentId: s1.id, date: day(date), status })) });
  await prisma.plan.create({
    data: {
      studentId: s1.id,
      weekStart: day("2026-06-20"),
      status: "APPROVED",
      decidedById: teacher.id,
      decidedAt: day("2026-06-19"),
      items: {
        create: [
          { planDate: day("2026-06-20"), lessonType: "NEW", surahNumber: 2, startAyah: 1, endAyah: 3, reason: "NEXT_NEW" },
          { planDate: day("2026-06-21"), lessonType: "NEW", surahNumber: 2, startAyah: 4, endAyah: 6, reason: "NEXT_NEW" },
          { planDate: day("2026-06-22"), lessonType: "REVISION", surahNumber: 1, startAyah: 1, endAyah: 7, reason: "REVISE_OVERDUE" },
        ],
      },
    },
  });

  // Student Two: a lesson yesterday and every day marked present.
  await lesson(s2.id, { lessonDate: day("2026-06-29") });
  await prisma.attendance.createMany({ data: ["2026-06-25", "2026-06-27", "2026-06-28", "2026-06-29"].map((date) => ({ studentId: s2.id, date: day(date), status: "PRESENT" as const })) });
  return { teacher, other, admin, parent, classA, s1, s2 };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const ALL_FIVE = [
  { kind: "NO_RECENT_LESSON", severity: "HIGH", quoted_number: 15 },
  { kind: "LOW_ATTENDANCE", severity: "HIGH", quoted_number: 33 },
  { kind: "REVISION_OVERDUE", severity: "MEDIUM", quoted_number: 1 },
  { kind: "REPEATED_MISTAKES", severity: "LOW", quoted_number: 3 },
  { kind: "BEHIND_PLAN", severity: "MEDIUM", quoted_number: 3 },
];
const flagRun = (replies: Reply[], over: Parameters<typeof checkStudentForFlags>[2] = {}, who: { id: number; role: Role } = w.teacher, student: number = w.s1.id) => {
  const api = fakeApi(replies);
  return checkStudentForFlags(who, student, { now: NOW, client: api.client, config: CONFIG, ...over }).then((result) => ({ result, api }));
};
const goodFlagRun = (flags: unknown[] = ALL_FIVE): Reply[] => [message([toolUse("get_flag_candidates"), toolUse("get_attendance")]), message([toolUse("submit_flags", { flags })])];

describe("flags: our code finds the problems, the agent chooses", () => {
  it("saves the flags it chose, with OUR numbers as the evidence, and logs the run", async () => {
    const { result } = await flagRun(goodFlagRun());
    expect(result).toMatchObject({ ok: true, raised: 5, alreadyOpen: 0, asked: true });

    const flags = await prisma.studentFlag.findMany({ orderBy: { id: "asc" } });
    expect(flags.map((f) => [f.kind, f.severity, f.status, f.studentId])).toEqual([
      ["NO_RECENT_LESSON", "HIGH", "OPEN", w.s1.id],
      ["LOW_ATTENDANCE", "HIGH", "OPEN", w.s1.id],
      ["REVISION_OVERDUE", "MEDIUM", "OPEN", w.s1.id],
      ["REPEATED_MISTAKES", "LOW", "OPEN", w.s1.id],
      ["BEHIND_PLAN", "MEDIUM", "OPEN", w.s1.id],
    ]);
    expect(flags[0].evidence).toEqual({ daysSinceLastLesson: 15, thresholdDays: 7 });
    expect(flags[1].evidence).toEqual({ ratePercent: 33, recordedDays: 6, weeks: 4, thresholdPercent: 75 });
    expect(flags[2].evidence).toEqual({ overduePages: 1, oldestDaysSinceRevised: 29, thresholdDays: 14 });
    expect(flags[3].evidence).toEqual({ repeatedAyahs: 3, mistakesInWeeks: 6, weeks: 8, thresholdAyahs: 3 });
    expect(flags[4].evidence).toEqual({ plannedLessonsDue: 3, lessonsHeld: 0, behindBy: 3, thresholdLessons: 2 });

    const log = await prisma.agentLog.findFirstOrThrow();
    expect(log).toMatchObject({ triggeredById: w.teacher.id, studentId: w.s1.id, action: "GENERATE_FLAGS", status: "SUCCESS", model: "test-model", inputTokens: 200, outputTokens: 40, outputSummary: "5 flags raised, 0 already open" });
    expect(flags.every((f) => f.agentLogId === log.id)).toBe(true);
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "FLAGS_RAISED" } })).toMatchObject({ actorId: w.teacher.id, entityId: String(w.s1.id) });
    // Flags are only notes: no plan, no message, no lesson was created or changed.
    expect(await prisma.plan.count()).toBe(1);
    expect(await prisma.message.count()).toBe(0);
  });

  it("the agent may leave out a problem, or hand in none at all", async () => {
    await flagRun(goodFlagRun([ALL_FIVE[1]]));
    expect((await prisma.studentFlag.findMany()).map((f) => f.kind)).toEqual(["LOW_ATTENDANCE"]);
    await prisma.studentFlag.deleteMany();
    const { result } = await flagRun(goodFlagRun([]));
    expect(result).toMatchObject({ ok: true, raised: 0, asked: true });
    expect(await prisma.studentFlag.count()).toBe(0);
    expect((await prisma.agentLog.findMany({ orderBy: { id: "desc" }, take: 1 }))[0]).toMatchObject({ status: "SUCCESS", outputSummary: "0 flags raised, 0 already open" });
  });

  it("a fall in the performance ratings is flagged, with our averages as the evidence, and no note reaches the API", async () => {
    const rating = (daysAgo: number, performance: number) =>
      prisma.studentEvaluation.create({ data: { studentId: w.s1.id, authorId: w.teacher.id, period: "DAY", periodStart: new Date(day("2026-06-30").getTime() - daysAgo * 86_400_000), behaviorRating: 4, performanceRating: performance, note: "Secretratingnotezzq", shareWithParent: true } });
    await rating(20, 5);
    await rating(18, 5);
    await rating(5, 3);
    await rating(3, 3);
    const { result, api } = await flagRun(goodFlagRun([{ kind: "DROPPING_PERFORMANCE", severity: "MEDIUM", quoted_number: 2 }]));
    expect(result).toMatchObject({ ok: true, raised: 1 });
    expect((await prisma.studentFlag.findFirstOrThrow({ where: { kind: "DROPPING_PERFORMANCE" } })).evidence).toEqual({ earlierAverage: 5, recentAverage: 3, earlierRatings: 2, recentRatings: 2, windowDays: 14, thresholdDrop: 1 });
    expect(JSON.stringify(api.requests)).not.toContain("Secretratingnotezzq");
    const offered = JSON.parse((api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0].content as string) as { kind: string; crossed: boolean; main: number }[];
    expect(offered.find((c) => c.kind === "DROPPING_PERFORMANCE")).toMatchObject({ crossed: true, main: 2 });
  });

  it("a rating that was voided is not seen by the agent and starts no flag", async () => {
    const voided = (daysAgo: number, performance: number) =>
      prisma.studentEvaluation.create({ data: { studentId: w.s1.id, authorId: w.teacher.id, period: "DAY", periodStart: new Date(day("2026-06-30").getTime() - daysAgo * 86_400_000), behaviorRating: 1, performanceRating: performance, voidedAt: NOW, voidedById: w.teacher.id } });
    await voided(20, 5);
    await voided(18, 5);
    await voided(5, 1);
    await voided(3, 1);
    const { api } = await flagRun([message([toolUse("get_ratings"), toolUse("get_flag_candidates")]), message([toolUse("submit_flags", { flags: [ALL_FIVE[0]] })])]);
    const [ratings, candidates] = (api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[]).map((a) => JSON.parse(a.content as string));
    expect(ratings).toMatchObject({ count: 0, behaviorAverage: null, performanceAverage: null, latest: [] });
    expect(candidates.find((c: { kind: string }) => c.kind === "DROPPING_PERFORMANCE")).toMatchObject({ crossed: false, main: null });
  });

  it("a wrong number for the fall in ratings is refused", async () => {
    for (const [ago, perf] of [[20, 5], [18, 5], [5, 3], [3, 3]] as const) {
      await prisma.studentEvaluation.create({ data: { studentId: w.s1.id, authorId: w.teacher.id, period: "DAY", periodStart: new Date(day("2026-06-30").getTime() - ago * 86_400_000), behaviorRating: 4, performanceRating: perf } });
    }
    const { result } = await flagRun([message([toolUse("submit_flags", { flags: [{ kind: "DROPPING_PERFORMANCE", severity: "LOW", quoted_number: 1.5 }] })])]);
    expect(result).toMatchObject({ ok: false, reason: "bad_output" });
    expect((await prisma.agentLog.findFirstOrThrow()).errorMessage).toMatch(/the number is 2, not 1\.5/);
  });

  it("only the problems found by our code are offered, with the numbers and the thresholds", async () => {
    const { api } = await flagRun(goodFlagRun());
    const answer = (api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0];
    const offered = JSON.parse(answer.content as string) as { kind: string; crossed: boolean; main: number }[];
    expect(offered.map((c) => [c.kind, c.crossed, c.main])).toEqual([
      ["NO_RECENT_LESSON", true, 15],
      ["LOW_ATTENDANCE", true, 33],
      ["REVISION_OVERDUE", true, 1],
      ["REPEATED_MISTAKES", true, 3],
      ["BEHIND_PLAN", true, 3],
      ["DROPPING_PERFORMANCE", false, null], // no ratings were made for this student
    ]);
  });

  it("gives the flag agent its own tools only: nothing to plan, approve, send or edit", async () => {
    const { api } = await flagRun(goodFlagRun());
    expect((api.requests[0].tools as Anthropic.Tool[]).map((t) => t.name)).toEqual(["get_progress", "get_recent_lessons", "get_mistakes", "get_attendance", "get_ratings", "get_flag_candidates", "submit_flags"]);
  });

  describe("what it hands in is checked against our numbers", () => {
    const refused = async (flags: unknown, expectedError?: RegExp) => {
      const { result, api } = await flagRun([message([toolUse("submit_flags", flags)])]);
      expect(result).toMatchObject({ ok: false, reason: "bad_output" });
      expect(api.calls()).toBe(3);
      expect(await prisma.studentFlag.count()).toBe(0);
      const log = await prisma.agentLog.findFirstOrThrow();
      expect(log).toMatchObject({ status: "FAILED", outputSummary: "no result saved" });
      if (expectedError) expect(log.errorMessage).toMatch(expectedError);
    };

    it("a wrong number", async () => refused({ flags: [{ ...ALL_FIVE[0], quoted_number: 20 }] }, /the number is 15, not 20/));
    it("a problem that is below its threshold", async () => {
      await prisma.attendance.deleteMany({ where: { studentId: w.s1.id } });
      await refused({ flags: [ALL_FIVE[1]] }, /does not pass its threshold/);
    });
    it("a kind that is not on the list", async () => refused({ flags: [{ kind: "BAD_HANDWRITING", severity: "LOW", quoted_number: 1 }] }));
    it("a severity that is not on the list", async () => refused({ flags: [{ ...ALL_FIVE[0], severity: "CATASTROPHIC" }] }));
    it("the same kind twice", async () => refused({ flags: [ALL_FIVE[0], ALL_FIVE[0]] }, /appears twice/));
    it("evidence written by the agent itself", async () => refused({ flags: [{ ...ALL_FIVE[0], evidence: { daysSinceLastLesson: 99 } }] }));
    it("a free-text reason", async () => refused({ flags: [{ ...ALL_FIVE[0], reason: "The family is in trouble" }] }));
    it("a number given as text", async () => refused({ flags: [{ ...ALL_FIVE[0], quoted_number: "15" }] }));
    it("more than five flags", async () => refused({ flags: [...ALL_FIVE, ALL_FIVE[0]] }));
    it("a missing list", async () => refused({}));
  });

  it("a wrong number is explained and a corrected submission is accepted", async () => {
    const { result, api } = await flagRun([message([toolUse("submit_flags", { flags: [{ ...ALL_FIVE[0], quoted_number: 20 }] })]), message([toolUse("submit_flags", { flags: [ALL_FIVE[0]] })])]);
    expect(result).toMatchObject({ ok: true, raised: 1 });
    const answer = (api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0];
    expect(answer).toMatchObject({ is_error: true });
    expect(answer.content).toContain("the number is 15, not 20");
  });

  it("a healthy student costs nothing: no API call, no log, no flag", async () => {
    const { result, api } = await flagRun(goodFlagRun(), {}, w.teacher, w.s2.id);
    expect(result).toMatchObject({ ok: true, raised: 0, asked: false });
    expect(api.calls()).toBe(0);
    expect(await prisma.agentLog.count()).toBe(0);
  });

  it("checking again does not pile up copies; a dismissed flag can be raised again", async () => {
    await flagRun(goodFlagRun());
    const { result } = await flagRun(goodFlagRun([ALL_FIVE[0], ALL_FIVE[1]]));
    expect(result).toMatchObject({ ok: true, raised: 0, alreadyOpen: 2 });
    expect(await prisma.studentFlag.count()).toBe(5);
    await prisma.studentFlag.updateMany({ where: { kind: "LOW_ATTENDANCE" }, data: { status: "DISMISSED", decidedById: w.teacher.id, decidedAt: NOW } });
    const again = await flagRun(goodFlagRun([ALL_FIVE[1]]));
    expect(again.result).toMatchObject({ ok: true, raised: 1, alreadyOpen: 0 });
    expect(await prisma.studentFlag.count({ where: { kind: "LOW_ATTENDANCE" } })).toBe(2);
  });

  it("asking for a tool of another kind of run is refused, and creates nothing", async () => {
    // get_week and get_page_ranges are real tools, but of the weekly-plan run: this run was never given them.
    const { result, api } = await flagRun([message([toolUse("submit_plan", { items: [planItem(1, "NEW", 2, 1, 3, "NEXT_NEW")] }), toolUse("approve_plan", { planId: 1 }), toolUse("get_week"), toolUse("get_page_ranges", { from_page: 1, to_page: 2 })]), message([toolUse("submit_flags", { flags: [ALL_FIVE[0]] })])]);
    expect(result).toMatchObject({ ok: true });
    const answers = api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[];
    expect(answers.map((a) => [a.is_error, a.content])).toEqual([
      [true, "There is no tool called submit_plan."],
      [true, "There is no tool called approve_plan."],
      [true, "There is no tool called get_week."],
      [true, "There is no tool called get_page_ranges."],
    ]);
    expect(await prisma.plan.count()).toBe(1); // only the one made in the test world
  });

  it("API errors save nothing and are logged", async () => {
    const { result } = await flagRun([Anthropic.APIError.generate(500, { error: { type: "x", message: "secret" } }, "secret", new Headers())]);
    expect(result).toMatchObject({ ok: false, reason: "api_error" });
    expect(await prisma.studentFlag.count()).toBe(0);
    expect(await prisma.agentLog.findFirstOrThrow()).toMatchObject({ status: "FAILED", action: "GENERATE_FLAGS", errorMessage: "InternalServerError status 500" });
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent of that student", () => w.parent],
  ])("is refused for %s: no API call, no log, nothing saved", async (_name, who) => {
    const { result, api } = await flagRun(goodFlagRun(), {}, who());
    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    expect(api.calls()).toBe(0);
    expect(await prisma.agentLog.count()).toBe(0);
    expect(await prisma.studentFlag.count()).toBe(0);
  });

  it("does nothing without an API key", async () => {
    const { result, api } = await flagRun(goodFlagRun(), { config: null });
    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(api.calls()).toBe(0);
  });
});

describe("the daily limit is shared by every kind of run", () => {
  it("plan, flag and message runs all count towards the same limit", async () => {
    const config = { ...CONFIG, maxRunsPerDay: 2 };
    const good = "Dear {parent_name}, {student_name} has not had a lesson for 15 days. Please let us know if we can help. Best wishes, your child's teacher";
    const api = (replies: Reply[]) => fakeApi(replies).client;
    expect(await checkStudentForFlags(w.teacher, w.s1.id, { now: NOW, client: api(goodFlagRun()), config })).toMatchObject({ ok: true });
    expect(await draftParentMessage(w.teacher, w.s1.id, "FALLING_BEHIND", { now: NOW, client: api([message([toolUse("submit_message", { body: good })])]), config })).toMatchObject({ ok: true });
    const third = await draftWeeklyPlan(w.teacher, w.s1.id, { now: NOW, client: api([message([toolUse("submit_plan", { items: [planItem(1, "NEW", 2, 1, 3, "REPEAT_WEAK")] })])]), config });
    expect(third).toMatchObject({ ok: false, reason: "limit_reached" });
  });
});

// ---------------- messages ----------------

const GOOD_BODY = "Dear {parent_name}, {student_name} has not had a lesson for 15 days and attended 33% of the recent days. We would like to help. Please let us know a good time to talk. Best wishes, your child's teacher";
const messageRun = (replies: Reply[], kind: MessageKind = "FALLING_BEHIND", over: Parameters<typeof draftParentMessage>[3] = {}, who: { id: number; role: Role } = w.teacher, student: number = w.s1.id) => {
  const api = fakeApi(replies);
  return draftParentMessage(who, student, kind, { now: NOW, client: api.client, config: CONFIG, ...over }).then((result) => ({ result, api }));
};
const goodMessageRun = (body: string = GOOD_BODY): Reply[] => [message([toolUse("get_progress"), toolUse("get_attendance")]), message([toolUse("submit_message", { body })])];

describe("parent message drafts", () => {
  it("saves a PENDING draft with the placeholders still in it, and logs the run", async () => {
    const { result } = await messageRun(goodMessageRun());
    expect(result).toMatchObject({ ok: true });
    const saved = await prisma.message.findFirstOrThrow();
    expect(saved).toMatchObject({ studentId: w.s1.id, kind: "FALLING_BEHIND", body: GOOD_BODY, originalBody: GOOD_BODY, edited: false, status: "PENDING", decidedById: null, decidedAt: null });
    // The names are filled in only after approval: the database never holds them.
    expect(saved.body).not.toContain("Student One");
    const log = await prisma.agentLog.findFirstOrThrow();
    expect(log).toMatchObject({ action: "DRAFT_MESSAGE", status: "SUCCESS", messageId: saved.id, planId: null, outputSummary: `message ${saved.id}: FALLING_BEHIND, ${GOOD_BODY.length} characters, pending` });
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: "MESSAGE_DRAFTED" } })).toMatchObject({ actorId: w.teacher.id, entityType: "message", entityId: String(saved.id) });
  });

  it("tells the agent which kind of message to write, and gives it read tools only plus the hand-in", async () => {
    const { api } = await messageRun(goodMessageRun(), "ABSENCE");
    expect(api.requests[0].messages[0].content).toContain("absences");
    expect((api.requests[0].tools as Anthropic.Tool[]).map((t) => t.name)).toEqual(["get_progress", "get_recent_lessons", "get_attendance", "get_ratings", "get_flag_candidates", "submit_message"]);
    expect(api.requests[0].system).toContain("{student_name}");
  });

  describe("what it hands in is checked before it is saved", () => {
    const refused = async (input: unknown, expected: RegExp) => {
      const { result, api } = await messageRun([message([toolUse("submit_message", input)])]);
      expect(result).toMatchObject({ ok: false, reason: "bad_output" });
      expect(api.calls()).toBe(3);
      expect(await prisma.message.count()).toBe(0);
      expect((await prisma.agentLog.findFirstOrThrow()).errorMessage).toMatch(expected);
    };
    const withBody = (body: string) => ({ body });

    it("an unknown placeholder", () => refused(withBody(GOOD_BODY.replace("{parent_name}", "{teacher_name}")), /not a known placeholder/));
    it("a message that does not name the child", () => refused(withBody(GOOD_BODY.replace("{student_name}", "your child")), /\{student_name\}/));
    it("a number that is not in the student's records", () => refused(withBody(GOOD_BODY.replace("15 days", "21 days")), /The number 21/));
    it("an email address", () => refused(withBody(`${GOOD_BODY} Write to teacher@example.com`), /email address/));
    it("a phone number", () => refused(withBody(`${GOOD_BODY} Call 0712 345 678`), /phone number/));
    it("Arabic text", () => refused(withBody(`${GOOD_BODY} بسم الله الرحمن الرحيم`), /English/));
    it("a message that is too short", () => refused(withBody("Hi {student_name}"), /too short/));
    it("a field other than the body", () => refused({ body: GOOD_BODY, subject: "Hello" }, /Give the message as/));
    it("a body that is not text", () => refused({ body: 12345 }, /Give the message as/));
  });

  it("a refused draft is explained, and a corrected one is saved", async () => {
    const { result, api } = await messageRun([message([toolUse("submit_message", { body: GOOD_BODY.replace("15 days", "21 days") })]), message([toolUse("submit_message", { body: GOOD_BODY })])]);
    expect(result).toMatchObject({ ok: true });
    expect((api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0].content).toContain("The number 21");
    expect(await prisma.message.count()).toBe(1);
  });

  describe("when no draft is made, and nothing is spent", () => {
    it("a draft of the same kind is already waiting; another kind is allowed", async () => {
      await messageRun(goodMessageRun());
      const { result, api } = await messageRun(goodMessageRun());
      expect(result).toMatchObject({ ok: false, reason: "draft_exists" });
      expect(api.calls()).toBe(0);
      expect((await messageRun(goodMessageRun(), "PROGRESS_UPDATE")).result).toMatchObject({ ok: true });
      expect(await prisma.message.count()).toBe(2);
    });
    it("after a rejection a new draft of that kind is allowed", async () => {
      await messageRun(goodMessageRun());
      await prisma.message.updateMany({ data: { status: "REJECTED", decidedById: w.teacher.id, decidedAt: NOW } });
      expect((await messageRun(goodMessageRun())).result).toMatchObject({ ok: true });
    });
    it.each([
      ["no parent is linked", async () => prisma.studentGuardian.deleteMany()],
      ["the parent is not marked to receive messages", async () => prisma.studentGuardian.updateMany({ data: { receivesMessages: false } })],
      ["the parent's account is suspended", async () => prisma.user.update({ where: { id: w.parent.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: NOW } })],
    ])("%s", async (_name, setup) => {
      await setup();
      const { result, api } = await messageRun(goodMessageRun());
      expect(result).toMatchObject({ ok: false, reason: "no_parent" });
      expect(api.calls()).toBe(0);
      expect(await prisma.agentLog.count()).toBe(0);
    });
    it.each<[string, () => { id: number; role: Role }]>([
      ["a teacher of another class", () => w.other],
      ["an administrator", () => w.admin],
      ["a parent of that student", () => w.parent],
    ])("%s is refused", async (_name, who) => {
      const { result, api } = await messageRun(goodMessageRun(), "FALLING_BEHIND", {}, who());
      expect(result).toMatchObject({ ok: false, reason: "not_found" });
      expect(api.calls()).toBe(0);
      expect(await prisma.message.count()).toBe(0);
    });
    it("no API key", async () => {
      expect((await messageRun(goodMessageRun(), "FALLING_BEHIND", { config: null })).result).toMatchObject({ reason: "not_configured" });
    });
  });

  it("asking for a flag or plan tool in a message run is refused, and creates nothing", async () => {
    const { result, api } = await messageRun([message([toolUse("submit_flags", { flags: [ALL_FIVE[0]] }), toolUse("submit_plan", {})]), message([toolUse("submit_message", { body: GOOD_BODY })])]);
    expect(result).toMatchObject({ ok: true });
    const answers = api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[];
    expect(answers.map((a) => a.is_error)).toEqual([true, true]);
    expect(await prisma.studentFlag.count()).toBe(0);
  });

  it("API errors and bad replies save nothing", async () => {
    for (const replies of [[new Anthropic.APIConnectionTimeoutError()], [message([], "end_turn")], [message([toolUse("submit_message", { body: GOOD_BODY })], "max_tokens")]] as Reply[][]) {
      await prisma.agentLog.deleteMany();
      expect((await messageRun(replies)).result.ok).toBe(false);
      expect(await prisma.message.count()).toBe(0);
      expect(await prisma.agentLog.count({ where: { status: "RUNNING" } })).toBe(0);
    }
  });
});
