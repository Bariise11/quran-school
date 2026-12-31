import type { AttendanceStatus, LessonStatus, LessonType } from "@/generated/prisma/enums";
import { daysBetween } from "./dates";

// How a student's progress is worked out from their lessons. Nothing is stored:
// the numbers are computed from the lesson records every time, so they can
// never disagree with the lessons.
//
// The rules (written once, here):
//   - An ayah is MEMORIZED once a NEW lesson that covers it was PASSED.
//     An incomplete or weak lesson does not count. A voided lesson does not count.
//   - An ayah is REVISED on the date of the latest PASSED lesson (new or
//     revision) that covers it.
//   - A page (or juz) is memorized when EVERY ayah on it is memorized. Which page
//     and juz an ayah is on comes only from the verified reference table.
//   - A memorized page is OVERDUE for revision when its least recently revised
//     ayah was revised `overdueDays` or more days ago.

export type Ayah = { surahNumber: number; ayahNumber: number; page: number; juz: number };
export type ProgressLesson = { lessonDate: Date; surahNumber: number; startAyah: number; endAyah: number; lessonType: LessonType; status: LessonStatus };

export type Progress = {
  ayahsMemorized: number;
  pagesMemorized: number;
  memorizedPages: number[]; // the page numbers that are completely memorized, in order
  juzMemorized: number[]; // the juz numbers that are completely memorized
  overduePages: number[]; // memorized pages that need revising, oldest first
  overdueAges: number[]; // for each of those pages, the days since it was last revised
  lastLessonOn: Date | null; // any lesson, whatever its result
  lastRevisionOn: Date | null; // any revision lesson, whatever its result
};

const key = (surah: number, ayah: number) => surah * 1000 + ayah;

// Reads the lessons once: which ayahs are memorized (as surah * 1000 + ayah), when each
// ayah was last passed, and the dates of the last lesson and the last revision.
export function scanLessons(lessons: ProgressLesson[]) {
  const memorizedAyahs = new Set<number>();
  const revisedOn = new Map<number, number>(); // ayah -> day (ms) of the latest passed lesson
  let lastLessonOn: Date | null = null;
  let lastRevisionOn: Date | null = null;

  for (const lesson of lessons) {
    if (!lastLessonOn || lesson.lessonDate > lastLessonOn) lastLessonOn = lesson.lessonDate;
    if (lesson.lessonType === "REVISION" && (!lastRevisionOn || lesson.lessonDate > lastRevisionOn)) lastRevisionOn = lesson.lessonDate;
    if (lesson.status !== "PASSED") continue;
    for (let ayah = lesson.startAyah; ayah <= lesson.endAyah; ayah++) {
      const id = key(lesson.surahNumber, ayah);
      if (lesson.lessonType === "NEW") memorizedAyahs.add(id);
      revisedOn.set(id, Math.max(revisedOn.get(id) ?? 0, lesson.lessonDate.getTime()));
    }
  }
  return { memorizedAyahs, revisedOn, lastLessonOn, lastRevisionOn };
}

export const ayahKey = key;

export function computeProgress(lessons: ProgressLesson[], ayahs: Ayah[], today: Date, overdueDays: number): Progress {
  const { memorizedAyahs, revisedOn, lastLessonOn, lastRevisionOn } = scanLessons(lessons);

  type Group = { total: number; memorized: number; oldestRevision: number };
  const pages = new Map<number, Group>();
  const juz = new Map<number, Group>();
  const add = (groups: Map<number, Group>, id: number, memorized: boolean, revised: number) => {
    const group = groups.get(id) ?? { total: 0, memorized: 0, oldestRevision: Infinity };
    group.total += 1;
    if (memorized) {
      group.memorized += 1;
      group.oldestRevision = Math.min(group.oldestRevision, revised);
    }
    groups.set(id, group);
  };
  for (const ayah of ayahs) {
    const id = key(ayah.surahNumber, ayah.ayahNumber);
    const memorized = memorizedAyahs.has(id);
    const revised = revisedOn.get(id) ?? 0;
    add(pages, ayah.page, memorized, revised);
    add(juz, ayah.juz, memorized, revised);
  }

  const complete = (groups: Map<number, Group>) => [...groups].filter(([, g]) => g.total > 0 && g.memorized === g.total);
  const memorizedPages = complete(pages);
  const overdue = memorizedPages
    .filter(([, g]) => daysBetween(today, new Date(g.oldestRevision)) >= overdueDays)
    .sort((a, b) => a[1].oldestRevision - b[1].oldestRevision || a[0] - b[0]);

  return {
    ayahsMemorized: memorizedAyahs.size,
    pagesMemorized: memorizedPages.length,
    memorizedPages: memorizedPages.map(([page]) => page).sort((a, b) => a - b),
    juzMemorized: complete(juz)
      .map(([number]) => number)
      .sort((a, b) => a - b),
    overduePages: overdue.map(([page]) => page),
    overdueAges: overdue.map(([, g]) => daysBetween(today, new Date(g.oldestRevision))),
    lastLessonOn,
    lastRevisionOn,
  };
}

export type AttendanceSummary = { present: number; late: number; absent: number; excused: number; recorded: number; ratePercent: number | null };

// Attendance over the last `weeks` weeks, from the days that were really
// recorded (a day nobody marked is not counted as anything). An excused day is
// left out of the rate. The rate is (present + late) out of the other days.
export function summarizeAttendance(records: { date: Date; status: AttendanceStatus }[], today: Date, weeks: number): AttendanceSummary {
  const inWindow = records.filter((r) => {
    const age = daysBetween(today, r.date);
    return age >= 0 && age < weeks * 7;
  });
  const count = (status: AttendanceStatus) => inWindow.filter((r) => r.status === status).length;
  const present = count("PRESENT");
  const late = count("LATE");
  const absent = count("ABSENT");
  const excused = count("EXCUSED");
  const counted = present + late + absent;
  return { present, late, absent, excused, recorded: inWindow.length, ratePercent: counted === 0 ? null : Math.round((100 * (present + late)) / counted) };
}
