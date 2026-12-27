import { prisma } from "@/lib/prisma";
import { normalizeEmail } from "./email";

// Failed logins allowed inside the window before further attempts are blocked.
export const EMAIL_LIMIT = 5; // per email address
export const IP_LIMIT = 30; // per IP address (higher: a school may share one)
export const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export type LoginAttempt = {
  email: string;
  // Where the request came from. Null when unknown; then only the email limit
  // applies. The login page must take this from a header that our hosting sets
  // itself, otherwise a visitor could fake it.
  ip?: string | null;
};

export type LoginCheck =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

function normalizeIp(ip: string | null | undefined): string | null {
  const trimmed = ip?.trim();
  // An IPv6 address is at most 45 characters. Anything longer is not an IP.
  return trimmed && trimmed.length <= 64 ? trimmed : null;
}

// Only failures newer than this moment count.
function windowStart(now: Date): Date {
  return new Date(now.getTime() - WINDOW_MS);
}

// Given a list of failure times (oldest first) and a limit, returns the moment
// the block ends, or null if there is no block. Once the oldest failures age
// out of the window and fewer than `limit` remain, attempts are allowed again.
function blockedUntil(times: Date[], limit: number): number | null {
  if (times.length < limit) {
    return null;
  }
  return times[times.length - limit].getTime() + WINDOW_MS;
}

// Asks: may this person try to log in right now? It only reads; it never adds
// a failure. That matters: if blocked attempts counted too, a blocked person
// (or an attacker) could keep the block going forever.
export async function checkLoginAllowed(
  attempt: LoginAttempt,
  now: Date = new Date(),
): Promise<LoginCheck> {
  const since = windowStart(now);
  const email = normalizeEmail(attempt.email);
  const ip = normalizeIp(attempt.ip);

  const emailFailures = await prisma.failedLogin.findMany({
    where: { email, createdAt: { gt: since } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const ipFailures = ip
    ? await prisma.failedLogin.findMany({
        where: { ipAddress: ip, createdAt: { gt: since } },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      })
    : [];

  const ends = [
    blockedUntil(
      emailFailures.map((f) => f.createdAt),
      EMAIL_LIMIT,
    ),
    blockedUntil(
      ipFailures.map((f) => f.createdAt),
      IP_LIMIT,
    ),
  ].filter((end): end is number => end !== null);

  if (ends.length === 0) {
    return { allowed: true };
  }

  const waitMs = Math.max(...ends) - now.getTime();
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
}

// Call this after a wrong password or an unknown email (not after a block).
export async function recordFailedLogin(
  attempt: LoginAttempt,
  now: Date = new Date(),
): Promise<void> {
  await prisma.failedLogin.create({
    data: {
      email: normalizeEmail(attempt.email),
      ipAddress: normalizeIp(attempt.ip),
      createdAt: now,
    },
  });
}

// Call this after a successful login: that person starts again from zero.
// Failures from other emails (and so the IP count) are not touched.
export async function clearFailedLogins(email: string): Promise<void> {
  await prisma.failedLogin.deleteMany({ where: { email: normalizeEmail(email) } });
}

// Housekeeping: failures older than the window can never block anyone again.
export async function deleteOldFailedLogins(now: Date = new Date()): Promise<number> {
  const result = await prisma.failedLogin.deleteMany({
    where: { createdAt: { lte: windowStart(now) } },
  });
  return result.count;
}
