import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { Who } from "@/lib/school/access";
import { isoDay } from "@/lib/school/dates";
import { fail, runAgent, type AgentClient, type RunFailure, type RunSpec } from "./core";
import type { AgentConfig } from "./config";
import { PLAN_TOOLS, SUBMIT_PLAN, checkSubmittedPlan, runReadTool } from "./tools";
import type { PlanItemInput } from "@/lib/school/plan-rules";

export { createAgentClient, type AgentClient } from "./core";

// The agent that drafts a student's weekly plan. It saves a PENDING plan; approving it is a
// teacher's own action (src/lib/school/plans.ts), which this folder can not reach
// (tests/agent-safety.test.ts checks that).

export type PlanRunResult = { ok: true; planId: number; logId: number | null } | RunFailure;

const SYSTEM_PROMPT = `You plan one student's Quran memorization and revision for the coming school week. You never see names: the student is only a number.

Use the read-only tools to look at the student's progress, recent lessons, mistakes, attendance, ratings and the week. Use get_page_ranges to choose exact ayah ranges. Then call submit_plan exactly once.

Rules for the plan:
- Each item is one lesson on one school day (a slot). Respect the limits from get_week.
- NEW items continue from the student's next new lesson, or repeat a new lesson that was weak or incomplete. Match the student's recent pace: do not plan much more new material than they passed in the last 4 weeks.
- REVISION items only contain ayahs the student has already memorized. Put pages that are overdue for revision first, then pages with many mistakes, then recently memorized pages.
- When attendance is low, or the ratings are low or falling, plan less.
- Give every item the reason that fits it. You can not write notes or any other text in the plan.
- Never write or quote Quran text. Use only numbers.
- The plan is a draft. A teacher reviews, changes and approves it before it has any effect.
If submit_plan returns problems, fix exactly those and submit again.`;

const planSpec: RunSpec<PlanItemInput[], { planId: number }> = {
  action: "GENERATE_PLAN",
  system: SYSTEM_PROMPT,
  userMessage: (loaded) => `Plan the coming school week for student ${loaded.facts.studentId}.`,
  tools: PLAN_TOOLS,
  submitTool: SUBMIT_PLAN,
  onDuplicate: "plan_exists",
  readTool: runReadTool,
  check: checkSubmittedPlan,
  precheck: async (loaded, studentId) => {
    if (loaded.week.days.length === 0) return fail("not_found");
    const existing = await prisma.plan.findFirst({ where: { studentId, weekStart: loaded.week.weekStart, status: { not: "REJECTED" } }, select: { id: true } });
    return existing ? fail("plan_exists", existing.id) : null;
  },
  save: async (tx, { teacherId, studentId, logId, loaded, value: items, ip }) => {
    const plan = await tx.plan.create({ data: { studentId, weekStart: loaded.week.weekStart, status: "PENDING" }, select: { id: true } });
    await tx.planItem.createMany({ data: items.map((item) => ({ planId: plan.id, planDate: item.planDate, lessonType: item.lessonType, surahNumber: item.surahNumber, startAyah: item.startAyah, endAyah: item.endAyah, reason: item.reason })) });
    await writeAudit(tx, { actorId: teacherId, action: "PLAN_DRAFTED", entityType: "plan", entityId: plan.id, summary: "An AI plan was drafted for review", details: { studentId, logId, items: items.length, week: isoDay(loaded.week.weekStart) }, ip });
    const count = (type: string) => items.filter((i) => i.lessonType === type).length;
    return { outputSummary: `plan ${plan.id}: ${items.length} items (${count("NEW")} new, ${count("REVISION")} revision), pending`, saved: { planId: plan.id }, planId: plan.id };
  },
};

export async function draftWeeklyPlan(
  teacher: Who,
  studentId: unknown,
  options: { now?: Date; client?: AgentClient; config?: AgentConfig | null; ip?: string | null; totalTimeoutMs?: number } = {},
): Promise<PlanRunResult> {
  const result = await runAgent(planSpec, teacher, studentId, options);
  return result.ok ? { ok: true, planId: result.saved.planId, logId: result.logId } : result;
}
