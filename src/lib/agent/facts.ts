import type { LessonStatus, LessonType, MistakeType } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { daysBetween, schoolToday } from "@/lib/school/dates";
import { ayahId, planWeek, type QuranTable } from "@/lib/school/plan-rules";
import { loadQuranTable } from "@/lib/school/quran-table";
import { computeProgress, scanLessons, summarizeAttendance, type Progress } from "@/lib/school/progress";
import { MISTAKE_WEEKS, RATING_WINDOW_DAYS, computeCandidates, countPlanProgress, countRepeatedMistakes, type Candidate } from "./flags";

// THE PRIVACY MAPPER. This is the only code that builds what the AI agent can see
// (docs/plan.md, section 4). Everything it returns is an ID, a number or a fixed
// category. It never contains a name, an email, a phone number, an address, an
// exact date (dates are "days ago"; the age is whole years), a class name, fee
// data, or any free-text note. A note, a reason or a name is simply never read here.
// tests/agent-privacy.test.ts checks this by searching everything sent to the API.

export type Facts = {
  studentId: number;
  ageYears: number | null; // null when the school has no date of birth
  week: { startsInDays: number; slots: { slot: number; weekday: number }[] }; // weekday: 1 = Monday ... 7 = Sunday
  progress: {
    pagesMemorized: number;
    ayahsMemorized: number;
    juzMemorized: number[];
    lastLessonDaysAgo: number | null;
    lastRevisionDaysAgo: number | null;
    overdueRevisionAfterDays: number;
    overduePages: { page: number; daysSinceRevised: number }[];
    nextNewLesson: { surah: number; ayah: number; page: number } | null;
    unfinished: { daysAgo: number; status: LessonStatus; surah: number; startAyah: number; endAyah: number; firstPage: number; lastPage: number }[];
  };
  pace: { newLessonsLast4Weeks: number; newAyahsPassedLast4Weeks: number; newPagesTouchedLast4Weeks: number };
  recentLessons: { daysAgo: number; type: LessonType; status: LessonStatus; surah: number; startAyah: number; endAyah: number; firstPage: number; lastPage: number; mistakes: Partial<Record<MistakeType, number>> }[];
  mistakes: { weeks: number; byType: Partial<Record<MistakeType, number>>; topPages: { page: number; count: number }[] };
  attendance: { weeks: number; present: number; late: number; absent: number; excused: number; recorded: number; ratePercent: number | null };
  // The teachers' ratings as NUMBERS (1 to 5). The notes written with them are never read here.
  ratings: {
    windowDays: number;
    behaviorAverage: number | null; // over the last 28 days, one decimal
    performanceAverage: number | null;
    count: number;
    latest: { daysAgo: number; period: "DAY" | "WEEK"; behavior: number; performance: number }[];
  };
  // The problems our code found (and whether each passes the school's threshold). See flags.ts.
  flagCandidates: Candidate[];
};

const RECENT_LESSONS = 10;
const TOP_PAGES = 10;
const MAX_OVERDUE_SHOWN = 30;

export type LoadedFacts = { facts: Facts; table: QuranTable; memorized: Set<number>; week: ReturnType<typeof planWeek>; progress: Progress };

// Returns null when the student has no lesson at all: the agent plans from history,
// and there is nothing to plan from.
export async function loadFacts(studentId: number, now: Date): Promise<LoadedFacts | null> {
  const today = await schoolToday(now);
  const [student, settings, table, lessons] = await Promise.all([
    prisma.student.findUnique({ where: { id: studentId }, select: { dateOfBirth: true, joinedOn: true } }),
    prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { weekStartDay: true, schoolDays: true, revisionOverdueDays: true, attendanceWindowWeeks: true, noLessonDays: true, minAttendancePercent: true } }),
    loadQuranTable(),
    prisma.lesson.findMany({
      where: { studentId, voidedAt: null },
      select: { lessonDate: true, surahNumber: true, startAyah: true, endAyah: true, lessonType: true, status: true, mistakes: { select: { ayahNumber: true, mistakeType: true } } },
      orderBy: [{ lessonDate: "desc" }, { id: "desc" }],
    }),
  ]);
  if (!student || lessons.length === 0) return null;

  const ayahs = [...table.ayahs].map(([id, info]) => ({ surahNumber: Math.floor(id / 1000), ayahNumber: id % 1000, page: info.page, juz: info.juz }));
  const progress = computeProgress(lessons, ayahs, today, settings.revisionOverdueDays);
  const { memorizedAyahs } = scanLessons(lessons);
  const pageOf = (surah: number, ayah: number) => table.ayahs.get(ayahId(surah, ayah))?.page ?? 0;
  const ago = (date: Date) => daysBetween(today, date);

  // Where the next new lesson starts: right after the end of the latest passed new lesson.
  const lastPassedNew = lessons.find((l) => l.lessonType === "NEW" && l.status === "PASSED");
  let nextNewLesson: Facts["progress"]["nextNewLesson"] = null;
  if (lastPassedNew) {
    const count = table.ayahCounts.get(lastPassedNew.surahNumber) ?? 0;
    const next = lastPassedNew.endAyah < count ? { surah: lastPassedNew.surahNumber, ayah: lastPassedNew.endAyah + 1 } : lastPassedNew.surahNumber < 114 ? { surah: lastPassedNew.surahNumber + 1, ayah: 1 } : null;
    if (next) nextNewLesson = { ...next, page: pageOf(next.surah, next.ayah) };
  }

  // New lessons that were weak or incomplete and are still not memorized.
  const unfinished = lessons
    .filter((l) => l.lessonType === "NEW" && l.status !== "PASSED")
    .filter((l) => Array.from({ length: l.endAyah - l.startAyah + 1 }, (_, i) => ayahId(l.surahNumber, l.startAyah + i)).some((id) => !memorizedAyahs.has(id)))
    .slice(0, 5)
    .map((l) => ({ daysAgo: ago(l.lessonDate), status: l.status, surah: l.surahNumber, startAyah: l.startAyah, endAyah: l.endAyah, firstPage: pageOf(l.surahNumber, l.startAyah), lastPage: pageOf(l.surahNumber, l.endAyah) }));

  const lastFourWeeks = lessons.filter((l) => ago(l.lessonDate) < 28);
  const passedNew = lastFourWeeks.filter((l) => l.lessonType === "NEW" && l.status === "PASSED");
  const pagesTouched = new Set(passedNew.flatMap((l) => [pageOf(l.surahNumber, l.startAyah), pageOf(l.surahNumber, l.endAyah)]));

  // Mistakes of the last weeks, counted by type and by page. Only the ayah number and the type are read.
  const byType: Facts["mistakes"]["byType"] = {};
  const byPage = new Map<number, number>();
  for (const lesson of lessons.filter((l) => ago(l.lessonDate) < MISTAKE_WEEKS * 7)) {
    for (const mistake of lesson.mistakes) {
      byType[mistake.mistakeType] = (byType[mistake.mistakeType] ?? 0) + 1;
      const page = pageOf(lesson.surahNumber, mistake.ayahNumber);
      byPage.set(page, (byPage.get(page) ?? 0) + 1);
    }
  }

  const attendanceRows = await prisma.attendance.findMany({ where: { studentId }, select: { date: true, status: true } });
  const attendance = summarizeAttendance(attendanceRows, today, settings.attendanceWindowWeeks);
  const week = planWeek(today, settings.weekStartDay, settings.schoolDays);

  // Ratings: only the period and the two numbers are selected. The note and the sharing choice are not.
  const evaluations = await prisma.studentEvaluation.findMany({ where: { studentId, voidedAt: null }, select: { period: true, periodStart: true, behaviorRating: true, performanceRating: true }, orderBy: [{ periodStart: "desc" }, { id: "desc" }], take: 60 });
  const rated = evaluations.map((e) => ({ daysAgo: ago(e.periodStart), period: e.period, behavior: e.behaviorRating, performance: e.performanceRating }));
  const average = (values: number[]) => (values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10);
  const inDays = (from: number, to: number) => rated.filter((r) => r.daysAgo >= from && r.daysAgo < to);
  const lastMonth = inDays(0, 28);
  const windowOf = (from: number, to: number) => {
    const rows = inDays(from, to);
    return { average: average(rows.map((r) => r.performance)), count: rows.length };
  };

  // The latest approved plan of the last two weeks: how many of its past lessons were held.
  const approved = await prisma.plan.findFirst({
    where: { studentId, status: "APPROVED", weekStart: { lte: today, gte: new Date(today.getTime() - 14 * 86_400_000) } },
    orderBy: { weekStart: "desc" },
    select: { weekStart: true, items: { select: { planDate: true, lessonType: true, surahNumber: true, startAyah: true, endAyah: true } } },
  });
  const recentMistakeLessons = lessons.filter((l) => ago(l.lessonDate) < MISTAKE_WEEKS * 7);
  const flagCandidates = computeCandidates({
    daysSinceJoined: ago(student.joinedOn),
    lastLessonDaysAgo: progress.lastLessonOn ? ago(progress.lastLessonOn) : null,
    noLessonDays: settings.noLessonDays,
    attendance: { ratePercent: attendance.ratePercent, recorded: attendance.recorded, weeks: settings.attendanceWindowWeeks },
    minAttendancePercent: settings.minAttendancePercent,
    overdue: { pages: progress.overduePages.length, oldestDaysSinceRevised: progress.overdueAges[0] ?? null, afterDays: settings.revisionOverdueDays },
    mistakes: { repeatedAyahs: countRepeatedMistakes(recentMistakeLessons), total: recentMistakeLessons.reduce((sum, l) => sum + l.mistakes.length, 0) },
    plan: approved ? countPlanProgress(approved.items, lessons, approved.weekStart, today) : null,
    ratings: { recent: windowOf(0, RATING_WINDOW_DAYS), earlier: windowOf(RATING_WINDOW_DAYS, 2 * RATING_WINDOW_DAYS) },
  });

  const facts: Facts = {
    studentId,
    ageYears: student.dateOfBirth ? Math.floor(daysBetween(today, student.dateOfBirth) / 365.25) : null,
    week: { startsInDays: daysBetween(week.weekStart, today), slots: week.days.map((d) => ({ slot: d.slot, weekday: d.weekday })) },
    progress: {
      pagesMemorized: progress.pagesMemorized,
      ayahsMemorized: progress.ayahsMemorized,
      juzMemorized: progress.juzMemorized,
      lastLessonDaysAgo: progress.lastLessonOn ? ago(progress.lastLessonOn) : null,
      lastRevisionDaysAgo: progress.lastRevisionOn ? ago(progress.lastRevisionOn) : null,
      overdueRevisionAfterDays: settings.revisionOverdueDays,
      overduePages: progress.overduePages.slice(0, MAX_OVERDUE_SHOWN).map((page, i) => ({ page, daysSinceRevised: progress.overdueAges[i] })),
      nextNewLesson,
      unfinished,
    },
    pace: { newLessonsLast4Weeks: lastFourWeeks.filter((l) => l.lessonType === "NEW").length, newAyahsPassedLast4Weeks: passedNew.reduce((sum, l) => sum + (l.endAyah - l.startAyah + 1), 0), newPagesTouchedLast4Weeks: pagesTouched.size },
    recentLessons: lessons.slice(0, RECENT_LESSONS).map((l) => {
      const counts: Partial<Record<MistakeType, number>> = {};
      for (const m of l.mistakes) counts[m.mistakeType] = (counts[m.mistakeType] ?? 0) + 1;
      return { daysAgo: ago(l.lessonDate), type: l.lessonType, status: l.status, surah: l.surahNumber, startAyah: l.startAyah, endAyah: l.endAyah, firstPage: pageOf(l.surahNumber, l.startAyah), lastPage: pageOf(l.surahNumber, l.endAyah), mistakes: counts };
    }),
    mistakes: { weeks: MISTAKE_WEEKS, byType, topPages: [...byPage].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, TOP_PAGES).map(([page, count]) => ({ page, count })) },
    ratings: { windowDays: 28, behaviorAverage: average(lastMonth.map((r) => r.behavior)), performanceAverage: average(lastMonth.map((r) => r.performance)), count: lastMonth.length, latest: rated.slice(0, 6) },
    flagCandidates,
    attendance: { weeks: settings.attendanceWindowWeeks, present: attendance.present, late: attendance.late, absent: attendance.absent, excused: attendance.excused, recorded: attendance.recorded, ratePercent: attendance.ratePercent },
  };
  return { facts, table, memorized: memorizedAyahs, week, progress };
}
