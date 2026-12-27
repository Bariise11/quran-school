import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "./password";
import {
  checkLoginAllowed,
  clearFailedLogins,
  deleteOldFailedLogins,
  recordFailedLogin,
} from "./rate-limit";
import { loginSchema } from "./schemas";
import { createSession, deleteExpiredSessions, type SessionUser } from "./session";

// One message for every kind of credential failure, so nobody can tell an
// unknown email from a wrong password.
export const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password.";

// Shown only AFTER the right password was typed, so only the account's owner
// can see it (it does not let a stranger find out who has an account).
export const ACCOUNT_NOT_ACTIVE_MESSAGES = {
  PENDING: "Your account is waiting for approval by an administrator.",
  SUSPENDED: "Your account is suspended. Please contact the school.",
  REMOVED: "This account is not active. Please contact the school.",
} as const;

export type LoginInput = {
  email: unknown;
  password: unknown;
  // Where the request came from, if known (see rate-limit.ts).
  ip?: string | null;
};

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; user: SessionUser }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number; message: string }
  | {
      ok: false;
      reason: "invalid_input";
      fieldErrors: { email?: string[]; password?: string[] };
    }
  | { ok: false; reason: "invalid_credentials"; message: string }
  | { ok: false; reason: "account_not_active"; message: string };

// A real bcrypt hash of a random password nobody knows. For an unknown email
// we still compare the typed password against it, so that case costs the same
// time as a wrong password. It is started when this file loads, so the first
// unknown-email login is not slower than the rest.
const dummyHash: Promise<string> = hashPassword(randomBytes(24).toString("hex"));

// Runs a housekeeping step. If it fails, the failure is logged (without any
// personal data) and login carries on: cleanup must never decide the result.
async function bestEffort(step: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.error(
      `Login cleanup failed (${step}):`,
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

function tryAgainMessage(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `Too many failed attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export async function login(input: LoginInput, now: Date = new Date()): Promise<LoginResult> {
  const ip = input.ip ?? null;
  const rawEmail = typeof input.email === "string" ? input.email : "";

  // 1. Rate limit FIRST. A blocked person is stopped here, even with the
  //    correct password, before any password work or database lookup.
  const check = await checkLoginAllowed({ email: rawEmail, ip }, now);
  if (!check.allowed) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfterSeconds: check.retryAfterSeconds,
      message: tryAgainMessage(check.retryAfterSeconds),
    };
  }

  const result = await attempt(input, ip, now);

  // Housekeeping, after the outcome is already decided.
  await bestEffort("old sessions", () => deleteExpiredSessions(now));
  await bestEffort("old failed logins", () => deleteOldFailedLogins(now));

  return result;
}

async function attempt(input: LoginInput, ip: string | null, now: Date): Promise<LoginResult> {
  // 2. Validate the input. Malformed input cannot match any account, so it is
  //    not counted as a failed login.
  const parsed = loginSchema.safeParse({ email: input.email, password: input.password });
  if (!parsed.success) {
    return {
      ok: false,
      reason: "invalid_input",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const { email, password } = parsed.data;

  // 3. Look the user up, then ALWAYS check the password against a real hash:
  //    the user's own, or the dummy one if there is no such user.
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      status: true,
      passwordHash: true,
    },
  });
  const hashToCheck = user ? user.passwordHash : await dummyHash;
  const passwordMatches = await verifyPassword(password, hashToCheck);

  // 4. Unknown email and wrong password look exactly the same.
  if (!user || !passwordMatches) {
    await recordFailedLogin({ email, ip }, now);
    return { ok: false, reason: "invalid_credentials", message: INVALID_CREDENTIALS_MESSAGE };
  }

  // 4b. Right password, but the account may not sign in (not approved yet,
  //     suspended or removed). Say so clearly; no session is created. This is
  //     not a failed login, so it does not count towards the limit.
  if (user.status !== "ACTIVE") {
    return { ok: false, reason: "account_not_active", message: ACCOUNT_NOT_ACTIVE_MESSAGES[user.status] };
  }

  // 5. Success: start a session. Resetting the failure counter is
  //    best-effort, so a problem there cannot undo a good login.
  const { token, expiresAt } = await createSession(user.id, now);
  await bestEffort("failed-login counter", () => clearFailedLogins(email));

  return {
    ok: true,
    token,
    expiresAt,
    user: { id: user.id, fullName: user.fullName, email: user.email, role: user.role },
  };
}
