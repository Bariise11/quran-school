import "server-only";
import { cache } from "react";
import { io } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { Role } from "@/generated/prisma/enums";
import { LOGIN_PATH } from "./route-access";
import { readSessionToken } from "./session-cookie-server";
import { ForbiddenError, UnauthenticatedError, requireRole as checkRole } from "./auth/require-role";
import { getSessionUser, type SessionUser } from "./auth/session";

// The Data Access Layer: every page and Server Action asks these functions who
// is logged in. They look the person up in the database on every request (no
// caching across requests), so a logout, a deactivation or a role change is
// seen immediately.

// The current time, read at REQUEST time.
//
// This project prefetches pages, and while a page is prerendered for a
// prefetch, `cookies()` can already return a value. Reading the clock after it
// would then be allowed to end up in the prerendered output, so Next.js
// reports "unstable value new Date()". `await io()` tells Next.js that the code
// after it must run for a real request, never in a prerender. The session check
// has to run on every request anyway (so that logout and deactivation apply at
// once); we use io(), not "use cache", because a session must never be cached.
//
// The core auth code does not import Next.js, so the time is read here and
// passed in.
async function requestTime(): Promise<Date> {
  await io();
  return new Date();
}

// The logged-in user, or null. Never redirects; for pages that work for
// visitors too (such as the login page). Memoized for one render only.
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = await readSessionToken();
  return getSessionUser(token, await requestTime());
});

// The server-side role check for pages and Server Actions.
//
// - Not logged in: sends the visitor to the login page.
// - Logged in with a role that is not listed: shows "not found", so a page the
//   person may not use looks the same as a page that does not exist. (A real
//   403 needs an experimental Next.js flag; API routes can use ForbiddenError
//   from auth/require-role.ts for a proper 403.)
// - Otherwise: returns the user.
//
// Roles are listed explicitly: ADMIN is not allowed on a TEACHER-only page
// unless both are listed.
export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  try {
    const token = await readSessionToken();
    return await checkRole(token, roles, await requestTime());
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      redirect(LOGIN_PATH);
    }
    if (error instanceof ForbiddenError) {
      notFound();
    }
    throw error;
  }
}

// Any logged-in person, whatever their role.
export function requireUser(): Promise<SessionUser> {
  return requireRole(...Object.values(Role));
}
