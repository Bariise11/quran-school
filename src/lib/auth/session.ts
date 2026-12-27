import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Role } from "../../generated/prisma/enums";

// A session lasts 8 hours from login. It is not extended while in use.
export const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

// What the rest of the app may know about the logged-in person. It never
// includes the password hash.
export type SessionUser = {
  id: number;
  fullName: string;
  email: string;
  role: Role;
};

// 32 random bytes written in base64url are always 43 characters.
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

// The database stores only this hash, so a leaked database cannot be used to
// log in. A plain fast hash is enough because the token is random, not a
// password a person chose.
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Creates a session for a user and returns the token to put in the cookie.
// The caller (the login procedure) must already have checked the password and
// that the user is active.
export async function createSession(userId: number, now: Date = new Date()) {
  const token = generateSessionToken();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);

  await prisma.session.create({
    data: { userId, tokenHash: hashSessionToken(token), createdAt: now, expiresAt },
  });

  return { token, expiresAt };
}

// Finds who a cookie token belongs to, or returns null. It asks the database
// every time, so a logout, a deactivation or a role change takes effect on the
// very next request.
//
// `now` has no default on purpose. This runs while pages render, and Next.js
// does not allow a page to read the clock (`new Date()`) at a moment it could
// be captured in a prerender. The caller decides when "now" is read: the Next.js
// layer (src/lib/dal.ts) reads it at request time, tests pass a fixed time.
export async function getSessionUser(
  token: string | undefined,
  now: Date,
): Promise<SessionUser | null> {
  if (!token || !TOKEN_FORMAT.test(token)) {
    return null;
  }

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: {
      id: true,
      expiresAt: true,
      user: {
        select: { id: true, fullName: true, email: true, role: true, status: true },
      },
    },
  });

  if (!session) {
    return null;
  }

  // Expired: it stops working at the exact moment it expires.
  if (session.expiresAt.getTime() <= now.getTime()) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  // Not ACTIVE (suspended, removed, or never approved): remove all of this
  // person's sessions, not just this one.
  if (session.user.status !== "ACTIVE") {
    await revokeUserSessions(session.user.id);
    return null;
  }

  const { id, fullName, email, role } = session.user;
  return { id, fullName, email, role };
}

// Logout. Deleting the row is what ends the session; the cookie alone proves
// nothing. Safe to call with an unknown or already-deleted token.
export async function deleteSession(token: string | undefined): Promise<void> {
  if (!token || !TOKEN_FORMAT.test(token)) {
    return;
  }
  await prisma.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
}

// Ends every session of one user (used when an admin deactivates them).
export async function revokeUserSessions(userId: number): Promise<void> {
  await prisma.session.deleteMany({ where: { userId } });
}

// Housekeeping: removes sessions that have already expired.
export async function deleteExpiredSessions(now: Date = new Date()): Promise<number> {
  const result = await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } });
  return result.count;
}
