import Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { studentScope, type Who } from "@/lib/school/access";
import { isoDay } from "@/lib/school/dates";
import type { PlanItemInput } from "@/lib/school/plan-rules";
import { parseId } from "@/lib/school/validation";
import { LIMITS, readAgentConfig, type AgentConfig } from "./config";
import { loadFacts, type LoadedFacts } from "./facts";
import { SUBMIT_TOOL, TOOL_DEFINITIONS, checkSubmittedPlan, runReadTool } from "./tools";

// The agent that drafts a student's weekly plan.
//
// What it CAN do: call the read-only tools of ONE student and hand in a plan.
// What happens then: our code checks the plan (tools.ts) and saves it as a PENDING
// draft. Nothing here can approve a plan, send a message, change a person or
// delete anything; approving is a teacher's own action (src/lib/school/plans.ts),
// and tests/agent-safety.test.ts checks that this folder cannot reach it.
// Every run is written to agent_logs: before it starts (status RUNNING, which also
// counts towards the daily limit) and again when it ends.

export type AgentClient = {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming, options?: { timeout?: number; signal?: AbortSignal }): Promise<Anthropic.Message> };
};

export type PlanRunFailure = "not_configured" | "not_found" | "no_history" | "plan_exists" | "limit_reached" | "busy" | "api_error" | "timeout" | "bad_output";
export type PlanRunResult = { ok: true; planId: number; logId: number } | { ok: false; reason: PlanRunFailure; message: string; planId?: number };

const SYSTEM_PROMPT = `You plan one student's Quran memorization and revision for the coming school week. You never see names: the student is only a number.

Use the read-only tools to look at the student's progress, recent lessons, mistakes, attendance and the week. Use get_page_ranges to choose exact ayah ranges. Then call submit_plan exactly once.

Rules for the plan:
- Each item is one lesson on one school day (a slot). Respect the limits from get_week.
- NEW items continue from the student's next new lesson, or repeat a new lesson that was weak or incomplete. Match the student's recent pace: do not plan much more new material than they passed in the last 4 weeks.
- REVISION items only contain ayahs the student has already memorized. Put pages that are overdue for revision first, then pages with many mistakes, then recently memorized pages.
- When attendance is low, plan less.
- Give every item the reason that fits it. You can not write notes or any other text in the plan.
- Never write or quote Quran text. Use only numbers.
- The plan is a draft. A teacher reviews, changes and approves it before it has any effect.
If submit_plan returns problems, fix exactly those and submit again.`;

const FAILURE_TEXT: Record<PlanRunFailure, string> = {
  not_configured: "The AI assistant is not set up yet. Ask the administrator to add the API key.",
  not_found: "This student does not exist, or is not one of yours.",
  no_history: "This student has no lessons yet. Record some lessons first: the AI plans from the student's history.",
  plan_exists: "A plan for this week already exists. Review it, or reject it to draft a new one.",
  limit_reached: "The limit of AI runs for today has been reached. Try again tomorrow.",
  busy: "A plan for this student is already being drafted. Wait a minute and look again.",
  api_error: "The AI service could not be used right now. Nothing was saved. Try again in a few minutes.",
  timeout: "The AI service took too long. Nothing was saved. Try again.",
  bad_output: "The AI did not produce a plan that passed the checks. Nothing was saved. Try again.",
};
const fail = (reason: PlanRunFailure, planId?: number): PlanRunResult => ({ ok: false, reason, message: FAILURE_TEXT[reason], planId });

const ADVISORY_LOCK_KEY = 8802; // all "reserve a run" steps queue behind this number

export function createAgentClient(config: AgentConfig): AgentClient {
  return new Anthropic({ apiKey: config.apiKey, maxRetries: 1, timeout: LIMITS.requestTimeoutMs });
}

// A short, safe description of an API error for the log: its kind and status, never its body.
function describeError(error: unknown): { reason: PlanRunFailure; text: string } {
  if (error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError) return { reason: "timeout", text: `timeout (${error.name})` };
  if (error instanceof Anthropic.APIError) return { reason: "api_error", text: `${error.name} status ${error.status ?? "none"}` };
  if (error instanceof Error) return { reason: "api_error", text: `unexpected ${error.name}` };
  return { reason: "api_error", text: "unexpected error" };
}

type Reservation = { ok: true; logId: number } | { ok: false; reason: "limit_reached" | "busy" };

// Writes the RUNNING log row, unless the daily limit is used up or this student already
// has a run in progress. The lock makes two runs that start together count one by one.
async function reserveRun(teacherId: number, studentId: number, config: AgentConfig, weekStart: Date, now: Date): Promise<Reservation> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEY})`;
      // A run still "running" long after it started never finished (the server stopped): close it.
      await tx.agentLog.updateMany({
        where: { status: "RUNNING", createdAt: { lt: new Date(now.getTime() - LIMITS.staleRunMinutes * 60_000) } },
        data: { status: "FAILED", errorMessage: "Abandoned: no result after several minutes.", outputSummary: "no plan saved" },
      });
      const used = await tx.agentLog.count({ where: { createdAt: { gte: new Date(now.getTime() - LIMITS.runWindowHours * 3_600_000) } } });
      if (used >= config.maxRunsPerDay) return { ok: false as const, reason: "limit_reached" as const };
      const log = await tx.agentLog.create({
        data: { triggeredById: teacherId, studentId, action: "GENERATE_PLAN", inputSummary: `student ${studentId}; week ${isoDay(weekStart)}`, outputSummary: "", model: config.model, status: "RUNNING" },
        select: { id: true },
      });
      return { ok: true as const, logId: log.id };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { ok: false, reason: "busy" };
    throw error;
  }
}

export async function draftWeeklyPlan(
  teacher: Who,
  studentIdInput: unknown,
  options: { now?: Date; client?: AgentClient; config?: AgentConfig | null; ip?: string | null; totalTimeoutMs?: number } = {},
): Promise<PlanRunResult> {
  const now = options.now ?? new Date();
  const config = options.config === undefined ? readAgentConfig() : options.config;
  if (!config) return fail("not_configured");

  // Only a teacher of this student. The role is read from the database, not taken from the caller.
  const studentId = parseId(studentIdInput);
  const actor = await prisma.user.findUnique({ where: { id: teacher.id }, select: { role: true, status: true } });
  if (!studentId || teacher.role !== "TEACHER" || actor?.role !== "TEACHER" || actor.status !== "ACTIVE") return fail("not_found");
  const allowed = await prisma.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(teacher)] }, select: { id: true } });
  if (!allowed) return fail("not_found");

  const loaded = await loadFacts(studentId, now);
  if (!loaded) return fail("no_history");
  const existing = await prisma.plan.findFirst({ where: { studentId, weekStart: loaded.week.weekStart, status: { not: "REJECTED" } }, select: { id: true } });
  if (existing) return fail("plan_exists", existing.id);
  if (loaded.week.days.length === 0) return fail("not_found");

  const reservation = await reserveRun(teacher.id, studentId, config, loaded.week.weekStart, now);
  if (!reservation.ok) return fail(reservation.reason);
  const { logId } = reservation;

  const started = Date.now();
  const usage = { input: 0, output: 0 };
  const toolCalls: Record<string, number> = {};
  let turns = 0;

  const finishFailed = async (reason: PlanRunFailure, detail: string): Promise<PlanRunResult> => {
    await prisma.agentLog.update({
      where: { id: logId },
      data: {
        status: "FAILED",
        inputSummary: summary(loaded, turns, toolCalls),
        outputSummary: "no plan saved",
        errorMessage: detail,
        inputTokens: usage.input,
        outputTokens: usage.output,
        durationMs: Date.now() - started,
      },
    });
    return fail(reason);
  };

  let items: PlanItemInput[] | null = null;
  try {
    items = await converse(config, options.client ?? createAgentClient(config), loaded, (name) => (toolCalls[name] = (toolCalls[name] ?? 0) + 1), usage, () => (turns += 1), options.totalTimeoutMs ?? LIMITS.totalTimeoutMs);
  } catch (error) {
    if (error instanceof BadOutput) return finishFailed("bad_output", error.message);
    const { reason, text } = describeError(error);
    return finishFailed(reason, text);
  }

  try {
    const planId = await prisma.$transaction(async (tx) => {
      const plan = await tx.plan.create({ data: { studentId, weekStart: loaded.week.weekStart, status: "PENDING" }, select: { id: true } });
      await tx.planItem.createMany({ data: items.map((item) => ({ planId: plan.id, planDate: item.planDate, lessonType: item.lessonType, surahNumber: item.surahNumber, startAyah: item.startAyah, endAyah: item.endAyah, reason: item.reason })) });
      await tx.agentLog.update({
        where: { id: logId },
        data: {
          status: "SUCCESS",
          planId: plan.id,
          inputSummary: summary(loaded, turns, toolCalls),
          outputSummary: `plan ${plan.id}: ${items.length} items (${items.filter((i) => i.lessonType === "NEW").length} new, ${items.filter((i) => i.lessonType === "REVISION").length} revision), pending`,
          inputTokens: usage.input,
          outputTokens: usage.output,
          durationMs: Date.now() - started,
        },
      });
      await writeAudit(tx, { actorId: teacher.id, action: "PLAN_DRAFTED", entityType: "plan", entityId: plan.id, summary: "An AI plan was drafted for review", details: { studentId, logId, items: items.length }, ip: options.ip });
      return plan.id;
    });
    return { ok: true, planId, logId };
  } catch (error) {
    // Another run saved a plan for the same week a moment earlier (the database allows one).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return finishFailed("plan_exists", "A plan for this week already existed when saving.");
    return finishFailed("api_error", `could not save the plan (${error instanceof Error ? error.name : "error"})`);
  }
}

function summary(loaded: LoadedFacts, turns: number, toolCalls: Record<string, number>): string {
  const tools = Object.entries(toolCalls)
    .map(([name, count]) => `${name} x${count}`)
    .join(", ");
  return `student ${loaded.facts.studentId}; week ${isoDay(loaded.week.weekStart)}; ${loaded.week.days.length} days; ${loaded.facts.progress.pagesMemorized} pages memorized; ${turns} calls; tools: ${tools || "none"}`;
}

class BadOutput extends Error {}

// The conversation with the API. Returns the checked plan items, or throws.
async function converse(
  config: AgentConfig,
  client: AgentClient,
  loaded: LoadedFacts,
  countTool: (name: string) => void,
  usage: { input: number; output: number },
  countTurn: () => void,
  totalTimeoutMs: number,
): Promise<PlanItemInput[]> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: `Plan the coming school week for student ${loaded.facts.studentId}.` }];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), totalTimeoutMs);
  let attempts = 0;
  let lastErrors: string[] = [];

  try {
    for (let turn = 1; turn <= LIMITS.maxTurns; turn++) {
      countTurn();
      const response = await client.messages.create(
        { model: config.model, max_tokens: LIMITS.maxTokensPerCall, system: SYSTEM_PROMPT, tools: TOOL_DEFINITIONS, messages },
        { timeout: LIMITS.requestTimeoutMs, signal: controller.signal },
      );
      usage.input += response.usage?.input_tokens ?? 0;
      usage.output += response.usage?.output_tokens ?? 0;
      messages.push({ role: "assistant", content: response.content });

      const stop: string | null = response.stop_reason;
      if (stop === "max_tokens" || stop === "refusal") throw new BadOutput(`The reply was cut off or refused (${stop}).`);
      const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
      if (calls.length === 0) throw new BadOutput("The AI finished without handing in a plan.");

      const results: Anthropic.ToolResultBlockParam[] = [];
      let accepted: PlanItemInput[] | null = null;
      for (const call of calls) {
        countTool(call.name);
        if (call.name === SUBMIT_TOOL) {
          attempts += 1;
          const checked = checkSubmittedPlan(call.input, loaded);
          if (checked.ok) {
            accepted = checked.items;
            results.push({ type: "tool_result", tool_use_id: call.id, content: "Plan received. A teacher will review it." });
          } else {
            lastErrors = checked.errors;
            results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: `The plan was not accepted:\n- ${checked.errors.join("\n- ")}` });
          }
        } else {
          const result = runReadTool(call.name, call.input, loaded);
          results.push(result.ok ? { type: "tool_result", tool_use_id: call.id, content: result.content } : { type: "tool_result", tool_use_id: call.id, is_error: true, content: result.error });
        }
      }
      if (accepted) return accepted;
      if (attempts >= LIMITS.maxSubmitAttempts) throw new BadOutput(`The plan failed the checks ${attempts} times: ${lastErrors.join(" | ")}`.slice(0, 500));
      messages.push({ role: "user", content: results });
    }
    throw new BadOutput(`No plan was handed in after ${LIMITS.maxTurns} calls.`);
  } finally {
    clearTimeout(timer);
  }
}
