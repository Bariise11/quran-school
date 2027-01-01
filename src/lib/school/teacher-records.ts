import { z } from "zod";
import type { AttendanceStatus, MistakeType } from "@/generated/prisma/enums";
import { Refused, invalid, refusalResult, type AdminResult, type Tx } from "@/lib/admin-tx";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { text } from "@/lib/users/validation";
import { classScope, studentScope, type Who } from "./access";
import { isoDay, schoolToday } from "./dates";
import { attendanceStatusSchema, lessonSchema, recordingDate } from "./record-validation";
import { parseId } from "./validation";

// What a TEACHER can write: attendance, lessons (with their mistakes) and the
// voiding of a wrong lesson. Every change:
//   - re-checks, inside the transaction, that the actor is an ACTIVE teacher;
//   - re-checks that the class or student is one of THIS teacher's (access.ts);
//   - writes its audit entry in the same transaction.
// Nothing here deletes a record. A wrong lesson is voided: it stays in the
// history but no longer counts towards progress.

export type TeacherResult<T extends object = object> = AdminResult<T>;

export async function runAsTeacher<T extends object>(actorId: number, work: (tx: Tx, teacher: Who) => Promise<T>): Promise<TeacherResult<T>> {
  try {
    const value = await prisma.$transaction(async (tx) => {
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true } });
      if (actor?.role !== "TEACHER" || actor.status !== "ACTIVE") throw new Refused("not_allowed", "Only an active teacher can do this.");
      return work(tx, { id: actorId, role: "TEACHER" });
    });
    return { ok: true, ...value };
  } catch (error) {
    if (error instanceof Refused) return refusalResult(error);
    throw error;
  }
}

export const notFound = (what: string) => new Refused("not_found", `This ${what} does not exist, or it is not one of yours.`);

// ---------- attendance ----------

export type AttendanceInput = { classId: unknown; date: unknown; entries: { studentId: unknown; status: unknown }[] };

// Saves the marks of one class for one day. Saving the same day again changes
// the marks (one record per student per day).
export async function saveAttendance(actor: Who, input: AttendanceInput, ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ classId: number; saved: number }>> {
  const today = await schoolToday(now);
  const parsedDate = z.object({ date: recordingDate(today, "Choose a date.") }).safeParse({ date: text(input.date) });
  if (!parsedDate.success) return invalid(parsedDate.error);
  const date = parsedDate.data.date;

  const classId = parseId(input.classId);
  if (!classId) return { ok: false, reason: "not_found", message: "This class does not exist, or it is not one of yours." };

  const entries = input.entries.map((entry) => ({ studentId: parseId(entry.studentId), status: attendanceStatusSchema.safeParse(entry.status) }));
  if (entries.length === 0 || entries.length > 200) return { ok: false, reason: "invalid_target", message: "There are no marks to save." };
  const marks: { studentId: number; status: AttendanceStatus }[] = [];
  for (const entry of entries) {
    if (!entry.studentId || !entry.status.success) return { ok: false, reason: "invalid_target", message: "One of the marks is not valid." };
    marks.push({ studentId: entry.studentId, status: entry.status.data });
  }
  if (new Set(marks.map((m) => m.studentId)).size !== marks.length) return { ok: false, reason: "invalid_target", message: "A student appears twice." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const found = await tx.class.findFirst({
      where: { AND: [{ id: classId }, classScope(teacher)] },
      select: { id: true, students: { where: { isActive: true }, select: { id: true, joinedOn: true } } },
    });
    if (!found) throw notFound("class");

    const members = new Map(found.students.map((s) => [s.id, s.joinedOn]));
    for (const mark of marks) {
      const joinedOn = members.get(mark.studentId);
      if (!joinedOn) throw new Refused("invalid_target", "A student in the list is not in this class.");
      if (joinedOn > date) throw new Refused("invalid_target", "A student in the list had not joined the school on that date.");
    }

    const existing = await tx.attendance.findMany({ where: { date, studentId: { in: marks.map((m) => m.studentId) } }, select: { studentId: true, status: true } });
    const before = new Map(existing.map((e) => [e.studentId, e.status]));
    for (const mark of marks) {
      await tx.attendance.upsert({
        where: { studentId_date: { studentId: mark.studentId, date } },
        create: { studentId: mark.studentId, date, status: mark.status },
        update: { status: mark.status },
      });
    }
    const changed = marks.filter((m) => before.has(m.studentId) && before.get(m.studentId) !== m.status).length;
    await writeAudit(tx, {
      actorId: teacher.id,
      action: "ATTENDANCE_SAVED",
      entityType: "class",
      entityId: classId,
      summary: "Saved attendance for a class",
      details: { date: isoDay(date), students: marks.length, alreadyRecorded: before.size, changed },
      ip,
    });
    return { classId, saved: marks.length };
  });
}

// ---------- lessons ----------

const MISTAKE_FIELDS = [
  ["forgotten", "FORGOTTEN"],
  ["tajweed", "TAJWEED"],
  ["pronunciation", "PRONUNCIATION"],
  ["skipped", "SKIPPED"],
] as const satisfies readonly (readonly [string, MistakeType])[];

// `input` is what the form sent: text for every field.
export async function recordLesson(actor: Who, input: Record<string, unknown>, ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ lessonId: number; classId: number }>> {
  const studentId = parseId(input.studentId);
  if (!studentId) return { ok: false, reason: "not_found", message: "This student does not exist, or is not one of yours." };

  const today = await schoolToday(now);
  const parsed = lessonSchema(today).safeParse({
    lessonDate: text(input.lessonDate),
    surahNumber: text(input.surahNumber),
    startAyah: text(input.startAyah),
    endAyah: text(input.endAyah),
    lessonType: text(input.lessonType),
    status: text(input.status),
    forgotten: text(input.forgotten),
    tajweed: text(input.tajweed),
    pronunciation: text(input.pronunciation),
    skipped: text(input.skipped),
  });
  if (!parsed.success) return invalid(parsed.error);
  const lesson = parsed.data;

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const student = await tx.student.findFirst({ where: { AND: [{ id: studentId }, studentScope(teacher)] }, select: { id: true, classId: true, joinedOn: true } });
    // A student without a class is never in a teacher's scope; checked again here so the result can rely on it.
    if (!student || student.classId === null) throw notFound("student");
    if (lesson.lessonDate < student.joinedOn) {
      throw new Refused("invalid_target", "", { lessonDate: ["The lesson can not be before the student joined the school."] });
    }

    const surah = await tx.surah.findUnique({ where: { number: lesson.surahNumber }, select: { ayahCount: true } });
    if (!surah || lesson.endAyah > surah.ayahCount) {
      const message = surah ? `This surah has ${surah.ayahCount} ayahs.` : "This surah is not in the reference table.";
      throw new Refused("invalid_target", "", { endAyah: [message] });
    }

    const created = await tx.lesson.create({
      data: { studentId, lessonDate: lesson.lessonDate, surahNumber: lesson.surahNumber, startAyah: lesson.startAyah, endAyah: lesson.endAyah, lessonType: lesson.lessonType, status: lesson.status },
      select: { id: true },
    });
    const mistakes = MISTAKE_FIELDS.flatMap(([field, mistakeType]) => lesson[field].map((ayahNumber) => ({ lessonId: created.id, ayahNumber, mistakeType })));
    if (mistakes.length > 0) await tx.mistake.createMany({ data: mistakes });

    await writeAudit(tx, {
      actorId: teacher.id,
      action: "LESSON_RECORDED",
      entityType: "student",
      entityId: studentId,
      summary: "Recorded a lesson",
      details: { lessonId: created.id, lessonDate: isoDay(lesson.lessonDate), surah: lesson.surahNumber, startAyah: lesson.startAyah, endAyah: lesson.endAyah, type: lesson.lessonType, status: lesson.status, mistakes: mistakes.length },
      ip,
    });
    return { lessonId: created.id, classId: student.classId };
  });
}

// A wrong lesson is voided, not deleted: it stays in the history, is shown as
// voided, and stops counting towards progress.
export async function voidLesson(actor: Who, lessonIdInput: unknown, ip: string | null = null, now: Date = new Date()): Promise<TeacherResult<{ studentId: number }>> {
  const lessonId = parseId(lessonIdInput);
  if (!lessonId) return { ok: false, reason: "not_found", message: "This lesson does not exist, or is not one of yours." };

  return runAsTeacher(actor.id, async (tx, teacher) => {
    const lesson = await tx.lesson.findFirst({ where: { id: lessonId, student: studentScope(teacher) }, select: { id: true, studentId: true } });
    if (!lesson) throw notFound("lesson");

    // Only a lesson that is still counted can be voided (two clicks at once void it once).
    const done = await tx.lesson.updateMany({ where: { id: lessonId, voidedAt: null }, data: { voidedAt: now, voidedById: teacher.id } });
    if (done.count === 0) throw new Refused("invalid_transition", "This lesson was already voided.");

    await writeAudit(tx, { actorId: teacher.id, action: "LESSON_VOIDED", entityType: "student", entityId: lesson.studentId, summary: "Voided a lesson", details: { lessonId }, ip });
    return { studentId: lesson.studentId };
  });
}
