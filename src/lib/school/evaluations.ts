import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { Refused, invalid } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import { studentScope, type Who } from "./access";
import { isoDay, schoolToday } from "./dates";
import { weekStartOf } from "./plan-rules";
import { recordingDate, toAsciiDigits } from "./record-validation";
import { notFound, runAsTeacher, type TeacherResult } from "./teacher-records";
import { parseId } from "./validation";

// Behavior and performance ratings (1 to 5) with an optional note (N2), written by a TEACHER of the student.
//
//   - An entry covers one DAY, or one school WEEK (stored as the week's first day).
//   - Saving again for the same student, period and author CHANGES that entry (one live entry each).
//   - A note is PRIVATE unless the teacher ticks "share with the parents". A shared entry (ratings and
//     note) becomes part of the parent's "teacher comments" (src/lib/school/parent-view.ts).
//   - A wrong entry is VOIDED by its author, never deleted.
//   - The AI agent reads the rating NUMBERS only; it never reads a note (src/lib/agent/facts.ts).

export const NOTE_MAX = 1000;
const noNote = null;

const ratingField = (which: string) =>
  z
    .string()
    .transform((value) => toAsciiDigits(value.trim()))
    .pipe(z.string().min(1, `Choose the ${which} rating.`).regex(/^[1-5]$/, "Choose a rating from 1 to 5."))
    .transform(Number);

export function evaluationSchema(today: Date) {
  return z.object({
    period: z.enum(["DAY", "WEEK"], { error: "Choose Day or Week." }),
    date: recordingDate(today, "Choose the date."),
    behavior: ratingField("behavior"),
    performance: ratingField("performance"),
    // Line breaks are fine; other control characters are not.
    note: z
      .string()
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .max(NOTE_MAX, `The note is too long (${NOTE_MAX} characters at most).`)
          .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value), "The note contains characters that are not allowed."),
      )
      .transform((value) => (value === "" ? noNote : value)),
  });
}

export type SaveEvaluationInput = { studentId: unknown; period: unknown; date: unknown; behavior: unknown; performance: unknown; note: unknown; share: unknown };

export async function saveEvaluation(actor: Who, input: SaveEvaluationInput, ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ evaluationId: number; studentId: number; created: boolean }>> {
  const studentId = parseId(input.studentId);
  if (!studentId) return { ok: false, reason: "not_found", message: "This student does not exist, or is not one of yours." };

  const today = await schoolToday(now);
  const parsed = evaluationSchema(today).safeParse({ period: text(input.period), date: text(input.date), behavior: text(input.behavior), performance: text(input.performance), note: text(input.note) });
  if (!parsed.success) return invalid(parsed.error);
  const entry = parsed.data;
  // A tick box sends "on" when ticked and nothing when not: private is the default.
  const share = input.share === "on" || input.share === true;
  const settings = await prisma.schoolSettings.findUniqueOrThrow({ where: { id: 1 }, select: { weekStartDay: true } });

  try {
    return await runAsTeacher(actor.id, async (tx, teacher) => {
      const student = await tx.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(teacher)] }, select: { id: true, joinedOn: true } });
      if (!student) throw notFound("student");
      if (entry.date < student.joinedOn) throw new Refused("invalid_target", "", { date: ["The date can not be before the student joined the school."] });

      const periodStart = entry.period === "WEEK" ? weekStartOf(entry.date, settings.weekStartDay) : entry.date;
      const values = { behaviorRating: entry.behavior, performanceRating: entry.performance, note: entry.note, shareWithParent: share };
      const existing = await tx.studentEvaluation.findFirst({ where: { studentId, period: entry.period, periodStart, authorId: teacher.id, voidedAt: null }, select: { id: true } });
      const saved = existing
        ? await tx.studentEvaluation.update({ where: { id: existing.id }, data: { ...values, updatedAt: now }, select: { id: true } })
        : await tx.studentEvaluation.create({ data: { studentId, authorId: teacher.id, period: entry.period, periodStart, ...values }, select: { id: true } });

      // The note is never copied into the audit trail: only ids, the period and the choice about sharing.
      await writeAudit(tx, {
        actorId: teacher.id,
        action: existing ? "EVALUATION_UPDATED" : "EVALUATION_SAVED",
        entityType: "student",
        entityId: studentId,
        summary: existing ? "Updated a rating" : "Saved a rating",
        details: { evaluationId: saved.id, period: entry.period, periodStart: isoDay(periodStart), shared: share, hasNote: entry.note !== null },
        ip,
      });
      return { evaluationId: saved.id, studentId, created: !existing };
    });
  } catch (error) {
    // Two saves of the same entry at the same moment: the database allows one live entry.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, reason: "duplicate", message: "This rating was just saved from another window. Reload the page and look at it." };
    }
    throw error;
  }
}

// Only the teacher who wrote an entry can void it.
export async function voidEvaluation(actor: Who, evaluationIdInput: unknown, ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ studentId: number }>> {
  const evaluationId = parseId(evaluationIdInput);
  if (!evaluationId) return { ok: false, reason: "not_found", message: "This rating does not exist, or is not one of yours." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const entry = await tx.studentEvaluation.findFirst({ where: { id: evaluationId, student: studentScope(teacher) }, select: { id: true, studentId: true, authorId: true } });
    if (!entry) throw notFound("rating");
    if (entry.authorId !== teacher.id) throw new Refused("not_allowed", "Only the teacher who wrote a rating can void it.");
    const done = await tx.studentEvaluation.updateMany({ where: { id: evaluationId, voidedAt: null }, data: { voidedAt: now, voidedById: teacher.id } });
    if (done.count === 0) throw new Refused("invalid_transition", "This rating was already voided.");
    await writeAudit(tx, { actorId: teacher.id, action: "EVALUATION_VOIDED", entityType: "student", entityId: entry.studentId, summary: "Voided a rating", details: { evaluationId }, ip });
    return { studentId: entry.studentId };
  });
}

const RECENT_ENTRIES = 15;

// The student's live entries, for their teachers (notes included: a teacher sees every note of a student they teach).
export async function listEvaluationsFor(user: Who, studentId: number) {
  if (user.role !== "TEACHER") return [];
  const rows = await prisma.studentEvaluation.findMany({
    where: { studentId, voidedAt: null, student: studentScope(user) },
    select: { id: true, period: true, periodStart: true, behaviorRating: true, performanceRating: true, note: true, shareWithParent: true, authorId: true, author: { select: { fullName: true } } },
    orderBy: [{ periodStart: "desc" }, { id: "desc" }],
    take: RECENT_ENTRIES,
  });
  return rows.map(({ authorId, author, ...row }) => ({ ...row, authorName: author.fullName, mine: authorId === user.id }));
}
