import "server-only";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  clearedSessionCookieOptions,
  sessionCookieOptions,
} from "./session-cookie";

const isProduction = () => process.env.NODE_ENV === "production";

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE_NAME)?.value;
}

// Only call this from a Server Action or Route Handler: Next.js does not allow
// setting cookies while a page renders.
export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt, isProduction()));
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE_NAME, "", clearedSessionCookieOptions(isProduction()));
}
