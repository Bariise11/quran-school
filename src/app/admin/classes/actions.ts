"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { assignTeacher, createClass, renameClass, setClassActive, unassignTeacher } from "@/lib/school/admin-school";
import { parseId } from "@/lib/school/validation";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../../action-helpers";
import type { AdminFormState } from "../users/form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for an administrator itself, first. The class and the
// teacher come from hidden form fields, so they are checked again here.

const invalidRequest: AdminFormState = { message: "This request is not valid." };

export async function createClassAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const values = { name: text(formData.get("name")) };

  const result = await createClass(admin.id, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/classes/${result.classId}?done=classCreated`);
}

export async function renameClassAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const classId = parseId(formData.get("classId"));
  const values = { name: text(formData.get("name")) };
  if (!classId) return invalidRequest;

  const result = await renameClass(admin.id, classId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/classes/${classId}?done=classRenamed`);
}

export async function classActiveAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const classId = parseId(formData.get("classId"));
  const active = formData.get("active");
  if (!classId || (active !== "true" && active !== "false")) return invalidRequest;

  const result = await setClassActive(admin.id, classId, active === "true", await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/admin/classes/${classId}?done=${active === "true" ? "classReactivated" : "classDeactivated"}`);
}

export async function assignTeacherAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const classId = parseId(formData.get("classId"));
  const teacherId = parseId(formData.get("teacherId"));
  const role = text(formData.get("role"));
  if (!classId) return invalidRequest;
  if (!teacherId) return { fieldErrors: { teacherId: ["Choose a teacher."] }, values: { role } };

  const result = await assignTeacher(admin.id, classId, teacherId, role, await clientIp());
  if (!result.ok) return failure(result, { role });
  redirect(`/admin/classes/${classId}?done=teacherAssigned`);
}

export async function unassignTeacherAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const classId = parseId(formData.get("classId"));
  const teacherId = parseId(formData.get("teacherId"));
  if (!classId || !teacherId) return invalidRequest;

  const result = await unassignTeacher(admin.id, classId, teacherId, await clientIp());
  if (!result.ok) return failure(result);
  redirect(`/admin/classes/${classId}?done=teacherRemoved`);
}
