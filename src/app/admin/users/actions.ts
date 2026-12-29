"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { parseId } from "@/lib/school/validation";
import { changeUserStatus, createUserByAdmin, isStatusAction, updateUserDetails, type StatusAction } from "@/lib/users/admin-users";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../../action-helpers";
import type { AdminFormState, DoneKey } from "./form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for an administrator itself, first, whatever page the
// form was on. (A person who is not an administrator gets "not found".)

export async function createUserAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const values = { name: text(formData.get("name")), email: text(formData.get("email")), phone: text(formData.get("phone")), role: text(formData.get("role")) };

  const result = await createUserByAdmin(
    admin.id,
    { ...values, password: formData.get("password"), confirmPassword: formData.get("confirmPassword") },
    await clientIp(),
  );
  if (!result.ok) return failure(result, values);
  redirect(`/admin/users/${result.userId}?done=created`);
}

export async function updateUserAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const userId = parseId(formData.get("userId"));
  const values = { name: text(formData.get("name")), email: text(formData.get("email")), phone: text(formData.get("phone")) };
  if (!userId) return { message: "This request is not valid.", values };

  const result = await updateUserDetails(admin.id, userId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/users/${userId}?done=updated`);
}

const DONE: Record<StatusAction, DoneKey> = { approve: "approved", reject: "rejected", suspend: "suspended", remove: "removed", reactivate: "reactivated" };

export async function statusAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const userId = parseId(formData.get("userId"));
  const action = formData.get("action");
  if (!userId || !isStatusAction(action)) return { message: "This request is not valid." };

  const result = await changeUserStatus(admin.id, userId, action, formData.get("reason"), await clientIp());
  if (!result.ok) return failure(result);

  // Approving from the queue goes back to the queue, so several can be done in a row.
  redirect(text(formData.get("returnTo")) === "queue" ? `/admin/users?status=pending&done=${DONE[action]}` : `/admin/users/${userId}?done=${DONE[action]}`);
}
