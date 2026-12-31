import type { AttendanceStatus, LessonType, PlanReason } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { studentScope, type Who } from "./access";
import { isoDay, schoolToday } from "./dates";
import { summarizeAttendance, computeProgress } from "./progress";
import { loadQuranTable } from "./quran-table";

// WHAT A PARENT SEES OF THEIR OWN CHILD (the parent portal, R5). This file is the ONLY place that
// reads a child's records for a parent. Every function:
//   - answers "nothing" unless the signed-in person is a PARENT and the student is one of their
//     linked children (studentScope: the role first, the links second);
//   - returns only what a parent may know: attendance, pages and juz memorized, the current
//     position, APPROVED plans. It never reads mistakes, lesson results, flags, drafts, rejected
//     or pending plans, dates of birth, or anything about other children.
// (Approved messages are in messages.ts, with the same rules.)

const isParent = (user: Who) => user.role === "PARENT";

export const TOTAL_PAGES = 604; // the Madani mushaf (decision 3 of docs/plan.md)

async function ownChild(user: Who, studentId: number) {
  if (!isParent(user)) return null;
  return prisma.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(user)] }, select: { id: true, joinedOn: true } });
}

// ---------- progress ----------

export type ChildProgress = {
  pagesMemorized: number;
  totalPages: number;
  juzMemorized: number[]; // the juz numbers that are completely memorized
  // For the Quran map: the memorized page numbers, and the first and last page of each juz.
  memorizedPages: number[];
  juzRanges: { juz: number; firstPage: number; lastPage: number }[];
  // The end of the latest new lesson that was passed. null when there is none yet.
  current: { surahNumber: number; surahName: string; ayah: number } | null;
};

// The first and last page of each juz. A juz can start in the middle of a page; that page is counted in the
// earlier juz only, so every one of the 604 pages is in exactly one juz.
export function juzRanges(ayahs: { page: number; juz: number }[]) {
  const juzOfPage = new Map<number, number>();
  for (const { juz, page } of ayahs) juzOfPage.set(page, Math.min(juzOfPage.get(page) ?? juz, juz));
  const ranges = new Map<number, { juz: number; firstPage: number; lastPage: number }>();
  for (const [page, juz] of juzOfPage) {
    const range = ranges.get(juz);
    if (!range) ranges.set(juz, { juz, firstPage: page, lastPage: page });
    else {
      range.firstPage = Math.min(range.firstPage, page);
      range.lastPage = Math.max(range.lastPage, page);
    }
  }
  return [...ranges.values()].sort((x, y) => x.juz - y.juz);
}

export async function getChildProgress(user: Who, studentId: number, now: Date = new Date()): Promise<ChildProgress | null> {
  const child = await ownChild(user, studentId);
  if (!child) return null;

  const today = await schoolToday(now);
  const [ayahs, lessons, latest] = await Promise.all([
    prisma.quranAyah.findMany({ select: { surahNumber: true, ayahNumber: true, page: true, juz: true } }),
    prisma.lesson.findMany({ where: { studentId, voidedAt: null }, select: { lessonDate: true, surahNumber: true, startAyah: true, endAyah: true, lessonType: true, status: true } }),
    prisma.lesson.findFirst({ where: { studentId, voidedAt: null, lessonType: "NEW", status: "PASSED" }, orderBy: [{ lessonDate: "desc" }, { id: "desc" }], select: { surahNumber: true, endAyah: true } }),
  ]);
  // "Overdue revision" is for teachers; a limit this large means it is never worked out here.
  const progress = computeProgress(lessons, ayahs, today, Number.MAX_SAFE_INTEGER);
  const surah = latest ? await prisma.surah.findUnique({ where: { number: latest.surahNumber }, select: { nameLatin: true } }) : null;

  return {
    pagesMemorized: progress.pagesMemorized,
    totalPages: TOTAL_PAGES,
    juzMemorized: progress.juzMemorized,
    memorizedPages: progress.memorizedPages,
    juzRanges: juzRanges(ayahs),
    current: latest ? { surahNumber: latest.surahNumber, surahName: surah?.nameLatin ?? `Surah ${latest.surahNumber}`, ayah: latest.endAyah } : null,
  };
}

// ---------- attendance, by day and by month ----------

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00.000Z`));
const monthOf = (date: Date) => isoDay(date).slice(0, 7);
const addMonths = (month: string, count: number) => {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + count, 1));
  return monthOf(date);
};
const MAX_MONTHS_BACK = 24;

export type AttendanceMonth = {
  month: string; // 2026-12
  label: string; // December 2026
  previous: string | null; // the month before, if there is one to look at
  next: string | null; // the month after, unless this is the current month
  days: { date: Date; status: AttendanceStatus }[]; // only the days that were marked
  summary: { present: number; late: number; absent: number; excused: number; recorded: number; ratePercent: number | null };
};

// `requested` comes from the address (?month=2026-11). Anything that is not a real month, a future
// month, or a month before the child joined or more than two years back, means the current month.
export async function getAttendanceMonth(user: Who, studentId: number, requested: unknown, now: Date = new Date()): Promise<AttendanceMonth | null> {
  const child = await ownChild(user, studentId);
  if (!child) return null;

  const today = await schoolToday(now);
  const current = monthOf(today);
  const earliest = [monthOf(child.joinedOn), addMonths(current, -MAX_MONTHS_BACK)].sort().at(-1) as string;
  const valid = typeof requested === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) && requested <= current && requested >= earliest;
  const month = valid ? requested : current;

  const first = new Date(`${month}-01T00:00:00.000Z`);
  const rows = await prisma.attendance.findMany({
    where: { studentId, date: { gte: first, lt: new Date(`${addMonths(month, 1)}-01T00:00:00.000Z`) } },
    select: { date: true, status: true },
    orderBy: { date: "asc" },
  });
  // The month's rate: present or late out of the days that count (excused days are left out).
  const summary = summarizeAttendance(rows, new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)), 6);
  return {
    month,
    label: monthLabel(month),
    previous: month > earliest ? addMonths(month, -1) : null,
    next: month < current ? addMonths(month, 1) : null,
    days: rows,
    summary: { ...summary },
  };
}

export type MonthSummary = { month: string; label: string; present: number; late: number; absent: number; excused: number; recorded: number; ratePercent: number | null };

// The last six months side by side (the current month first).
export async function getAttendanceMonths(user: Who, studentId: number, now: Date = new Date()): Promise<MonthSummary[] | null> {
  const child = await ownChild(user, studentId);
  if (!child) return null;

  const today = await schoolToday(now);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(monthOf(today), -i)).filter((month) => month >= monthOf(child.joinedOn));
  if (months.length === 0) return [];
  const rows = await prisma.attendance.findMany({ where: { studentId, date: { gte: new Date(`${months.at(-1)}-01T00:00:00.000Z`) } }, select: { date: true, status: true } });

  return months.map((month) => {
    const inMonth = rows.filter((r) => monthOf(r.date) === month);
    // Counted as of the last day of the month, over a window that covers all of it.
    const summary = summarizeAttendance(inMonth, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)), 6);
    return { month, label: monthLabel(month), present: summary.present, late: summary.late, absent: summary.absent, excused: summary.excused, recorded: summary.recorded, ratePercent: summary.ratePercent };
  });
}

// ---------- teacher comments (ratings the teacher chose to share) ----------

export type SharedEvaluation = { id: number; period: "DAY" | "WEEK"; periodStart: Date; behaviorRating: number; performanceRating: number; note: string | null };

// Entries the teacher ticked "share with the parents". A private entry, and a voided one, does not exist for
// a parent. The author's name is not part of it.
export async function listSharedEvaluationsFor(user: Who, studentId: number): Promise<SharedEvaluation[]> {
  const child = await ownChild(user, studentId);
  if (!child) return [];
  return prisma.studentEvaluation.findMany({
    where: { studentId, shareWithParent: true, voidedAt: null },
    select: { id: true, period: true, periodStart: true, behaviorRating: true, performanceRating: true, note: true },
    orderBy: [{ periodStart: "desc" }, { id: "desc" }],
    take: 20,
  });
}

// ---------- approved plans ----------

export type ParentPlan = {
  id: number;
  weekStart: Date;
  approvedOn: Date | null;
  items: { id: number; planDate: Date; lessonType: LessonType; surahName: string; startAyah: number; endAyah: number; firstPage: number | null; lastPage: number | null; juz: number | null; reason: PlanReason }[];
};

const PLAN_WEEKS_SHOWN = 4;

// Approved plans of the last weeks, and any approved plan for the weeks to come. A plan that is pending
// (waiting for the teacher) or rejected does not exist as far as a parent can tell.
export async function listApprovedPlansFor(user: Who, studentId: number, now: Date = new Date()): Promise<ParentPlan[]> {
  const child = await ownChild(user, studentId);
  if (!child) return [];

  const today = await schoolToday(now);
  const [plans, table, surahs] = await Promise.all([
    prisma.plan.findMany({
      where: { studentId, status: "APPROVED", weekStart: { gte: new Date(today.getTime() - PLAN_WEEKS_SHOWN * 7 * 86_400_000) } },
      select: { id: true, weekStart: true, decidedAt: true, items: { select: { id: true, planDate: true, lessonType: true, surahNumber: true, startAyah: true, endAyah: true, reason: true }, orderBy: [{ planDate: "asc" }, { id: "asc" }] } },
      orderBy: [{ weekStart: "desc" }, { id: "desc" }],
    }),
    loadQuranTable(),
    prisma.surah.findMany({ select: { number: true, nameLatin: true } }),
  ]);
  const names = new Map(surahs.map((s) => [s.number, s.nameLatin]));
  return plans.map((plan) => ({
    id: plan.id,
    weekStart: plan.weekStart,
    approvedOn: plan.decidedAt,
    items: plan.items.map((item) => {
      const first = table.ayahs.get(item.surahNumber * 1000 + item.startAyah);
      const last = table.ayahs.get(item.surahNumber * 1000 + item.endAyah);
      return { id: item.id, planDate: item.planDate, lessonType: item.lessonType, surahName: names.get(item.surahNumber) ?? `Surah ${item.surahNumber}`, startAyah: item.startAyah, endAyah: item.endAyah, firstPage: first?.page ?? null, lastPage: last?.page ?? null, juz: first?.juz ?? null, reason: item.reason };
    }),
  }));
}
