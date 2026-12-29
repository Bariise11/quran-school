import { prisma } from "@/lib/prisma";
import { classScope, studentScope, type Who } from "./access";
import { schoolToday } from "./dates";
import { computeProgress, summarizeAttendance } from "./progress";

// Reading a student's lessons, mistakes and attendance. Like access.ts, every
// function takes the signed-in person and answers "nothing" for a record outside
// their scope. Teachers and administrators may read these records; a parent
// gets nothing from them (the parent portal is built separately, on Day 8).

const mayReadRecords = (user: Who) => user.role === "ADMIN" || user.role === "TEACHER";

const RECENT_LESSONS = 15;

export async function getStudentRecords(user: Who, studentId: number, now: Date = new Date()) {
  if (!mayReadRecords(user)) return null;
  const student = await prisma.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(user)] }, select: { id: true } });
  if (!student) return null;

  const today = await schoolToday(now);
  const [settings, ayahs, countedLessons, recentLessons, attendance] = await Promise.all([
    prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { revisionOverdueDays: true, attendanceWindowWeeks: true } }),
    prisma.quranAyah.findMany({ select: { surahNumber: true, ayahNumber: true, page: true, juz: true } }),
    prisma.lesson.findMany({
      where: { studentId, voidedAt: null },
      select: { lessonDate: true, surahNumber: true, startAyah: true, endAyah: true, lessonType: true, status: true },
    }),
    prisma.lesson.findMany({
      where: { studentId },
      select: {
        id: true,
        lessonDate: true,
        surahNumber: true,
        startAyah: true,
        endAyah: true,
        lessonType: true,
        status: true,
        voidedAt: true,
        mistakes: { select: { ayahNumber: true, mistakeType: true }, orderBy: [{ mistakeType: "asc" }, { ayahNumber: "asc" }] },
      },
      orderBy: [{ lessonDate: "desc" }, { id: "desc" }],
      take: RECENT_LESSONS,
    }),
    prisma.attendance.findMany({ where: { studentId }, select: { date: true, status: true }, orderBy: { date: "desc" }, take: 200 }),
  ]);

  const surahNames = new Map((await prisma.surah.findMany({ select: { number: true, nameLatin: true } })).map((s) => [s.number, s.nameLatin]));
  return {
    today,
    progress: computeProgress(countedLessons, ayahs, today, settings.revisionOverdueDays),
    attendance: { weeks: settings.attendanceWindowWeeks, ...summarizeAttendance(attendance, today, settings.attendanceWindowWeeks) },
    recentLessons: recentLessons.map((lesson) => ({ ...lesson, surahName: surahNames.get(lesson.surahNumber) ?? `Surah ${lesson.surahNumber}` })),
  };
}

// One class on one day: who was marked how, and who already has a lesson.
export async function getClassDay(user: Who, classId: number, day: Date) {
  const found = await prisma.class.findFirst({
    where: { AND: [{ id: classId }, classScope(user)] },
    select: {
      id: true,
      name: true,
      students: {
        where: { isActive: true },
        select: {
          id: true,
          fullName: true,
          joinedOn: true,
          attendance: { where: { date: day }, select: { status: true } },
          lessons: { where: { lessonDate: day, voidedAt: null }, select: { id: true } },
        },
        orderBy: [{ fullName: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!found) return null;
  return {
    id: found.id,
    name: found.name,
    students: found.students.map((s) => ({ id: s.id, fullName: s.fullName, joinedOn: s.joinedOn, attendance: s.attendance[0]?.status ?? null, lessonsToday: s.lessons.length })),
  };
}

export async function listSurahs() {
  return prisma.surah.findMany({ select: { number: true, nameLatin: true, ayahCount: true }, orderBy: { number: "asc" } });
}

// What the lesson form needs for one student, and where the next NEW lesson
// would start: right after the end of their latest new lesson.
export async function getLessonFormContext(user: Who, studentId: number, now: Date = new Date()) {
  if (user.role !== "TEACHER") return null;
  const student = await prisma.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(user)] }, select: { id: true, fullName: true, classId: true, joinedOn: true } });
  if (!student) return null;

  const [surahs, last, today] = await Promise.all([
    listSurahs(),
    prisma.lesson.findFirst({ where: { studentId, voidedAt: null, lessonType: "NEW" }, orderBy: [{ lessonDate: "desc" }, { id: "desc" }], select: { surahNumber: true, endAyah: true } }),
    schoolToday(now),
  ]);

  let next: { surahNumber: number; startAyah: number } | null = null;
  if (last) {
    const surah = surahs.find((s) => s.number === last.surahNumber);
    if (surah && last.endAyah < surah.ayahCount) next = { surahNumber: surah.number, startAyah: last.endAyah + 1 };
    else if (last.surahNumber < 114) next = { surahNumber: last.surahNumber + 1, startAyah: 1 };
  }
  return { student, surahs, next, today };
}
