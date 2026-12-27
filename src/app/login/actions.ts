"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { login } from "@/lib/auth/login";
import { getClientIp } from "@/lib/client-ip";
import { setSessionCookie } from "@/lib/session-cookie-server";
import { toLoginFormState, type LoginFormState } from "./login-state";

// Runs on the server when the login form is submitted.
export async function loginAction(
  _previousState: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const email = formData.get("email");
  const password = formData.get("password");
  const ip = getClientIp(await headers(), process.env.TRUST_PROXY_HEADERS === "true");

  const result = await login({ email, password, ip });

  if (result.ok) {
    await setSessionCookie(result.token, result.expiresAt);
    redirect("/dashboard");
  }

  // Send back the email so it stays in the form. Never the password.
  return toLoginFormState(result, typeof email === "string" ? email : "");
}
