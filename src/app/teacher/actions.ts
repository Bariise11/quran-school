"use server";

import { redirect } from "next/navigation";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { requireRole } from "@/lib/dal";
import { approvePlan, editPlanItem, rejectPlan, removePlanItem } from "@/lib/school/plans";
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

// ---------- weekly plans ----------

// Asks the AI agent for a DRAFT. It is saved as pending; nothing happens until a teacher approves it.
export async function generatePlanAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await draftWeeklyPlan(teacher, formData.get("studentId"), { ip: await clientIp() });
  // A plan for this week exists already: show it instead of an error.
  if (!result.ok && result.reason === "plan_exists" && result.planId) redirect(`/teacher/plans/${result.planId}`);
  if (!result.ok) return { message: result.message };
  redirect(`/teacher/plans/${result.planId}?done=planDrafted`);
}

const PLAN_ITEM_FIELDS = ["itemId", "planDate", "lessonType", "surahNumber", "startAyah", "endAyah", "reason"] as const;

export async function editPlanItemAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const values = Object.fromEntries(PLAN_ITEM_FIELDS.map((field) => [field, text(formData.get(field))]));

  const result = await editPlanItem(teacher, values.itemId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/teacher/plans/${result.planId}?done=planEdited`);
}

export async function removePlanItemAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await removePlanItem(teacher, formData.get("itemId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/plans/${result.planId}?done=planItemRemoved`);
}

export async function approvePlanAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await approvePlan(teacher, formData.get("planId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/plans/${result.planId}?done=planApproved`);
}

export async function rejectPlanAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await rejectPlan(teacher, formData.get("planId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/plans/${result.planId}?done=planRejected`);
}
