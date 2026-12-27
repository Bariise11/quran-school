import type { LoginResult } from "@/lib/auth/login";

// What the login form shows after a failed attempt. It never contains the
// password; the email is kept so the person does not have to type it again.
export type LoginFormState = {
  email: string;
  message?: string;
  fieldErrors?: { email?: string[]; password?: string[] };
};

export const initialLoginState: LoginFormState = { email: "" };

export function toLoginFormState(
  result: Exclude<LoginResult, { ok: true }>,
  email: string,
): LoginFormState {
  if (result.reason === "invalid_input") {
    return { email, fieldErrors: result.fieldErrors };
  }
  return { email, message: result.message };
}
