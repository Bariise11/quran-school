import type { LessonType, PlanReason } from "@/generated/prisma/enums";
import { isoDay } from "./dates";

// The rules a plan item must follow, whoever wrote it: the AI or a teacher
// editing it. Pure functions: the real ayah data is passed in.

export const PLAN_REASONS = ["NEXT_NEW", "REPEAT_WEAK", "REVISE_OVERDUE", "REVISE_RECENT", "FIX_MISTAKES"] as const satisfies readonly PlanReason[];

// Shown to the teacher next to each item. Written by us, not by the AI.
export const PLAN_REASON_TEXT: Record<PlanReason, string> = {
  NEXT_NEW: "Continues from where the last new lesson ended",
  REPEAT_WEAK: "Repeats a lesson that was weak or incomplete",
  REVISE_OVERDUE: "Revises pages that have not been revised for a while",
  REVISE_RECENT: "Revises what was memorized recently",
  FIX_MISTAKES: "Revises pages where the student made many mistakes",
};

// Sanity limits for one week. They stop a plan that no student could follow.
export const PLAN_LIMITS = { maxItemsPerDay: 3, maxPagesPerItem: 10, maxNewPagesPerWeek: 20 } as const;

export type AyahInfo = { page: number; juz: number };
// surah number -> ayah count, and (surah * 1000 + ayah) -> its page and juz.
export type QuranTable = { ayahCounts: Map<number, number>; ayahs: Map<number, AyahInfo> };

export const ayahId = (surah: number, ayah: number) => surah * 1000 + ayah;

// ---------- the school week ----------

export const isoWeekday = (date: Date) => date.getUTCDay() || 7; // 1 = Monday ... 7 = Sunday
const DAY_MS = 24 * 60 * 60 * 1000;

// The first day of the school week that `date` falls in (the school's week-start day, on or before it).
export function weekStartOf(date: Date, weekStartDay: number): Date {
  let start = date;
  while (isoWeekday(start) !== weekStartDay) start = new Date(start.getTime() - DAY_MS);
  return start;
}

// The school days of the week that starts on `weekStart`, in order (slot 1, 2, ...).
export function weekDays(weekStart: Date, schoolDays: number[]) {
  const days = Array.from({ length: 7 }, (_, i) => new Date(weekStart.getTime() + i * DAY_MS)).filter((day) => schoolDays.includes(isoWeekday(day)));
  return days.map((date, index) => ({ slot: index + 1, date, weekday: isoWeekday(date) }));
}

// The week to plan: the first day that is the school's week-start day, today or later
// (so on a Saturday the plan is for this week). Slots are its school days, in order.
export function planWeek(today: Date, weekStartDay: number, schoolDays: number[]) {
  let weekStart = today;
  while (isoWeekday(weekStart) !== weekStartDay) weekStart = new Date(weekStart.getTime() + DAY_MS);
  return { weekStart, days: weekDays(weekStart, schoolDays) };
}

// ---------- one item ----------

export type PlanItemInput = { planDate: Date; lessonType: LessonType; surahNumber: number; startAyah: number; endAyah: number; reason: PlanReason };

// Does the range exist in the verified table, and how many pages does it cover?
// Returns the problem as a sentence, or the page span.
export function checkRange(table: QuranTable, surah: number, start: number, end: number): { problem: string } | { firstPage: number; lastPage: number } {
  const count = table.ayahCounts.get(surah);
  if (!count) return { problem: `Surah ${surah} does not exist.` };
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return { problem: `Ayah ${start} to ${end} of surah ${surah} is not a valid range.` };
  if (end > count) return { problem: `Surah ${surah} has only ${count} ayahs (the range ends at ${end}).` };
  const first = table.ayahs.get(ayahId(surah, start));
  const last = table.ayahs.get(ayahId(surah, end));
  if (!first || !last) return { problem: `Surah ${surah} ayah ${start} to ${end} is not in the reference table.` };
  const span = last.page - first.page + 1;
  if (span > PLAN_LIMITS.maxPagesPerItem) return { problem: `Surah ${surah} ayah ${start} to ${end} covers ${span} pages; at most ${PLAN_LIMITS.maxPagesPerItem} per item.` };
  return { firstPage: first.page, lastPage: last.page };
}

export function checkDay(days: { date: Date }[], date: Date): string | null {
  return days.some((day) => day.date.getTime() === date.getTime()) ? null : `${isoDay(date)} is not a school day of the planned week.`;
}

// The rules for any item, whoever wrote it: the day is one of the week's school days and the range is real.
export function checkItem(table: QuranTable, days: { date: Date }[], item: PlanItemInput): string | null {
  const dayProblem = checkDay(days, item.planDate);
  if (dayProblem) return dayProblem;
  const range = checkRange(table, item.surahNumber, item.startAyah, item.endAyah);
  return "problem" in range ? range.problem : null;
}

// Extra rules for what the AI hands in, based on the student's real history.
// A teacher editing an item is not held to these: the teacher knows the student.
//   - revision only of ayahs the student has already memorized
//   - a new lesson must contain something not yet memorized
//   - no more than a few items a day, and a sane amount of new pages per week
export function checkAgainstHistory(table: QuranTable, memorized: Set<number>, items: PlanItemInput[]): string[] {
  const problems: string[] = [];
  const perDay = new Map<number, number>();
  let newPages = 0;
  items.forEach((item, index) => {
    const label = `Item ${index + 1}`;
    const day = item.planDate.getTime();
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const ids = Array.from({ length: item.endAyah - item.startAyah + 1 }, (_, i) => ayahId(item.surahNumber, item.startAyah + i));
    if (item.lessonType === "REVISION" && ids.some((id) => !memorized.has(id))) problems.push(`${label}: a revision item must only contain ayahs the student has already memorized.`);
    if (item.lessonType === "NEW") {
      if (ids.every((id) => memorized.has(id))) problems.push(`${label}: a new lesson must contain ayahs the student has not memorized yet.`);
      const range = checkRange(table, item.surahNumber, item.startAyah, item.endAyah);
      if (!("problem" in range)) newPages += range.lastPage - range.firstPage + 1;
    }
  });
  for (const count of perDay.values()) if (count > PLAN_LIMITS.maxItemsPerDay) problems.push(`At most ${PLAN_LIMITS.maxItemsPerDay} items per day.`);
  if (newPages > PLAN_LIMITS.maxNewPagesPerWeek) problems.push(`The new lessons cover ${newPages} pages; at most ${PLAN_LIMITS.maxNewPagesPerWeek} per week.`);
  return [...new Set(problems)];
}
