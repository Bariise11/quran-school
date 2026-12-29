"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { recordLesson, saveAttendance, voidLesson } from "@/lib/school/teacher-records";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../action-helpers";
import type { AdminFormState } from "../admin/users/form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for a teacher itself, first. Which class or student is
// allowed is checked again, in the database, by the code in
// src/lib/school/teacher-records.ts: the numbers here come from the form.

const LESSON_FIELDS = ["studentId", "lessonDate", "surahNumber", "startAyah", "endAyah", "lessonType", "status", "forgotten", "tajweed", "pronunciation", "skipped"] as const;

export async function recordLessonAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const values = Object.fromEntries(LESSON_FIELDS.map((field) => [field, text(formData.get(field))]));

  const result = await recordLesson(teacher, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/teacher/classes/${result.classId}?done=lessonSaved`);
}

// The marks arrive as one field per student, named status_<student number>.
export async function saveAttendanceAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const entries = [...formData.entries()].filter(([name]) => name.startsWith("status_")).map(([name, value]) => ({ studentId: name.slice("status_".length), status: text(value) }));

  const result = await saveAttendance(teacher, { classId: text(formData.get("classId")), date: text(formData.get("date")), entries }, await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/classes/${result.classId}?done=attendanceSaved`);
}

export async function voidLessonAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await voidLesson(teacher, formData.get("lessonId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/students/${result.studentId}?done=lessonVoided`);
}
