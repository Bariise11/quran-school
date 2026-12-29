import type { FlagKind, MistakeType } from "@/generated/prisma/enums";

// WHEN IS A STUDENT "FALLING BEHIND"? Our code decides this, from the records and the
// school's thresholds (settings: 7 days, 75% over 4 weeks, 14 days by default). The AI
// agent only chooses which of the computed problems to flag, and how serious each is.
// It can not flag something that is not a problem, and the numbers saved with a flag are
// the ones computed here, never the ones the AI wrote.

export const FLAG_KINDS = ["NO_RECENT_LESSON", "LOW_ATTENDANCE", "REVISION_OVERDUE", "REPEATED_MISTAKES", "BEHIND_PLAN", "DROPPING_PERFORMANCE"] as const satisfies readonly FlagKind[];

// Fixed sample sizes: a rate over fewer days than this means nothing.
export const MIN_ATTENDANCE_DAYS = 4;
export const REPEATED_MISTAKE_AYAHS = 3; // this many ayahs with the same mistake in different lessons
export const BEHIND_PLAN_ITEMS = 2; // this many planned lessons not held
export const MISTAKE_WEEKS = 8;
// Performance ratings: the last two weeks against the two weeks before. Each window needs at least this
// many ratings, and the average must have fallen by at least this much.
export const RATING_WINDOW_DAYS = 14;
export const MIN_RATINGS_PER_WINDOW = 2;
export const PERFORMANCE_DROP = 1;

export type Candidate = {
  kind: FlagKind;
  crossed: boolean; // does it pass the threshold, so that it MAY be flagged?
  main: number | null; // the number the AI must quote when it flags this (checked against ours)
  evidence: Record<string, number | null>;
};

export type CandidateInput = {
  daysSinceJoined: number;
  lastLessonDaysAgo: number | null;
  noLessonDays: number;
  attendance: { ratePercent: number | null; recorded: number; weeks: number };
  minAttendancePercent: number;
  overdue: { pages: number; oldestDaysSinceRevised: number | null; afterDays: number };
  mistakes: { repeatedAyahs: number; total: number };
  plan: { itemsDue: number; itemsDone: number } | null; // the latest approved plan; null if there is none
  // Average performance rating (1 to 5, one decimal) of each window, null when there is none.
  ratings: { recent: { average: number | null; count: number }; earlier: { average: number | null; count: number } };
};

export function computeCandidates(input: CandidateInput): Candidate[] {
  const { lastLessonDaysAgo, attendance, overdue, mistakes, plan } = input;
  const behind = plan ? plan.itemsDue - plan.itemsDone : null;
  const { recent, earlier } = input.ratings;
  const enough = recent.count >= MIN_RATINGS_PER_WINDOW && earlier.count >= MIN_RATINGS_PER_WINDOW && recent.average !== null && earlier.average !== null;
  const drop = enough ? Math.round((earlier.average! - recent.average!) * 10) / 10 : null;

  return [
    {
      kind: "NO_RECENT_LESSON",
      // A student who joined only a few days ago has had no time for a lesson.
      crossed: lastLessonDaysAgo !== null && lastLessonDaysAgo >= input.noLessonDays && input.daysSinceJoined >= input.noLessonDays,
      main: lastLessonDaysAgo,
      evidence: { daysSinceLastLesson: lastLessonDaysAgo, thresholdDays: input.noLessonDays },
    },
    {
      kind: "LOW_ATTENDANCE",
      crossed: attendance.ratePercent !== null && attendance.recorded >= MIN_ATTENDANCE_DAYS && attendance.ratePercent < input.minAttendancePercent,
      main: attendance.ratePercent,
      evidence: { ratePercent: attendance.ratePercent, recordedDays: attendance.recorded, weeks: attendance.weeks, thresholdPercent: input.minAttendancePercent },
    },
    {
      kind: "REVISION_OVERDUE",
      crossed: overdue.pages > 0,
      main: overdue.pages,
      evidence: { overduePages: overdue.pages, oldestDaysSinceRevised: overdue.oldestDaysSinceRevised, thresholdDays: overdue.afterDays },
    },
    {
      kind: "REPEATED_MISTAKES",
      crossed: mistakes.repeatedAyahs >= REPEATED_MISTAKE_AYAHS,
      main: mistakes.repeatedAyahs,
      evidence: { repeatedAyahs: mistakes.repeatedAyahs, mistakesInWeeks: mistakes.total, weeks: MISTAKE_WEEKS, thresholdAyahs: REPEATED_MISTAKE_AYAHS },
    },
    {
      kind: "BEHIND_PLAN",
      crossed: behind !== null && behind >= BEHIND_PLAN_ITEMS,
      main: behind,
      evidence: { plannedLessonsDue: plan?.itemsDue ?? null, lessonsHeld: plan?.itemsDone ?? null, behindBy: behind, thresholdLessons: BEHIND_PLAN_ITEMS },
    },
    {
      kind: "DROPPING_PERFORMANCE",
      crossed: drop !== null && drop >= PERFORMANCE_DROP,
      main: drop,
      evidence: { earlierAverage: earlier.average, recentAverage: recent.average, earlierRatings: earlier.count, recentRatings: recent.count, windowDays: RATING_WINDOW_DAYS, thresholdDrop: PERFORMANCE_DROP },
    },
  ];
}

// Ayahs where the student made the same kind of mistake in at least two different lessons.
export function countRepeatedMistakes(lessons: { surahNumber: number; mistakes: { ayahNumber: number; mistakeType: MistakeType }[] }[]): number {
  const lessonsWithMistake = new Map<string, number>();
  for (const lesson of lessons) {
    const seen = new Set(lesson.mistakes.map((m) => `${lesson.surahNumber}:${m.ayahNumber}:${m.mistakeType}`));
    for (const key of seen) lessonsWithMistake.set(key, (lessonsWithMistake.get(key) ?? 0) + 1);
  }
  return [...lessonsWithMistake.values()].filter((count) => count >= 2).length;
}

// Planned lessons that fell due (a past day of an approved plan) and how many of them were held:
// a lesson of the same type in the same surah, overlapping the planned ayahs, in that week.
export function countPlanProgress(
  items: { planDate: Date; lessonType: string; surahNumber: number; startAyah: number; endAyah: number }[],
  lessons: { lessonDate: Date; lessonType: string; surahNumber: number; startAyah: number; endAyah: number }[],
  weekStart: Date,
  today: Date,
): { itemsDue: number; itemsDone: number } {
  const due = items.filter((item) => item.planDate < today);
  const done = due.filter((item) =>
    lessons.some((l) => l.lessonDate >= weekStart && l.lessonDate <= today && l.lessonType === item.lessonType && l.surahNumber === item.surahNumber && l.startAyah <= item.endAyah && l.endAyah >= item.startAyah),
  );
  return { itemsDue: due.length, itemsDone: done.length };
}

// Every number inside a value (used to know which numbers a parent message may quote).
export function numbersIn(value: unknown, into: Set<number> = new Set()): Set<number> {
  if (typeof value === "number" && Number.isFinite(value)) into.add(value);
  else if (Array.isArray(value)) for (const inner of value) numbersIn(inner, into);
  else if (value && typeof value === "object") for (const inner of Object.values(value)) numbersIn(inner, into);
  return into;
}
