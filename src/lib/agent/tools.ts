import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { LessonType, PlanReason } from "@/generated/prisma/enums";
import { PLAN_LIMITS, PLAN_REASONS, checkAgainstHistory, checkItem, type PlanItemInput, type QuranTable } from "@/lib/school/plan-rules";
import type { CheckResult, ReadResult } from "./core";
import type { LoadedFacts } from "./facts";

// What the agent is allowed to do. It has SIX read-only tools and ONE tool to hand
// in a plan. All of them are fixed to ONE student: none takes a student number,
// so the agent can not look at anybody else. Handing in a plan does not save
// anything: our own code checks it and saves it as a PENDING draft that a teacher
// must approve. The agent has no tool to approve, send, edit people or delete.

export const SUBMIT_PLAN = "submit_plan";

const noInput = { type: "object", properties: {}, additionalProperties: false } as const;

const DEFINITIONS: Anthropic.Tool[] = [
  { name: "get_progress", description: "Pages and juz memorized, pages overdue for revision, where the next new lesson would start, and new lessons that were weak or incomplete.", input_schema: noInput },
  { name: "get_recent_lessons", description: "The student's latest lessons (days ago, type, result, surah, ayah range, pages, mistake counts) and how much new material they passed in the last 4 weeks.", input_schema: noInput },
  { name: "get_mistakes", description: "Mistake counts by type and the pages with the most mistakes over the last 8 weeks.", input_schema: noInput },
  { name: "get_attendance", description: "Attendance counts and rate over the last weeks.", input_schema: noInput },
  { name: "get_week", description: "The school days (slots) of the week to plan, and the limits a plan must respect.", input_schema: noInput },
  { name: "get_ratings", description: "The teachers' behavior and performance ratings (1 to 5) as numbers: averages over the last 28 days and the latest entries. There are no notes.", input_schema: noInput },
  {
    name: "get_flag_candidates",
    description: "The problems our code found for this student, each with its numbers and whether it passes the school's threshold (crossed). Only crossed problems may be flagged.",
    input_schema: noInput,
  },
  {
    name: "get_page_ranges",
    description: "For mushaf pages from_page to to_page (at most 12 pages), the surah and ayah range found on each page. Use it to choose exact ayah ranges.",
    input_schema: { type: "object", properties: { from_page: { type: "integer", minimum: 1, maximum: 604 }, to_page: { type: "integer", minimum: 1, maximum: 604 } }, required: ["from_page", "to_page"], additionalProperties: false },
  },
  {
    name: SUBMIT_PLAN,
    description: "Hand in the weekly plan. Each item is one lesson on one school day (slot). The plan is a DRAFT: a teacher reviews it before it has any effect.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 15,
          items: {
            type: "object",
            properties: {
              slot: { type: "integer", minimum: 1, maximum: 7 },
              lesson_type: { type: "string", enum: ["NEW", "REVISION"] },
              surah: { type: "integer", minimum: 1, maximum: 114 },
              start_ayah: { type: "integer", minimum: 1 },
              end_ayah: { type: "integer", minimum: 1 },
              reason: { type: "string", enum: [...PLAN_REASONS] },
            },
            required: ["slot", "lesson_type", "surah", "start_ayah", "end_ayah", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
];

const definition = (name: string) => {
  const found = DEFINITIONS.find((tool) => tool.name === name);
  if (!found) throw new Error(`no tool definition ${name}`);
  return found;
};

// The tools of a weekly-plan run: six to read, one to hand in the plan.
export const PLAN_TOOLS: Anthropic.Tool[] = ["get_progress", "get_recent_lessons", "get_mistakes", "get_attendance", "get_ratings", "get_week", "get_page_ranges", SUBMIT_PLAN].map(definition);
// The read tools of the flag and message runs (they add their own hand-in tool).
export const FLAG_CHECK_TOOLS: Anthropic.Tool[] = ["get_progress", "get_recent_lessons", "get_mistakes", "get_attendance", "get_ratings", "get_flag_candidates"].map(definition);
export const MESSAGE_FACT_TOOLS: Anthropic.Tool[] = ["get_progress", "get_recent_lessons", "get_attendance", "get_ratings", "get_flag_candidates"].map(definition);

// ---------- the read-only tools ----------

const json = (value: unknown) => JSON.stringify(value);

// Contiguous ayah ranges of each page, from the verified table.
function pageRanges(table: QuranTable, from: number, to: number) {
  const ranges: { page: number; surah: number; startAyah: number; endAyah: number }[] = [];
  const ordered = [...table.ayahs].filter(([, info]) => info.page >= from && info.page <= to).sort((a, b) => a[0] - b[0]);
  for (const [id, info] of ordered) {
    const surah = Math.floor(id / 1000);
    const ayah = id % 1000;
    const last = ranges.at(-1);
    if (last && last.page === info.page && last.surah === surah && last.endAyah === ayah - 1) last.endAyah = ayah;
    else ranges.push({ page: info.page, surah, startAyah: ayah, endAyah: ayah });
  }
  return ranges;
}

const pagesInput = z.object({ from_page: z.number().int().min(1).max(604), to_page: z.number().int().min(1).max(604) }).strict();

export function runReadTool(name: string, input: unknown, loaded: LoadedFacts): ReadResult {
  const { facts, table } = loaded;
  switch (name) {
    case "get_progress":
      return { ok: true, content: json({ ageYears: facts.ageYears, ...facts.progress }) };
    case "get_recent_lessons":
      return { ok: true, content: json({ recentLessons: facts.recentLessons, pace: facts.pace }) };
    case "get_mistakes":
      return { ok: true, content: json(facts.mistakes) };
    case "get_attendance":
      return { ok: true, content: json(facts.attendance) };
    case "get_ratings":
      return { ok: true, content: json(facts.ratings) };
    case "get_flag_candidates":
      return { ok: true, content: json(facts.flagCandidates) };
    case "get_week":
      return { ok: true, content: json({ ...facts.week, rules: { ...PLAN_LIMITS, reasons: PLAN_REASONS } }) };
    case "get_page_ranges": {
      const parsed = pagesInput.safeParse(input);
      if (!parsed.success || parsed.data.to_page < parsed.data.from_page || parsed.data.to_page - parsed.data.from_page >= 12) {
        return { ok: false, error: "Give from_page and to_page (1 to 604), from_page first, at most 12 pages." };
      }
      return { ok: true, content: json(pageRanges(table, parsed.data.from_page, parsed.data.to_page)) };
    }
    default:
      return { ok: false, error: `There is no tool called ${name}.` };
  }
}

// ---------- handing in a plan ----------

const submitSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            slot: z.number().int(),
            lesson_type: z.enum(["NEW", "REVISION"]),
            surah: z.number().int(),
            start_ayah: z.number().int(),
            end_ayah: z.number().int(),
            reason: z.enum(PLAN_REASONS),
          })
          // .strict(): any extra field (for example a free-text note) is refused.
          .strict(),
      )
      .min(1, "A plan needs at least one item.")
      .max(15, "A plan has at most 15 items."),
  })
  .strict();

// Everything the agent hands in is checked here before it can be saved: the shape,
// the real ayah data, and the student's history. The messages come from our own
// code, never from the agent's text.
export function checkSubmittedPlan(input: unknown, loaded: LoadedFacts): CheckResult<PlanItemInput[]> {
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".") || "plan"}: ${issue.message}`) };

  const errors: string[] = [];
  const items: PlanItemInput[] = [];
  parsed.data.items.forEach((raw, index) => {
    const day = loaded.week.days.find((d) => d.slot === raw.slot);
    if (!day) {
      errors.push(`Item ${index + 1}: slot ${raw.slot} does not exist (slots are 1 to ${loaded.week.days.length}).`);
      return;
    }
    const item: PlanItemInput = { planDate: day.date, lessonType: raw.lesson_type as LessonType, surahNumber: raw.surah, startAyah: raw.start_ayah, endAyah: raw.end_ayah, reason: raw.reason as PlanReason };
    const problem = checkItem(loaded.table, loaded.week.days, item);
    if (problem) errors.push(`Item ${index + 1}: ${problem}`);
    else items.push(item);
  });
  if (errors.length > 0) return { ok: false, errors: errors.slice(0, 8) };

  const same = (a: PlanItemInput, b: PlanItemInput) => a.planDate.getTime() === b.planDate.getTime() && a.lessonType === b.lessonType && a.surahNumber === b.surahNumber && a.startAyah === b.startAyah && a.endAyah === b.endAyah;
  if (items.some((a, i) => items.findIndex((b) => same(a, b)) !== i)) return { ok: false, errors: ["The same lesson appears twice on one day."] };

  const history = checkAgainstHistory(loaded.table, loaded.memorized, items);
  return history.length > 0 ? { ok: false, errors: history.slice(0, 8) } : { ok: true, value: items };
}
