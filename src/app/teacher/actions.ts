"use server";

import { redirect } from "next/navigation";
import { checkStudentForFlags } from "@/lib/agent/flag-run";
import { draftParentMessage } from "@/lib/agent/message-run";
import { draftWeeklyPlan } from "@/lib/agent/run";
import { requireRole } from "@/lib/dal";
import { saveEvaluation, voidEvaluation } from "@/lib/school/evaluations";
import { approveMessage, editMessage, rejectMessage } from "@/lib/school/messages";
import { approvePlan, editPlanItem, rejectPlan, removePlanItem } from "@/lib/school/plans";
import { decideFlag } from "@/lib/school/student-flags";
import { parseId } from "@/lib/school/validation";
import { recordLesson, saveAttendance, voidLesson } from "@/lib/school/teacher-records";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../action-helpers";
import { MESSAGE_KINDS } from "./message-kinds";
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

// ---------- flags ----------

// Asks the AI agent to look at one student. It can only raise flags that our own numbers support.
export async function checkFlagsAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const studentId = parseId(formData.get("studentId"));

  const result = await checkStudentForFlags(teacher, studentId, { ip: await clientIp() });
  if (!result.ok) return { message: result.message };
  redirect(`/students/${studentId}?done=${result.raised > 0 ? "flagsRaised" : "flagsNone"}`);
}

// `from` says where to go back to; only these two places are possible.
const backTo = (from: FormDataEntryValue | null, studentId: number, done: string) => (from === "flags" ? `/teacher/flags?done=${done}` : `/students/${studentId}?done=${done}`);

export async function acknowledgeFlagAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await decideFlag(teacher, formData.get("flagId"), "ACKNOWLEDGED", await clientIp());
  if (!result.ok) return failure(result);
  redirect(backTo(formData.get("from"), result.studentId, "flagAcknowledged"));
}

export async function dismissFlagAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await decideFlag(teacher, formData.get("flagId"), "DISMISSED", await clientIp());
  if (!result.ok) return failure(result);
  redirect(backTo(formData.get("from"), result.studentId, "flagDismissed"));
}

// ---------- messages to parents ----------

// Asks the AI agent for a DRAFT message. It is saved as pending; no parent sees it until a teacher approves it.
export async function draftMessageAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const kind = MESSAGE_KINDS.find((candidate) => candidate === formData.get("kind"));
  if (!kind) return { fieldErrors: { kind: ["Choose what the message is about."] } };

  const result = await draftParentMessage(teacher, formData.get("studentId"), kind, { ip: await clientIp() });
  if (!result.ok) return { message: result.message };
  redirect(`/teacher/messages/${result.messageId}?done=messageDrafted`);
}

export async function editMessageAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const values = { body: text(formData.get("body")) };

  const result = await editMessage(teacher, formData.get("messageId"), values.body, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/teacher/messages/${result.messageId}?done=messageEdited`);
}

export async function approveMessageAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await approveMessage(teacher, formData.get("messageId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/messages/${result.messageId}?done=messageApproved`);
}

export async function rejectMessageAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await rejectMessage(teacher, formData.get("messageId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/teacher/messages/${result.messageId}?done=messageRejected`);
}

// ---------- ratings ----------

// Saving again for the same student, period and author changes that entry. A note is private unless "share" is ticked.
export async function saveEvaluationAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");
  const values = {
    studentId: text(formData.get("studentId")),
    period: text(formData.get("period")),
    date: text(formData.get("date")),
    behavior: text(formData.get("behavior")),
    performance: text(formData.get("performance")),
    note: text(formData.get("note")),
    share: formData.get("share") === "on" ? "on" : "",
  };

  const result = await saveEvaluation(teacher, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/students/${result.studentId}?done=${result.created ? "ratingSaved" : "ratingUpdated"}`);
}

export async function voidEvaluationAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const teacher = await requireRole("TEACHER");

  const result = await voidEvaluation(teacher, formData.get("evaluationId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/students/${result.studentId}?done=ratingVoided`);
}
