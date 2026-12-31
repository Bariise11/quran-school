import { prisma } from "@/lib/prisma";
import type { Who } from "./access";
import { schoolToday } from "./dates";
import { isoWeekday } from "./plan-rules";

// Everything on the administrator's dashboard, read from the real records. Nothing here is made up:
// an empty school gives zeros and empty lists, and the page explains them.
// Administrators only (like the other reads in admin-school.ts).

const FLAGS_SHOWN = 5;
const ACTIVITY_SHOWN = 10;
const CLASSES_SHOWN = 8;
const TREND_WEEKS = 4;
const DAY_MS = 86_400_000;

export type ClassAttendance = { id: number; name: string; students: number; marked: number; present: number; late: number; absent: number; excused: number };

// The last four blocks of seven days, the newest ending today, oldest first. A day counts as attended when the
// student was present or late. A block with nothing marked has no rate (null), so a chart shows a gap, not 0%.
export type WeekAttendance = { start: Date; end: Date; marked: number; attended: number; rate: number | null };

export function weeklyAttendance(rows: { date: Date; status: string }[], today: Date): WeekAttendance[] {
  return Array.from({ length: TREND_WEEKS }, (_, i) => {
    const end = new Date(today.getTime() - (TREND_WEEKS - 1 - i) * 7 * DAY_MS);
    const start = new Date(end.getTime() - 6 * DAY_MS);
    const inside = rows.filter((r) => r.date >= start && r.date <= end);
    const attended = inside.filter((r) => r.status === "PRESENT" || r.status === "LATE").length;
    return { start, end, marked: inside.length, attended, rate: inside.length === 0 ? null : Math.round((attended / inside.length) * 100) };
  });
}

export async function getAdminDashboard(user: Who, now: Date = new Date()) {
  if (user.role !== "ADMIN") throw new Error("Only an administrator can read this.");

  const [settings, today] = await Promise.all([prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { timezone: true, schoolDays: true } }), schoolToday(now)]);

  const trendStart = new Date(today.getTime() - (TREND_WEEKS * 7 - 1) * DAY_MS);

  const [students, teachers, parents, classes, pendingApprovals, attendanceRows, classRows, openFlags, flagRows, activity, trendRows] = await Promise.all([
    prisma.student.count({ where: { isActive: true } }),
    prisma.user.count({ where: { role: "TEACHER", status: "ACTIVE" } }),
    prisma.user.count({ where: { role: "PARENT", status: "ACTIVE" } }),
    prisma.class.count({ where: { isActive: true } }),
    prisma.user.count({ where: { status: "PENDING" } }),
    prisma.attendance.findMany({ where: { date: today, student: { isActive: true } }, select: { status: true, student: { select: { classId: true } } } }),
    // Students who had joined by today: a student who joins tomorrow is not "unmarked" today.
    prisma.class.findMany({
      where: { isActive: true },
      select: { id: true, name: true, _count: { select: { students: { where: { isActive: true, joinedOn: { lte: today } } } } } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    prisma.studentFlag.count({ where: { status: "OPEN", student: { isActive: true } } }),
    // Enum order is LOW, MEDIUM, HIGH, so "desc" puts the most serious first.
    prisma.studentFlag.findMany({
      where: { status: "OPEN", student: { isActive: true } },
      select: { id: true, kind: true, severity: true, evidence: true, student: { select: { id: true, fullName: true } } },
      orderBy: [{ severity: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: FLAGS_SHOWN,
    }),
    prisma.auditLog.findMany({ select: { id: true, createdAt: true, summary: true, actor: { select: { fullName: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: ACTIVITY_SHOWN }),
    prisma.attendance.findMany({ where: { date: { gte: trendStart, lte: today }, student: { isActive: true } }, select: { date: true, status: true } }),
  ]);

  const count = (rows: typeof attendanceRows, status: "PRESENT" | "LATE" | "ABSENT" | "EXCUSED") => rows.filter((r) => r.status === status).length;
  const perClass: ClassAttendance[] = classRows.map((c) => {
    const rows = attendanceRows.filter((r) => r.student.classId === c.id);
    return { id: c.id, name: c.name, students: c._count.students, marked: rows.length, present: count(rows, "PRESENT"), late: count(rows, "LATE"), absent: count(rows, "ABSENT"), excused: count(rows, "EXCUSED") };
  });
  const eligible = perClass.reduce((sum, c) => sum + c.students, 0);

  return {
    timeZone: settings.timezone,
    today,
    isSchoolDay: settings.schoolDays.includes(isoWeekday(today)),
    counts: { students, teachers, parents, classes, pendingApprovals },
    attendance: {
      students: eligible,
      marked: attendanceRows.length,
      present: count(attendanceRows, "PRESENT"),
      late: count(attendanceRows, "LATE"),
      absent: count(attendanceRows, "ABSENT"),
      excused: count(attendanceRows, "EXCUSED"),
      // Classes that have students, the ones with the most still unmarked first.
      classes: perClass
        .filter((c) => c.students > 0)
        .sort((a, b) => b.students - b.marked - (a.students - a.marked) || a.name.localeCompare(b.name))
        .slice(0, CLASSES_SHOWN),
      classesWithStudents: perClass.filter((c) => c.students > 0).length,
    },
    trend: weeklyAttendance(trendRows, today),
    // Active students in each active class, the biggest first (classes with nobody are left out).
    classSizes: perClass
      .filter((c) => c.students > 0)
      .sort((a, b) => b.students - a.students || a.name.localeCompare(b.name))
      .slice(0, CLASSES_SHOWN)
      .map((c) => ({ id: c.id, name: c.name, students: c.students })),
    flags: { open: openFlags, items: flagRows },
    // A null actor is a public sign-up (nobody was signed in).
    activity: activity.map((a) => ({ id: a.id, createdAt: a.createdAt, summary: a.summary, actorName: a.actor?.fullName ?? null })),
  };
}
