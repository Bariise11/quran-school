"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { addNewParent, createStudent, linkGuardian, markStudentLeft, moveStudent, reactivateStudent, unlinkGuardian, updateStudent, type ParentChoice } from "@/lib/school/admin-school";
import { parseId } from "@/lib/school/validation";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../../action-helpers";
import type { AdminFormState } from "../users/form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for an administrator itself, first. The student and the
// parent come from hidden form fields, so they are checked again here.

const invalidRequest: AdminFormState = { message: "This request is not valid." };

const detailsFrom = (formData: FormData) => ({ name: text(formData.get("name")), dateOfBirth: text(formData.get("dateOfBirth")), joinedOn: text(formData.get("joinedOn")) });

// The new-parent fields as typed. The passwords are used once and never sent back to the form.
const newParentFrom = (formData: FormData) => ({
  parentName: text(formData.get("parentName")),
  parentEmail: text(formData.get("parentEmail")),
  parentPhone: text(formData.get("parentPhone")),
  relationship: text(formData.get("relationship")),
});
const passwordsFrom = (formData: FormData) => ({ parentPassword: text(formData.get("parentPassword")), parentConfirmPassword: text(formData.get("parentConfirmPassword")) });

export async function createStudentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const mode = text(formData.get("parentMode"));
  const typed = newParentFrom(formData);
  const parentId = text(formData.get("parentId"));
  const values = { ...detailsFrom(formData), classId: text(formData.get("classId")), parentMode: mode, parentId, ...typed };

  const parent: ParentChoice =
    mode === "new" ? { mode, ...typed, ...passwordsFrom(formData) } : mode === "existing" ? { mode, parentId, relationship: typed.relationship } : { mode: "none" };
  const result = await createStudent(admin.id, { ...values, parent }, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${result.studentId}?done=studentCreated`);
}

export async function addNewParentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const typed = newParentFrom(formData);
  if (!studentId) return { ...invalidRequest, values: typed };

  const result = await addNewParent(admin.id, studentId, { ...typed, ...passwordsFrom(formData) }, await clientIp());
  if (!result.ok) return failure(result, typed);
  redirect(`/admin/students/${studentId}?done=parentCreated`);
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
