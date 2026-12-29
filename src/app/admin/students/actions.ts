"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { createStudent, linkGuardian, markStudentLeft, moveStudent, reactivateStudent, unlinkGuardian, updateStudent } from "@/lib/school/admin-school";
import { parseId } from "@/lib/school/validation";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../../action-helpers";
import type { AdminFormState } from "../users/form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for an administrator itself, first. The student and the
// parent come from hidden form fields, so they are checked again here.

const invalidRequest: AdminFormState = { message: "This request is not valid." };

const detailsFrom = (formData: FormData) => ({ name: text(formData.get("name")), dateOfBirth: text(formData.get("dateOfBirth")), joinedOn: text(formData.get("joinedOn")) });

export async function createStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const values = { ...detailsFrom(formData), classId: text(formData.get("classId")) };

  const result = await createStudent(admin.id, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${result.studentId}?done=studentCreated`);
}

export async function updateStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const values = detailsFrom(formData);
  if (!studentId) return { ...invalidRequest, values };

  const result = await updateStudent(admin.id, studentId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${studentId}?done=studentUpdated`);
}

export async function moveStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  if (!studentId) return invalidRequest;

  const result = await moveStudent(admin.id, studentId, formData.get("classId"), await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/admin/students/${studentId}?done=studentMoved`);
}

export async function leaveStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const values = { reason: text(formData.get("reason")), leftOn: text(formData.get("leftOn")) };
  if (!studentId) return { ...invalidRequest, values };

  const result = await markStudentLeft(admin.id, studentId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${studentId}?done=studentLeft`);
}

export async function reactivateStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  if (!studentId) return invalidRequest;

  const result = await reactivateStudent(admin.id, studentId, await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/admin/students/${studentId}?done=studentReactivated`);
}

export async function linkGuardianAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const parentId = parseId(formData.get("parentId"));
  const relationship = text(formData.get("relationship"));
  const isPrimary = formData.get("isPrimary") === "on";
  if (!studentId) return invalidRequest;
  if (!parentId) return { fieldErrors: { parentId: ["Choose a parent."] }, values: { relationship } };

  const result = await linkGuardian(admin.id, studentId, parentId, { relationship, isPrimary }, await clientIp());
  if (!result.ok) return failure(result, { relationship });
  redirect(`/admin/students/${studentId}?done=parentLinked`);
}

export async function unlinkGuardianAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const parentId = parseId(formData.get("parentId"));
  if (!studentId || !parentId) return invalidRequest;

  const result = await unlinkGuardian(admin.id, studentId, parentId, await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/admin/students/${studentId}?done=parentUnlinked`);
}
