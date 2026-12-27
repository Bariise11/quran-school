import type { Role } from "../../generated/prisma/enums";
import { getSessionUser, type SessionUser } from "./session";

// Thrown when nobody is logged in (HTTP 401): missing, unknown, expired,
// logged-out or deactivated-user sessions all look the same from outside.
export class UnauthenticatedError extends Error {
  readonly status = 401 as const;
  constructor() {
    super("You must be logged in.");
    this.name = "UnauthenticatedError";
  }
}

// Thrown when someone is logged in but their role is not allowed (HTTP 403).
export class ForbiddenError extends Error {
  readonly status = 403 as const;
  constructor() {
    super("You do not have permission to do this.");
    this.name = "ForbiddenError";
  }
}

// The server-side role check. Call it at the start of every page, Server
// Action and API route that needs a role, and use the returned user.
//
// - It looks the person up in the database every time (see getSessionUser),
//   so it never trusts a role stored in a cookie.
// - It lists allowed roles explicitly. ADMIN is not allowed everywhere by
//   default: a route for TEACHER only refuses an ADMIN, unless you list both.
// - `now` has no default; the caller reads the clock at the right moment (see
//   getSessionUser in session.ts for why).
export async function requireRole(
  token: string | undefined,
  allowedRoles: readonly Role[],
  now: Date,
): Promise<SessionUser> {
  if (allowedRoles.length === 0) {
    throw new Error("requireRole needs at least one allowed role.");
  }

  const user = await getSessionUser(token, now);
  if (!user) {
    throw new UnauthenticatedError();
  }
  if (!allowedRoles.includes(user.role)) {
    throw new ForbiddenError();
  }
  return user;
}
