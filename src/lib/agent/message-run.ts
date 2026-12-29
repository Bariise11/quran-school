import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { MessageKind } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { Who } from "@/lib/school/access";
import { checkAgentMessage } from "@/lib/school/message-rules";
import { fail, runAgent, type AgentClient, type CheckResult, type RunFailure, type RunSpec } from "./core";
import type { AgentConfig } from "./config";
import { numbersIn } from "./flags";
import { MESSAGE_FACT_TOOLS, runReadTool } from "./tools";

// The agent that drafts a message to the parents of one student.
//
// It writes with two placeholders, {student_name} and {parent_name}; our server fills in the real
// names only AFTER a teacher approved the message. What it hands in is checked (message-rules.ts:
// known placeholders only, no contact details, English only, no number that is not in this
// student's records) and saved as a PENDING draft. It can not send anything: no tool for that exists.

const SUBMIT_MESSAGE = "submit_message";

const KIND_TEXT: Record<MessageKind, string> = {
  PROGRESS_UPDATE: "a short progress update: say warmly what the student has achieved lately, using the numbers from the tools",
  ABSENCE: "a gentle note about recent absences: say how many days were missed, ask if everything is well, and do not blame anyone",
  FALLING_BEHIND: "a caring, constructive note that the student is falling behind: say what is behind, using the numbers from the tools, and suggest practising at home. Do not alarm the parents",
};

const SYSTEM_PROMPT = `You draft a short message from a Quran teacher to a student's parents. You never see names. Use the placeholders {student_name} for the child and {parent_name} for the parent; our server replaces them after the teacher approves the message.

Use the tools to read the student's records. Only use numbers that the tools give you. Then call submit_message exactly once.

Rules for the message:
- Plain English, warm, respectful and brief (a few sentences). Start with "Dear {parent_name},".
- It must contain {student_name}. No other placeholder or braces.
- No names, email addresses, phone numbers or web addresses. No fees or money.
- Never write or quote Quran text, and no Arabic script.
- Do not diagnose, promise results or give orders. End with an offer to talk, signed "Best wishes, your child's teacher".
- The message is a draft: the teacher reads, edits and approves it before the parents see anything.
If submit_message returns problems, fix exactly those and submit again.`;

const submitTool: Anthropic.Tool = {
  name: SUBMIT_MESSAGE,
  description: "Hand in the message text (with the placeholders).",
  input_schema: { type: "object", properties: { body: { type: "string" } }, required: ["body"], additionalProperties: false },
};

const submitSchema = z.object({ body: z.string() }).strict();

function messageSpec(kind: MessageKind): RunSpec<string, { messageId: number }> {
  return {
    action: "DRAFT_MESSAGE",
    system: SYSTEM_PROMPT,
    userMessage: (loaded) => `Draft ${KIND_TEXT[kind]} for the parents of student ${loaded.facts.studentId}.`,
    tools: [...MESSAGE_FACT_TOOLS, submitTool],
    submitTool: SUBMIT_MESSAGE,
    onDuplicate: "draft_exists",
    readTool: runReadTool,
    precheck: async (_loaded, studentId) => {
      const [pending, receivers] = await Promise.all([
        prisma.message.findFirst({ where: { studentId, kind, status: "PENDING" }, select: { id: true } }),
        prisma.studentGuardian.count({ where: { studentId, receivesMessages: true, parent: { status: "ACTIVE" } } }),
      ]);
      if (pending) return fail("draft_exists");
      return receivers === 0 ? fail("no_parent") : null;
    },
    check: (input, loaded): CheckResult<string> => {
      const parsed = submitSchema.safeParse(input);
      if (!parsed.success) return { ok: false, errors: ["Give the message as { body: text }, with nothing else."] };
      const problems = checkAgentMessage(parsed.data.body, numbersIn(loaded.facts));
      return problems.length > 0 ? { ok: false, errors: problems } : { ok: true, value: parsed.data.body.trim() };
    },
    save: async (tx, { teacherId, studentId, logId, value: body, ip }) => {
      const message = await tx.message.create({ data: { studentId, kind, body, originalBody: body, status: "PENDING" }, select: { id: true } });
      await writeAudit(tx, { actorId: teacherId, action: "MESSAGE_DRAFTED", entityType: "message", entityId: message.id, summary: "An AI message was drafted for review", details: { studentId, logId, kind }, ip });
      return { outputSummary: `message ${message.id}: ${kind}, ${body.length} characters, pending`, saved: { messageId: message.id }, messageId: message.id };
    },
  };
}

export type MessageRunResult = { ok: true; messageId: number; logId: number | null } | RunFailure;

export async function draftParentMessage(
  teacher: Who,
  studentId: unknown,
  kind: MessageKind,
  options: { now?: Date; client?: AgentClient; config?: AgentConfig | null; ip?: string | null; totalTimeoutMs?: number } = {},
): Promise<MessageRunResult> {
  const result = await runAgent(messageSpec(kind), teacher, studentId, options);
  return result.ok ? { ok: true, messageId: result.saved.messageId, logId: result.logId } : result;
}
