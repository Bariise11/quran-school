"use server";

import { redirect } from "next/navigation";
import { deleteSession } from "@/lib/auth/session";
import { clearSessionCookie, readSessionToken } from "@/lib/session-cookie-server";
import { LOGIN_PATH } from "@/lib/route-access";

export async function logoutAction(): Promise<void> {
  // Delete the session in the database FIRST: that is what really ends it.
  // If that fails, the error is shown and the cookie is kept, so the person
  // can try again instead of being left half logged out.
  await deleteSession(await readSessionToken());
  await clearSessionCookie();
  redirect(LOGIN_PATH);
}
