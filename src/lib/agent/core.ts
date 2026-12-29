import Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@/generated/prisma/client";
import type { AgentAction } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { studentScope, type Who } from "@/lib/school/access";
import { isoDay } from "@/lib/school/dates";
import { parseId } from "@/lib/school/validation";
import { LIMITS, readAgentConfig, type AgentConfig } from "./config";
import { loadFacts, type LoadedFacts } from "./facts";

// The run loop shared by every kind of agent run (weekly plan, flags, parent message).
//
// What an agent CAN do: call the read-only tools of ONE student and hand in a result.
// What happens then: our code checks the result (spec.check) and saves it as a draft
// (spec.save). Nothing here can approve anything, send anything, change a person or delete.
// Every run is written to agent_logs: before it starts (status RUNNING, which also counts
// towards the daily limit) and again when it ends.

type Tx = Prisma.TransactionClient;

export type AgentClient = {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming, options?: { timeout?: number; signal?: AbortSignal }): Promise<Anthropic.Message> };
};

export type AgentFailure = "not_configured" | "not_found" | "no_history" | "plan_exists" | "draft_exists" | "no_parent" | "limit_reached" | "busy" | "api_error" | "timeout" | "bad_output";
export type RunFailure = { ok: false; reason: AgentFailure; message: string; planId?: number };
// logId is null when nothing was asked of the API (see `shortcut`).
export type RunSuccess<S> = { ok: true; logId: number | null; saved: S };

const FAILURE_TEXT: Record<AgentFailure, string> = {
  not_configured: "The AI assistant is not set up yet. Ask the administrator to add the API key.",
  not_found: "This student does not exist, or is not one of yours.",
  no_history: "This student has no lessons yet. Record some lessons first: the AI works from the student's history.",
  plan_exists: "A plan for this week already exists. Review it, or reject it to draft a new one.",
  draft_exists: "A draft of this kind is already waiting for your review. Decide on it first.",
  no_parent: "No parent is linked to this student to receive messages. Ask the administrator to link one.",
  limit_reached: "The limit of AI runs for today has been reached. Try again tomorrow.",
  busy: "An AI run for this student is already in progress. Wait a minute and look again.",
  api_error: "The AI service could not be used right now. Nothing was saved. Try again in a few minutes.",
  timeout: "The AI service took too long. Nothing was saved. Try again.",
  bad_output: "The AI did not produce a result that passed the checks. Nothing was saved. Try again.",
};
export const fail = (reason: AgentFailure, planId?: number): RunFailure => ({ ok: false, reason, message: FAILURE_TEXT[reason], planId });

export type CheckResult<V> = { ok: true; value: V } | { ok: false; errors: string[] };
export type ReadResult = { ok: true; content: string } | { ok: false; error: string };

// One kind of run. The wrapper functions (run.ts, flag-run.ts, message-run.ts) fill this in.
export type RunSpec<V, S extends object> = {
  action: AgentAction;
  system: string;
  userMessage: (loaded: LoadedFacts) => string;
  tools: Anthropic.Tool[]; // the ONLY tools this kind of run may use, the hand-in tool included
  submitTool: string;
  // What to answer if the database says the same draft was saved a moment earlier by another run.
  onDuplicate: AgentFailure;
  readTool: (name: string, input: unknown, loaded: LoadedFacts) => ReadResult;
  check: (input: unknown, loaded: LoadedFacts) => CheckResult<V>;
  // An answer that needs no API call at all (for example: nothing to flag). No run is logged or counted.
  shortcut?: (loaded: LoadedFacts) => S | null;
  // Cheap refusals before anything is spent (a draft of this kind already exists, and so on).
  precheck?: (loaded: LoadedFacts, studentId: number) => Promise<RunFailure | null>;
  // Saves the checked result as a draft, in the same transaction that closes the log.
  save: (tx: Tx, ctx: { teacherId: number; studentId: number; logId: number; loaded: LoadedFacts; value: V; ip: string | null }) => Promise<{ outputSummary: string; saved: S; planId?: number; messageId?: number }>;
};

type Options = { now?: Date; client?: AgentClient; config?: AgentConfig | null; ip?: string | null; totalTimeoutMs?: number };

const ADVISORY_LOCK_KEY = 8802; // all "reserve a run" steps queue behind this number

export function createAgentClient(config: AgentConfig): AgentClient {
  return new Anthropic({ apiKey: config.apiKey, maxRetries: 1, timeout: LIMITS.requestTimeoutMs });
}

// A short, safe description of an API error for the log: its kind and status, never its body.
function describeError(error: unknown): { reason: AgentFailure; text: string } {
  if (error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError) return { reason: "timeout", text: `timeout (${error.name})` };
  if (error instanceof Anthropic.APIError) return { reason: "api_error", text: `${error.name} status ${error.status ?? "none"}` };
  if (error instanceof Error) return { reason: "api_error", text: `unexpected ${error.name}` };
  return { reason: "api_error", text: "unexpected error" };
}

type Reservation = { ok: true; logId: number } | { ok: false; reason: "limit_reached" | "busy" };

// Writes the RUNNING log row, unless the daily limit is used up or this student already
// has a run in progress. The lock makes two runs that start together count one by one.
async function reserveRun(action: AgentAction, teacherId: number, studentId: number, config: AgentConfig, weekStart: Date, now: Date): Promise<Reservation> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEY})`;
      // A run still "running" long after it started never finished (the server stopped): close it.
      await tx.agentLog.updateMany({
        where: { status: "RUNNING", createdAt: { lt: new Date(now.getTime() - LIMITS.staleRunMinutes * 60_000) } },
        data: { status: "FAILED", errorMessage: "Abandoned: no result after several minutes.", outputSummary: "no result saved" },
      });
      const used = await tx.agentLog.count({ where: { createdAt: { gte: new Date(now.getTime() - LIMITS.runWindowHours * 3_600_000) } } });
      if (used >= config.maxRunsPerDay) return { ok: false as const, reason: "limit_reached" as const };
      const log = await tx.agentLog.create({
        data: { triggeredById: teacherId, studentId, action, inputSummary: `student ${studentId}; week ${isoDay(weekStart)}`, outputSummary: "", model: config.model, status: "RUNNING" },
        select: { id: true },
      });
      return { ok: true as const, logId: log.id };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { ok: false, reason: "busy" };
    throw error;
  }
}

function summary(loaded: LoadedFacts, turns: number, toolCalls: Record<string, number>): string {
  const tools = Object.entries(toolCalls)
    .map(([name, count]) => `${name} x${count}`)
    .join(", ");
  return `student ${loaded.facts.studentId}; week ${isoDay(loaded.week.weekStart)}; ${loaded.week.days.length} days; ${loaded.facts.progress.pagesMemorized} pages memorized; ${turns} calls; tools: ${tools || "none"}`;
}

class BadOutput extends Error {}

export async function runAgent<V, S extends object>(spec: RunSpec<V, S>, teacher: Who, studentIdInput: unknown, options: Options = {}): Promise<RunSuccess<S> | RunFailure> {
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
  const refused = await spec.precheck?.(loaded, studentId);
  if (refused) return refused;
  const quick = spec.shortcut?.(loaded);
  if (quick) return { ok: true, logId: null, saved: quick };

  const reservation = await reserveRun(spec.action, teacher.id, studentId, config, loaded.week.weekStart, now);
  if (!reservation.ok) return fail(reservation.reason);
  const { logId } = reservation;

  const started = Date.now();
  const usage = { input: 0, output: 0 };
  const toolCalls: Record<string, number> = {};
  let turns = 0;

  const finishFailed = async (reason: AgentFailure, detail: string): Promise<RunFailure> => {
    await prisma.agentLog.update({
      where: { id: logId },
      data: { status: "FAILED", inputSummary: summary(loaded, turns, toolCalls), outputSummary: "no result saved", errorMessage: detail, inputTokens: usage.input, outputTokens: usage.output, durationMs: Date.now() - started },
    });
    return fail(reason);
  };

  let value: V;
  try {
    value = await converse(spec, config, options.client ?? createAgentClient(config), loaded, (name) => (toolCalls[name] = (toolCalls[name] ?? 0) + 1), usage, () => (turns += 1), options.totalTimeoutMs ?? LIMITS.totalTimeoutMs);
  } catch (error) {
    if (error instanceof BadOutput) return finishFailed("bad_output", error.message);
    const { reason, text } = describeError(error);
    return finishFailed(reason, text);
  }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const result = await spec.save(tx, { teacherId: teacher.id, studentId, logId, loaded, value, ip: options.ip ?? null });
      await tx.agentLog.update({
        where: { id: logId },
        data: {
          status: "SUCCESS",
          planId: result.planId ?? null,
          messageId: result.messageId ?? null,
          inputSummary: summary(loaded, turns, toolCalls),
          outputSummary: result.outputSummary,
          inputTokens: usage.input,
          outputTokens: usage.output,
          durationMs: Date.now() - started,
        },
      });
      return result.saved;
    });
    return { ok: true, logId, saved };
  } catch (error) {
    // Another run saved the same draft a moment earlier (the database allows one).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return finishFailed(spec.onDuplicate, "The same draft already existed when saving.");
    return finishFailed("api_error", `could not save the result (${error instanceof Error ? error.name : "error"})`);
  }
}

// The conversation with the API. Returns the checked result, or throws.
async function converse<V, S extends object>(
  spec: RunSpec<V, S>,
  config: AgentConfig,
  client: AgentClient,
  loaded: LoadedFacts,
  countTool: (name: string) => void,
  usage: { input: number; output: number },
  countTurn: () => void,
  totalTimeoutMs: number,
): Promise<V> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: spec.userMessage(loaded) }];
  const advertised = new Set(spec.tools.map((tool) => tool.name));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), totalTimeoutMs);
  let attempts = 0;
  let lastErrors: string[] = [];

  try {
    for (let turn = 1; turn <= LIMITS.maxTurns; turn++) {
      countTurn();
      const response = await client.messages.create(
        { model: config.model, max_tokens: LIMITS.maxTokensPerCall, system: spec.system, tools: spec.tools, messages },
        { timeout: LIMITS.requestTimeoutMs, signal: controller.signal },
      );
      usage.input += response.usage?.input_tokens ?? 0;
      usage.output += response.usage?.output_tokens ?? 0;
      messages.push({ role: "assistant", content: response.content });

      const stop: string | null = response.stop_reason;
      if (stop === "max_tokens" || stop === "refusal") throw new BadOutput(`The reply was cut off or refused (${stop}).`);
      const calls = response.content.filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use");
      if (calls.length === 0) throw new BadOutput("The AI finished without handing in a result.");

      const results: Anthropic.ToolResultBlockParam[] = [];
      let accepted: { value: V } | null = null;
      for (const call of calls) {
        countTool(call.name);
        if (call.name === spec.submitTool) {
          attempts += 1;
          const checked = spec.check(call.input, loaded);
          if (checked.ok) {
            accepted = { value: checked.value };
            results.push({ type: "tool_result", tool_use_id: call.id, content: "Received. A teacher will review it." });
          } else {
            lastErrors = checked.errors;
            results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: `It was not accepted:\n- ${checked.errors.join("\n- ")}` });
          }
        } else if (!advertised.has(call.name)) {
          // A tool this kind of run was never given: refused, whatever it is called.
          results.push({ type: "tool_result", tool_use_id: call.id, is_error: true, content: `There is no tool called ${call.name}.` });
        } else {
          const result = spec.readTool(call.name, call.input, loaded);
          results.push(result.ok ? { type: "tool_result", tool_use_id: call.id, content: result.content } : { type: "tool_result", tool_use_id: call.id, is_error: true, content: result.error });
        }
      }
      if (accepted) return accepted.value;
      if (attempts >= LIMITS.maxSubmitAttempts) throw new BadOutput(`It failed the checks ${attempts} times: ${lastErrors.join(" | ")}`.slice(0, 500));
      messages.push({ role: "user", content: results });
    }
    throw new BadOutput(`Nothing was handed in after ${LIMITS.maxTurns} calls.`);
  } finally {
    clearTimeout(timer);
  }
}
