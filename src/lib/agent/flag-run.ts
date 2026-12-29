import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { FlagKind, FlagSeverity } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import type { Who } from "@/lib/school/access";
import { runAgent, type AgentClient, type CheckResult, type RunFailure, type RunSpec } from "./core";
import type { AgentConfig } from "./config";
import { FLAG_KINDS } from "./flags";
import { FLAG_CHECK_TOOLS, runReadTool } from "./tools";

// The agent that checks one student for signs of falling behind.
//
// Our code computes the problems and whether each passes the school's thresholds (flags.ts).
// The agent reads them and chooses which crossed problems deserve a flag and how serious each is.
// It can NOT flag a problem that is below its threshold, and the numbers it quotes must match ours;
// what is saved is OUR numbers. A flag is only a note for the teacher: nothing is sent to anyone.

const SUBMIT_FLAGS = "submit_flags";
const SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;

const SYSTEM_PROMPT = `You review one student's records for signs of falling behind. You never see names: the student is only a number.

Call get_flag_candidates first. It lists the problems our code found, each with its numbers and whether it passes the school's threshold (crossed). Look at the other tools for context (recent lessons, mistakes, attendance, ratings).

Then call submit_flags exactly once:
- Include only problems that are crossed. Leave out a crossed problem if the other records clearly explain it.
- For each, give the severity: LOW if it only just passes the threshold, MEDIUM if it is well past it, HIGH if it is far past it or several problems point the same way.
- quoted_number is the "main" number of that problem from get_flag_candidates, copied exactly.
- If nothing needs a flag, submit an empty list.
You can not write notes or any other text. The flags are only for the teacher; nothing is sent to anyone.
If submit_flags returns problems, fix exactly those and submit again.`;

const submitTool: Anthropic.Tool = {
  name: SUBMIT_FLAGS,
  description: "Hand in the flags for this student (an empty list means nothing needs a flag).",
  input_schema: {
    type: "object",
    properties: {
      flags: {
        type: "array",
        maxItems: 5,
        items: {
          type: "object",
          properties: { kind: { type: "string", enum: [...FLAG_KINDS] }, severity: { type: "string", enum: [...SEVERITIES] }, quoted_number: { type: "number" } },
          required: ["kind", "severity", "quoted_number"],
          additionalProperties: false,
        },
      },
    },
    required: ["flags"],
    additionalProperties: false,
  },
};

const submitSchema = z
  .object({ flags: z.array(z.object({ kind: z.enum(FLAG_KINDS), severity: z.enum(SEVERITIES), quoted_number: z.number() }).strict()).max(5) })
  .strict();

type Checked = { kind: FlagKind; severity: FlagSeverity; evidence: Record<string, number | null> };

const spec: RunSpec<Checked[], { raised: number; alreadyOpen: number }> = {
  action: "GENERATE_FLAGS",
  system: SYSTEM_PROMPT,
  userMessage: (loaded) => `Check student ${loaded.facts.studentId} for signs of falling behind.`,
  tools: [...FLAG_CHECK_TOOLS, submitTool],
  submitTool: SUBMIT_FLAGS,
  onDuplicate: "draft_exists",
  readTool: runReadTool,
  // Nothing passes its threshold: there is nothing to ask the AI, so nothing is spent.
  shortcut: (loaded) => (loaded.facts.flagCandidates.some((c) => c.crossed) ? null : { raised: 0, alreadyOpen: 0 }),
  check: (input, loaded): CheckResult<Checked[]> => {
    const parsed = submitSchema.safeParse(input);
    if (!parsed.success) return { ok: false, errors: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".") || "flags"}: ${issue.message}`) };
    const errors: string[] = [];
    const checked: Checked[] = [];
    for (const flag of parsed.data.flags) {
      const candidate = loaded.facts.flagCandidates.find((c) => c.kind === flag.kind);
      if (!candidate?.crossed) errors.push(`${flag.kind} does not pass its threshold, so it can not be flagged.`);
      else if (candidate.main !== flag.quoted_number) errors.push(`${flag.kind}: the number is ${candidate.main}, not ${flag.quoted_number}.`);
      else if (checked.some((c) => c.kind === flag.kind)) errors.push(`${flag.kind} appears twice.`);
      else checked.push({ kind: flag.kind, severity: flag.severity, evidence: candidate.evidence });
    }
    return errors.length > 0 ? { ok: false, errors } : { ok: true, value: checked };
  },
  save: async (tx, { teacherId, studentId, logId, value: flags, ip }) => {
    // Our numbers are saved, not the agent's. A kind that already has an OPEN flag is skipped.
    const created = await tx.studentFlag.createMany({ data: flags.map((f) => ({ studentId, kind: f.kind, severity: f.severity, status: "OPEN" as const, evidence: f.evidence, agentLogId: logId })), skipDuplicates: true });
    const alreadyOpen = flags.length - created.count;
    await writeAudit(tx, { actorId: teacherId, action: "FLAGS_RAISED", entityType: "student", entityId: studentId, summary: "An AI check raised flags for review", details: { logId, raised: created.count, alreadyOpen }, ip });
    return { outputSummary: `${created.count} flags raised, ${alreadyOpen} already open`, saved: { raised: created.count, alreadyOpen } };
  },
};

export type FlagRunResult = { ok: true; raised: number; alreadyOpen: number; asked: boolean } | RunFailure;

export async function checkStudentForFlags(teacher: Who, studentId: unknown, options: { now?: Date; client?: AgentClient; config?: AgentConfig | null; ip?: string | null; totalTimeoutMs?: number } = {}): Promise<FlagRunResult> {
  const result = await runAgent(spec, teacher, studentId, options);
  return result.ok ? { ok: true, ...result.saved, asked: result.logId !== null } : result;
}
