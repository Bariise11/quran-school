"use server";

import { headers } from "next/headers";
import { requireUser } from "@/lib/dal";
import { changeOwnPassword } from "@/lib/auth/change-password";
import { getClientIp } from "@/lib/client-ip";
import { readSessionToken } from "@/lib/session-cookie-server";
import type { PasswordFormState } from "./password-state";

// Open to every signed-in role, but only ever changes the password of the
// person who is signed in: the account comes from the session, never from the form.
export async function changePasswordAction(_previous: PasswordFormState, formData: FormData): Promise<PasswordFormState> {
  const user = await requireUser();
  const ip = getClientIp(await headers(), process.env.TRUST_PROXY_HEADERS === "true");

  const result = await changeOwnPassword(
    user.id,
    await readSessionToken(),
    { currentPassword: formData.get("currentPassword"), newPassword: formData.get("newPassword"), confirmPassword: formData.get("confirmPassword") },
    ip,
  );

  if (result.ok) return { done: true, otherSessionsEnded: result.otherSessionsEnded };
  if (result.reason === "invalid_input") return { fieldErrors: result.fieldErrors };
  return { message: result.message };
}
