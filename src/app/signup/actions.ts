"use server";

import { headers } from "next/headers";
import { requestSignup } from "@/lib/auth/signup";
import { getClientIp } from "@/lib/client-ip";
import { text } from "@/lib/users/validation";
import { initialSignupState, type SignupFormState } from "./signup-state";

// Runs on the server when the sign-up form is sent.
export async function signupAction(_previous: SignupFormState, formData: FormData): Promise<SignupFormState> {
  const values = {
    name: text(formData.get("name")),
    email: text(formData.get("email")),
    phone: text(formData.get("phone")),
    role: text(formData.get("role")),
  };
  const ip = getClientIp(await headers(), process.env.TRUST_PROXY_HEADERS === "true");

  const result = await requestSignup({
    ...values,
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    trap: formData.get("nickname"), // the hidden field, see signup-form.tsx
    ip,
  });

  if (result.ok) return { ...initialSignupState, done: true };
  if (result.reason === "rate_limited") return { values, message: result.message };
  return { values, fieldErrors: result.fieldErrors };
}
