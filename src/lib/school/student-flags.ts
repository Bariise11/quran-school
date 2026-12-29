import type { FlagKind } from "@/generated/prisma/enums";
import { Refused } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { studentScope, type Who } from "./access";
import { notFound, runAsTeacher, type TeacherResult } from "./teacher-records";
import { parseId } from "./validation";

// Flags: "this student may be falling behind". The agent raises them (src/lib/agent/flag-run.ts);
// the teachers of the student read them and acknowledge or dismiss each one. A flag is only a
// note for the teacher: it changes nothing else and nothing is sent to anyone.

const SEVERITY_ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;

// Open flags of the teacher's own students, the most serious first.
export async function listOpenFlagsFor(user: Who, studentId?: number) {
  if (user.role !== "TEACHER") return [];
  const flags = await prisma.studentFlag.findMany({
    where: { status: "OPEN", student: studentScope(user), ...(studentId ? { studentId } : {}) },
    select: { id: true, kind: true, severity: true, evidence: true, createdAt: true, student: { select: { id: true, fullName: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });
  return flags.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export async function decideFlag(actor: Who, flagIdInput: unknown, decision: "ACKNOWLEDGED" | "DISMISSED", ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ studentId: number }>> {
  const flagId = parseId(flagIdInput);
  if (!flagId) return { ok: false, reason: "not_found", message: "This flag does not exist, or is not one of yours." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const flag = await tx.studentFlag.findFirst({ where: { id: flagId, student: studentScope(teacher) }, select: { id: true, studentId: true, kind: true } });
    if (!flag) throw notFound("flag");
    // Only an OPEN flag can be decided (two clicks at once decide it once).
    const done = await tx.studentFlag.updateMany({ where: { id: flagId, status: "OPEN" }, data: { status: decision, decidedById: teacher.id, decidedAt: now } });
    if (done.count === 0) throw new Refused("invalid_transition", "This flag was already acknowledged or dismissed.");
    await writeAudit(tx, { actorId: teacher.id, action: decision === "ACKNOWLEDGED" ? "FLAG_ACKNOWLEDGED" : "FLAG_DISMISSED", entityType: "student", entityId: flag.studentId, summary: decision === "ACKNOWLEDGED" ? "A teacher acknowledged a flag" : "A teacher dismissed a flag", details: { flagId, kind: flag.kind }, ip });
    return { studentId: flag.studentId };
  });
}

// ---------- the words shown to the teacher (ours, built from the saved numbers) ----------

export const FLAG_TITLE: Record<FlagKind, string> = {
  NO_RECENT_LESSON: "No recent lesson",
  LOW_ATTENDANCE: "Low attendance",
  REVISION_OVERDUE: "Revision overdue",
  REPEATED_MISTAKES: "Repeated mistakes",
  BEHIND_PLAN: "Behind the weekly plan",
  DROPPING_PERFORMANCE: "Performance is dropping",
};

export function describeFlag(kind: FlagKind, evidence: unknown): string {
  const e = (evidence ?? {}) as Record<string, number | null>;
  switch (kind) {
    case "NO_RECENT_LESSON":
      return `No lesson for ${e.daysSinceLastLesson} days (the school's limit is ${e.thresholdDays}).`;
    case "LOW_ATTENDANCE":
      return `Attendance ${e.ratePercent}% over ${e.weeks} weeks, from ${e.recordedDays} marked days (the school's minimum is ${e.thresholdPercent}%).`;
    case "REVISION_OVERDUE":
      return `${e.overduePages} memorized ${e.overduePages === 1 ? "page needs" : "pages need"} revision; the oldest was last revised ${e.oldestDaysSinceRevised} days ago (the limit is ${e.thresholdDays}).`;
    case "REPEATED_MISTAKES":
      return `The same mistake on ${e.repeatedAyahs} ayahs in different lessons within ${e.weeks} weeks (${e.mistakesInWeeks} mistakes in all).`;
    case "BEHIND_PLAN":
      return `Only ${e.lessonsHeld} of ${e.plannedLessonsDue} lessons of the approved plan that were due have been held.`;
    case "DROPPING_PERFORMANCE":
      return `The average performance rating fell from ${e.earlierAverage} to ${e.recentAverage} (${e.earlierRatings} ratings in the two weeks before, ${e.recentRatings} in the last ${e.windowDays} days).`;
  }
}
