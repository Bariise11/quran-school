import { splitName } from "@/lib/school/validation";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Role } from "@/generated/prisma/enums";
import { readAgentConfig, type AgentConfig } from "@/lib/agent/config";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";
import { fakeApi, message, planItem, text, toolUse, type Reply } from "./helpers/fake-api";
import { seedMiniReference } from "./helpers/quran";

// The agent, tested with a fake API: no network, no key, no cost.
// Test world (see tests/helpers/quran.ts): surah 1 has 7 ayahs (page 1), surah 2 has 6 (pages 2 and 3).
// "Today" is Tuesday 30 June 2026, so the planned week starts on Saturday 4 July
// and has five school days (Sat, Sun, Mon, Tue, Wed = slots 1 to 5).

const NOW = new Date("2026-06-30T10:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const CONFIG: AgentConfig = { apiKey: "test-key", model: "test-model", maxRunsPerDay: 30 };

type World = Awaited<ReturnType<typeof build>>;
let w: World;

async function build() {
  await resetDatabase();
  await seedMiniReference();
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { timezone: "UTC", revisionOverdueDays: 14 } });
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
  const s3 = await student("Student Three", classB.id);
  await prisma.studentGuardian.create({ data: { studentId: s1.id, parentId: parent.id, relationship: "MOTHER" } });
  // Student One: surah 1 memorized (passed, 10 days ago); surah 2 ayahs 1-3 were weak (5 days ago).
  const lesson = (studentId: number, over: Record<string, unknown>) =>
    prisma.lesson.create({ data: { studentId, lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED", ...over } });
  await lesson(s1.id, {});
  await lesson(s1.id, { lessonDate: day("2026-06-25"), surahNumber: 2, startAyah: 1, endAyah: 3, status: "WEAK" });
  await lesson(s2.id, {});
  return { teacher, other, admin, parent, classA, classB, s1, s2, s3 };
}

beforeEach(async () => {
  w = await build();
});
afterAll(disconnect);

const goodPlan = {
  items: [
    planItem(1, "NEW", 2, 1, 3, "REPEAT_WEAK"),
    planItem(2, "REVISION", 1, 1, 7, "REVISE_RECENT"),
    planItem(3, "NEW", 2, 4, 6, "NEXT_NEW"),
  ],
};
// Look at progress and the week, then hand in a plan.
const goodRun = (plan: unknown = goodPlan): Reply[] => [
  message([toolUse("get_progress"), toolUse("get_week")]),
  message([toolUse("get_page_ranges", { from_page: 1, to_page: 3 })]),
  message([toolUse("submit_plan", plan)]),
];

const run = (replies: Reply[], over: Parameters<typeof draftWeeklyPlan>[2] = {}, who: { id: number; role: Role } = w.teacher, student = w.s1.id) => {
  const api = fakeApi(replies);
  return draftWeeklyPlan(who, student, { now: NOW, client: api.client, config: CONFIG, ...over }).then((result) => ({ result, api }));
};
const counts = async () => ({ plans: await prisma.plan.count(), items: await prisma.planItem.count(), logs: await prisma.agentLog.count(), messages: await prisma.message.count(), lessons: await prisma.lesson.count() });

describe("a good run", () => {
  it("saves a PENDING plan with its items, and nothing else", async () => {
    const lessonsBefore = await prisma.lesson.count();
    const { result } = await run(goodRun());
    expect(result).toMatchObject({ ok: true });

    const plan = await prisma.plan.findFirstOrThrow({ include: { items: { orderBy: { id: "asc" } } } });
    expect(plan).toMatchObject({ studentId: w.s1.id, weekStart: day("2026-07-04"), status: "PENDING", decidedById: null, decidedAt: null, edited: false });
    expect(plan.items.map((i) => [i.planDate.toISOString().slice(0, 10), i.lessonType, i.surahNumber, i.startAyah, i.endAyah, i.reason])).toEqual([
      ["2026-07-04", "NEW", 2, 1, 3, "REPEAT_WEAK"],
      ["2026-07-05", "REVISION", 1, 1, 7, "REVISE_RECENT"],
      ["2026-07-06", "NEW", 2, 4, 6, "NEXT_NEW"],
    ]);
    // It changed no lesson and wrote no message.
    expect(await prisma.lesson.count()).toBe(lessonsBefore);
    expect(await prisma.message.count()).toBe(0);
  });

  it("logs the run: who, which student, model, status, plan, tokens, and a summary of numbers", async () => {
    await run(goodRun(), { ip: "10.0.0.9" });
    const log = await prisma.agentLog.findFirstOrThrow();
    const plan = await prisma.plan.findFirstOrThrow();
    expect(log).toMatchObject({ triggeredById: w.teacher.id, studentId: w.s1.id, action: "GENERATE_PLAN", model: "test-model", status: "SUCCESS", planId: plan.id, errorMessage: null, inputTokens: 300, outputTokens: 60 });
    expect(log.durationMs).toBeGreaterThanOrEqual(0);
    expect(log.inputSummary).toBe(`student ${w.s1.id}; week 2026-07-04; 5 days; 1 pages memorized; 3 calls; tools: get_progress x1, get_week x1, get_page_ranges x1, submit_plan x1`);
    expect(log.outputSummary).toBe(`plan ${plan.id}: 3 items (2 new, 1 revision), pending`);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "PLAN_DRAFTED" } });
    expect(audit).toMatchObject({ actorId: w.teacher.id, entityType: "plan", entityId: String(plan.id), ipAddress: "10.0.0.9" });
  });

  it("sends the model, the tools (six read-only and one to hand in a plan) and a system prompt", async () => {
    const { api } = await run(goodRun());
    const first = api.requests[0];
    expect(first.model).toBe("test-model");
    expect(first.max_tokens).toBe(2000);
    expect((first.tools as Anthropic.Tool[]).map((t) => t.name)).toEqual(["get_progress", "get_recent_lessons", "get_mistakes", "get_attendance", "get_ratings", "get_week", "get_page_ranges", "submit_plan"]);
    expect(first.system).toContain("never see names");
  });

  it("none of the tools takes a student number: the agent can only see this one student", async () => {
    const { api } = await run(goodRun());
    for (const tool of (api.requests[0].tools ?? []) as Anthropic.Tool[]) {
      const properties = Object.keys((tool.input_schema as { properties?: object }).properties ?? {});
      expect(properties.filter((p) => /student|user|teacher|class|parent/i.test(p))).toEqual([]);
    }
  });

  it("answers the page-range tool from the verified table", async () => {
    const { api } = await run(goodRun());
    const results = api.requests[2].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[];
    expect(JSON.parse(results[0].content as string)).toEqual([
      { page: 1, surah: 1, startAyah: 1, endAyah: 7 },
      { page: 2, surah: 2, startAyah: 1, endAyah: 3 },
      { page: 3, surah: 2, startAyah: 4, endAyah: 6 },
    ]);
  });

  it("a rejected plan does not stop a new draft for the same week", async () => {
    await run(goodRun());
    await prisma.plan.updateMany({ data: { status: "REJECTED", decidedById: w.teacher.id, decidedAt: NOW } });
    expect((await run(goodRun())).result).toMatchObject({ ok: true });
    expect(await prisma.plan.count()).toBe(2);
  });
});

describe("who can start a run, and when nothing is spent", () => {
  it("without an API key it does nothing and says so", async () => {
    const { result, api } = await run(goodRun(), { config: null });
    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(api.calls()).toBe(0);
    expect(await counts()).toMatchObject({ plans: 0, logs: 0 });
  });

  it("treats the placeholder from .env.example as no key", () => {
    expect(readAgentConfig({ ANTHROPIC_API_KEY: "CHANGE_ME" })).toBeNull();
    expect(readAgentConfig({ ANTHROPIC_API_KEY: "  " })).toBeNull();
    expect(readAgentConfig({})).toBeNull();
    expect(readAgentConfig({ ANTHROPIC_API_KEY: "sk-test" })).toMatchObject({ apiKey: "sk-test", maxRunsPerDay: 30 });
    expect(readAgentConfig({ ANTHROPIC_API_KEY: "sk-test", AGENT_MAX_RUNS_PER_DAY: "5", AGENT_MODEL: "m" })).toMatchObject({ maxRunsPerDay: 5, model: "m" });
    expect(readAgentConfig({ ANTHROPIC_API_KEY: "sk-test", AGENT_MAX_RUNS_PER_DAY: "abc" })?.maxRunsPerDay).toBe(30);
  });

  it.each<[string, () => { id: number; role: Role }]>([
    ["a teacher of another class", () => w.other],
    ["an administrator", () => w.admin],
    ["a parent of that very student", () => w.parent],
  ])("refuses %s: no API call, no log, nothing saved", async (_name, who) => {
    const { result, api } = await run(goodRun(), {}, who());
    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    expect(api.calls()).toBe(0);
    expect(await counts()).toMatchObject({ plans: 0, logs: 0 });
  });

  it("refuses a suspended teacher, and a caller who only CLAIMS to be a teacher", async () => {
    await prisma.user.update({ where: { id: w.teacher.id }, data: { status: "SUSPENDED", statusReason: "x", statusChangedAt: NOW } });
    expect((await run(goodRun())).result).toMatchObject({ ok: false, reason: "not_found" });
    expect((await run(goodRun(), {}, { id: w.parent.id, role: "TEACHER" })).result).toMatchObject({ ok: false, reason: "not_found" });
    expect(await counts()).toMatchObject({ plans: 0, logs: 0 });
  });

  it("refuses a student who left, a closed class, and a student that does not exist or is not a number", async () => {
    await prisma.student.update({ where: { id: w.s2.id }, data: { isActive: false, leftOn: day("2026-06-01") } });
    expect((await run(goodRun(), {}, w.teacher, w.s2.id)).result).toMatchObject({ reason: "not_found" });
    expect((await run(goodRun(), {}, w.teacher, 99999)).result).toMatchObject({ reason: "not_found" });
    expect((await run(goodRun(), {}, w.teacher, "abc" as unknown as number)).result).toMatchObject({ reason: "not_found" });
    expect((await run(goodRun(), {}, w.teacher, w.s3.id)).result).toMatchObject({ reason: "not_found" });
    expect(await counts()).toMatchObject({ plans: 0, logs: 0 });
  });

  it("a student with no lessons gets no run: there is nothing to plan from", async () => {
    const fresh = await prisma.student.create({ data: { fullName: "New Kid", ...splitName("New Kid"), dateOfBirth: day("2016-01-01"), joinedOn: day("2026-06-01"), classId: w.classA.id } });
    const { result, api } = await run(goodRun(), {}, w.teacher, fresh.id);
    expect(result).toMatchObject({ ok: false, reason: "no_history" });
    expect(api.calls()).toBe(0);
  });

  it("a voided lesson does not count as history", async () => {
    await prisma.lesson.updateMany({ where: { studentId: w.s2.id }, data: { voidedAt: NOW, voidedById: w.teacher.id } });
    expect((await run(goodRun(), {}, w.teacher, w.s2.id)).result).toMatchObject({ reason: "no_history" });
  });

  it.each(["PENDING", "APPROVED"] as const)("a %s plan for the week stops a second draft before any API call", async (status) => {
    await run(goodRun());
    if (status === "APPROVED") await prisma.plan.updateMany({ data: { status, decidedById: w.teacher.id, decidedAt: NOW } });
    const { result, api } = await run(goodRun());
    expect(result).toMatchObject({ ok: false, reason: "plan_exists", planId: expect.any(Number) });
    expect(api.calls()).toBe(0);
    expect(await prisma.agentLog.count()).toBe(1);
  });
});

describe("the daily limit", () => {
  const log = (createdAt: Date, status: "SUCCESS" | "FAILED" | "RUNNING" = "SUCCESS", studentId = w.s2.id) =>
    prisma.agentLog.create({ data: { triggeredById: w.teacher.id, studentId, action: "GENERATE_PLAN", inputSummary: "x", outputSummary: "x", model: "m", status, createdAt } });
  const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

  it("stops at the limit without calling the API, and says so", async () => {
    await log(hoursAgo(1));
    await log(hoursAgo(2), "FAILED");
    const { result, api } = await run(goodRun(), { config: { ...CONFIG, maxRunsPerDay: 2 } });
    expect(result).toMatchObject({ ok: false, reason: "limit_reached" });
    expect(api.calls()).toBe(0);
    expect(await prisma.plan.count()).toBe(0);
  });

  it("failed runs count too (they cost money)", async () => {
    await log(hoursAgo(1), "FAILED");
    expect((await run(goodRun(), { config: { ...CONFIG, maxRunsPerDay: 1 } })).result).toMatchObject({ reason: "limit_reached" });
  });

  it("runs older than 24 hours do not count; the run just under the limit goes ahead", async () => {
    await log(hoursAgo(25));
    await log(hoursAgo(23));
    expect((await run(goodRun(), { config: { ...CONFIG, maxRunsPerDay: 3 } })).result).toMatchObject({ ok: true });
  });

  it("each run adds one to the count", async () => {
    const config = { ...CONFIG, maxRunsPerDay: 2 };
    expect((await run(goodRun(), { config })).result).toMatchObject({ ok: true });
    expect((await run(goodRun(), { config }, w.teacher, w.s2.id)).result).toMatchObject({ ok: true });
    expect((await run(goodRun(), { config }, w.teacher, w.s2.id)).result.ok).toBe(false);
    const third = await prisma.student.create({ data: { fullName: "Third", ...splitName("Third"), dateOfBirth: day("2015-03-09"), joinedOn: day("2026-01-01"), classId: w.classA.id } });
    await prisma.lesson.create({ data: { studentId: third.id, lessonDate: day("2026-06-20"), surahNumber: 1, startAyah: 1, endAyah: 7, lessonType: "NEW", status: "PASSED" } });
    expect((await run(goodRun(), { config }, w.teacher, third.id)).result).toMatchObject({ reason: "limit_reached" });
  });

  it("runs that start at the same moment are counted one by one, so the limit holds", async () => {
    const config = { ...CONFIG, maxRunsPerDay: 1 };
    const slow = (): Reply[] => [async () => { await new Promise((r) => setTimeout(r, 150)); return message([toolUse("submit_plan", goodPlan)]); }];
    const results = await Promise.all([run(slow(), { config }), run(slow(), { config }, w.teacher, w.s2.id)]);
    expect(results.map((r) => r.result.ok).sort()).toEqual([false, true]);
    expect(await prisma.agentLog.count()).toBe(1);
  });

  it("every run takes the shared database lock before it counts, so the limit can not be beaten by timing", async () => {
    // Hold the lock ourselves. A run must wait for it: nothing is logged and the API is not called until it is let go.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(8802)`;
        await held;
      },
      { timeout: 20_000 },
    );
    await new Promise((r) => setTimeout(r, 300));
    const api = fakeApi(goodRun());
    const pending = draftWeeklyPlan(w.teacher, w.s1.id, { now: NOW, client: api.client, config: CONFIG });
    await new Promise((r) => setTimeout(r, 700));
    expect(await prisma.agentLog.count()).toBe(0);
    expect(api.calls()).toBe(0);
    release();
    await holder;
    expect(await pending).toMatchObject({ ok: true });
  });

  it("two runs for the same student at the same moment: one runs, the other is told it is busy", async () => {
    const slow = (): Reply[] => [async () => { await new Promise((r) => setTimeout(r, 150)); return message([toolUse("submit_plan", goodPlan)]); }];
    const results = await Promise.all([run(slow()), run(slow())]);
    const failed = results.map((r) => r.result).filter((r) => !r.ok);
    expect(results.filter((r) => r.result.ok)).toHaveLength(1);
    expect(failed[0]).toMatchObject({ reason: "busy" });
    expect(await prisma.plan.count()).toBe(1);
  });

  it("a run that never finished is closed after a few minutes; a fresh one blocks the student", async () => {
    const stale = await log(new Date(NOW.getTime() - 10 * 60_000), "RUNNING", w.s1.id);
    expect((await run(goodRun())).result).toMatchObject({ ok: true });
    expect(await prisma.agentLog.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ status: "FAILED", errorMessage: expect.stringContaining("Abandoned") });

    const fresh = await log(new Date(NOW.getTime() - 60_000), "RUNNING", w.s2.id);
    expect((await run(goodRun(), {}, w.teacher, w.s2.id)).result).toMatchObject({ reason: "busy" });
    expect((await prisma.agentLog.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe("RUNNING");
  });
});

describe("what the agent hands in is checked before anything is saved", () => {
  // Every kind of bad plan is handed in three times (the limit), then the run fails and saves no plan.
  const bad: [string, unknown][] = [
    ["a surah that does not exist", { items: [planItem(1, "NEW", 3, 1, 2, "NEXT_NEW")] }],
    ["a surah number of 200", { items: [planItem(1, "NEW", 200, 1, 2, "NEXT_NEW")] }],
    ["an ayah beyond the end of the surah", { items: [planItem(1, "NEW", 2, 4, 9, "NEXT_NEW")] }],
    ["a last ayah before the first", { items: [planItem(1, "NEW", 2, 5, 4, "NEXT_NEW")] }],
    ["a slot that is not a school day of the week", { items: [planItem(6, "NEW", 2, 4, 6, "NEXT_NEW")] }],
    ["a revision of ayahs not memorized yet", { items: [planItem(1, "REVISION", 2, 1, 3, "REVISE_RECENT")] }],
    ["a new lesson of ayahs already memorized", { items: [planItem(1, "NEW", 1, 1, 7, "NEXT_NEW")] }],
    ["more than three items on one day", { items: [planItem(1, "NEW", 2, 4, 4, "NEXT_NEW"), planItem(1, "NEW", 2, 5, 5, "NEXT_NEW"), planItem(1, "NEW", 2, 6, 6, "NEXT_NEW"), planItem(1, "REVISION", 1, 1, 7, "REVISE_RECENT")] }],
    ["the same lesson twice on one day", { items: [planItem(1, "NEW", 2, 4, 6, "NEXT_NEW"), planItem(1, "NEW", 2, 4, 6, "NEXT_NEW")] }],
    ["a reason that is not on the list", { items: [planItem(1, "NEW", 2, 4, 6, "BECAUSE_I_SAY_SO")] }],
    ["a free-text note added to an item", { items: [{ ...planItem(1, "NEW", 2, 4, 6, "NEXT_NEW"), note: "Please tell the parent" }] }],
    ["a free-text note added to the plan", { items: [planItem(1, "NEW", 2, 4, 6, "NEXT_NEW")], comment: "hello" }],
    ["an item with a missing field", { items: [{ slot: 1, lesson_type: "NEW", surah: 2, start_ayah: 4 }] }],
    ["an ayah that is text", { items: [{ ...planItem(1, "NEW", 2, 4, 6, "NEXT_NEW"), end_ayah: "six" }] }],
    ["a decimal ayah", { items: [{ ...planItem(1, "NEW", 2, 4, 6, "NEXT_NEW"), end_ayah: 5.5 }] }],
    ["an empty plan", { items: [] }],
    ["no items at all", {}],
    ["a plan that is not an object", "just text"],
    ["a plan with too many items", { items: Array.from({ length: 16 }, (_, i) => planItem((i % 5) + 1, "NEW", 2, 4, 6, "NEXT_NEW")) }],
  ];

  it.each(bad)("refuses %s: nothing saved, the run is logged as failed", async (_name, plan) => {
    const { result, api } = await run([message([toolUse("submit_plan", plan)])]);
    expect(result).toMatchObject({ ok: false, reason: "bad_output" });
    expect(api.calls()).toBe(3); // handed in three times, each time told what was wrong
    expect(await counts()).toMatchObject({ plans: 0, items: 0, logs: 1 });
    const log = await prisma.agentLog.findFirstOrThrow();
    expect(log).toMatchObject({ status: "FAILED", planId: null, outputSummary: "no result saved" });
    expect(log.errorMessage).toBeTruthy();
  });

  it("tells the agent what was wrong, and accepts a corrected plan", async () => {
    const { result, api } = await run([message([toolUse("submit_plan", { items: [planItem(1, "NEW", 2, 4, 9, "NEXT_NEW")] })]), message([toolUse("submit_plan", goodPlan)])]);
    expect(result).toMatchObject({ ok: true });
    const answer = (api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0];
    expect(answer.is_error).toBe(true);
    expect(answer.content).toContain("Surah 2 has only 6 ayahs");
    expect(await prisma.plan.count()).toBe(1);
  });

  it("a plan with one good item and one bad item is refused as a whole", async () => {
    const { result } = await run([message([toolUse("submit_plan", { items: [planItem(1, "NEW", 2, 4, 6, "NEXT_NEW"), planItem(2, "NEW", 3, 1, 1, "NEXT_NEW")] })])]);
    expect(result).toMatchObject({ ok: false });
    expect(await prisma.planItem.count()).toBe(0);
  });
});

describe("when the model or the API misbehaves, nothing is saved and the run is logged", () => {
  const apiError = (status: number) => Anthropic.APIError.generate(status, { error: { type: "x", message: "secret details from the server" } }, "secret details from the server", new Headers());

  const failing: [string, Reply[], string, RegExp][] = [
    ["a rate limit (429)", [apiError(429)], "api_error", /RateLimitError status 429/],
    ["an overloaded service (529)", [apiError(529)], "api_error", /status 529/],
    ["a server error (500)", [apiError(500)], "api_error", /InternalServerError status 500/],
    ["a refused API key (401)", [apiError(401)], "api_error", /AuthenticationError status 401/],
    ["a bad request (400)", [apiError(400)], "api_error", /BadRequestError status 400/],
    ["no connection", [new Anthropic.APIConnectionError({ message: "offline" })], "api_error", /APIConnectionError/],
    ["a timeout of one call", [new Anthropic.APIConnectionTimeoutError()], "timeout", /timeout/],
    ["some other error", [new TypeError("boom: secret")], "api_error", /unexpected TypeError/],
    ["a reply with no tool call (only text)", [message([text("Here is a plan: surah 2...")], "end_turn")], "bad_output", /without handing in a result/],
    ["a reply that was cut off", [message([toolUse("submit_plan", goodPlan)], "max_tokens")], "bad_output", /cut off or refused \(max_tokens\)/],
    ["a refusal", [message([text("I can not do that")], "refusal")], "bad_output", /refused/],
    ["an empty reply", [message([], "end_turn")], "bad_output", /without handing in a result/],
  ];

  it.each(failing)("%s", async (_name, replies, reason, errorText) => {
    const { result } = await run(replies);
    expect(result).toMatchObject({ ok: false, reason });
    expect(await counts()).toMatchObject({ plans: 0, items: 0, logs: 1 });
    const log = await prisma.agentLog.findFirstOrThrow();
    expect(log).toMatchObject({ status: "FAILED", planId: null, outputSummary: "no result saved" });
    expect(log.errorMessage).toMatch(errorText);
    // The log keeps the kind and status of the error, never the server's own words.
    expect(log.errorMessage).not.toMatch(/secret/);
    expect(await prisma.agentLog.count({ where: { status: "RUNNING" } })).toBe(0);
  });

  it("the message shown to the teacher does not contain the server's words either", async () => {
    const { result } = await run([apiError(500)]);
    expect(result.ok === false && result.message).not.toMatch(/secret/);
  });

  it("a run that takes too long is stopped and logged as a timeout", async () => {
    const hang: Reply = (_request, signal) => new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Anthropic.APIUserAbortError())));
    const { result } = await run([hang], { totalTimeoutMs: 50 });
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
    expect((await prisma.agentLog.findFirstOrThrow()).status).toBe("FAILED");
    expect(await prisma.plan.count()).toBe(0);
  });

  it("an agent that only keeps reading stops after the call limit", async () => {
    const { result, api } = await run([message([toolUse("get_progress")])]);
    expect(result).toMatchObject({ ok: false, reason: "bad_output" });
    expect(api.calls()).toBe(8);
  });

  it("a call to a tool that does not exist is answered with an error and changes nothing", async () => {
    const { result, api } = await run([message([toolUse("approve_plan", { planId: 1 })]), message([toolUse("delete_student", { id: 1 })]), message([toolUse("submit_plan", goodPlan)])]);
    expect(result).toMatchObject({ ok: true });
    const answer = (api.requests[1].messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0];
    expect(answer).toMatchObject({ is_error: true, content: "There is no tool called approve_plan." });
    expect(await prisma.plan.findFirstOrThrow()).toMatchObject({ status: "PENDING", decidedById: null });
    expect(await prisma.student.count()).toBe(3);
  });

  it("a page-range call with nonsense numbers is answered with an error", async () => {
    const { api } = await run([message([toolUse("get_page_ranges", { from_page: 1, to_page: 400 })]), message([toolUse("get_page_ranges", { from_page: "x" })]), message([toolUse("submit_plan", goodPlan)])]);
    const answers = [api.requests[1], api.requests[2]].map((r) => (r.messages.at(-1)?.content as Anthropic.ToolResultBlockParam[])[0]);
    expect(answers.map((a) => a.is_error)).toEqual([true, true]);
  });

  it("when the plan has been saved by someone else a moment before, the run fails cleanly", async () => {
    const racing: Reply = async () => {
      await prisma.plan.create({ data: { studentId: w.s1.id, weekStart: day("2026-07-04"), status: "PENDING" } });
      return message([toolUse("submit_plan", goodPlan)]);
    };
    const { result } = await run([racing]);
    expect(result).toMatchObject({ ok: false, reason: "plan_exists" });
    expect(await prisma.plan.count()).toBe(1);
    expect(await prisma.planItem.count()).toBe(0);
    expect((await prisma.agentLog.findFirstOrThrow()).status).toBe("FAILED");
  });
});
