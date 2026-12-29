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

export type ClassAttendance = { id: number; name: string; students: number; marked: number; present: number; late: number; absent: number; excused: number };

export async function getAdminDashboard(user: Who, now: Date = new Date()) {
  if (user.role !== "ADMIN") throw new Error("Only an administrator can read this.");

  const [settings, today] = await Promise.all([prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { timezone: true, schoolDays: true } }), schoolToday(now)]);

  const [students, teachers, parents, classes, pendingApprovals, attendanceRows, classRows, openFlags, flagRows, activity] = await Promise.all([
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
    flags: { open: openFlags, items: flagRows },
    // A null actor is a public sign-up (nobody was signed in).
    activity: activity.map((a) => ({ id: a.id, createdAt: a.createdAt, summary: a.summary, actorName: a.actor?.fullName ?? null })),
  };
}
