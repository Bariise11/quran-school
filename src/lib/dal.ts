import "server-only";
import { cache } from "react";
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

// The logged-in user, or null. Never redirects; for pages that work for
// visitors too (such as the login page). Memoized for one render only.
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  return getSessionUser(await readSessionToken());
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
    return await checkRole(await readSessionToken(), roles);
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
