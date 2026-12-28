import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { MAX_PASSWORD_BYTES, hashPassword, isPasswordTooLong, normalizePassword, verifyPassword } from "./password";
import { checkLoginAllowed, clearFailedLogins, recordFailedLogin } from "./rate-limit";
import { newPasswordSchema } from "./schemas";
import { hashSessionToken } from "./session";

// "Change my password" for any signed-in person.
//
// - The CURRENT password must be typed: a stolen or left-open browser session
//   alone is not enough to take over the account.
// - A wrong current password counts like a failed login (same limit, same
//   table), so the screen can not be used to guess the password.
// - The sessions on every OTHER device end; this browser stays signed in.
// - The new password and the "sessions ended" step happen in one transaction,
//   together with the audit entry.

export const WRONG_CURRENT_PASSWORD_MESSAGE = "The current password is not correct.";

const schema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Enter your current password.")
      .refine((value) => !isPasswordTooLong(value), `This password is too long (the limit is ${MAX_PASSWORD_BYTES} bytes).`),
    newPassword: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.newPassword === value.confirmPassword, { message: "The two passwords are not the same.", path: ["confirmPassword"] })
  .refine((value) => normalizePassword(value.newPassword) !== normalizePassword(value.currentPassword), {
    message: "Choose a password that is different from the current one.",
    path: ["newPassword"],
  });

export type ChangePasswordResult =
  | { ok: true; otherSessionsEnded: number }
  | { ok: false; reason: "invalid_input"; fieldErrors: Record<string, string[] | undefined> }
  | { ok: false; reason: "wrong_password" | "rate_limited" | "try_again"; message: string };

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export async function changeOwnPassword(
  userId: number,
  // The cookie of the browser making the request: this is the session that stays.
  currentSessionToken: string | undefined,
  input: { currentPassword: unknown; newPassword: unknown; confirmPassword: unknown },
  ip: string | null = null,
  now: Date = new Date(),
): Promise<ChangePasswordResult> {
  const parsed = schema.safeParse({
    currentPassword: text(input.currentPassword),
    newPassword: text(input.newPassword),
    confirmPassword: text(input.confirmPassword),
  });
  if (!parsed.success) {
    return { ok: false, reason: "invalid_input", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, passwordHash: true, status: true } });
  if (!user || user.status !== "ACTIVE") {
    return { ok: false, reason: "try_again", message: "This request could not be completed. Please sign in again." };
  }

  // The same limit as signing in: after 5 wrong tries, wait.
  const check = await checkLoginAllowed({ email: user.email, ip }, now);
  if (!check.allowed) {
    const minutes = Math.ceil(check.retryAfterSeconds / 60);
    return { ok: false, reason: "rate_limited", message: `Too many failed attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` };
  }

  if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
    await recordFailedLogin({ email: user.email, ip }, now);
    return { ok: false, reason: "wrong_password", message: WRONG_CURRENT_PASSWORD_MESSAGE };
  }

  const newHash = await hashPassword(parsed.data.newPassword);
  const keep = currentSessionToken ? hashSessionToken(currentSessionToken) : null;

  const ended = await prisma.$transaction(async (tx) => {
    // Only change the password we just checked. If it changed in the meantime
    // (two changes at once), this updates nothing and we stop.
    const updated = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash, status: "ACTIVE" }, data: { passwordHash: newHash } });
    if (updated.count !== 1) return null;

    const sessions = await tx.session.deleteMany({ where: keep ? { userId, tokenHash: { not: keep } } : { userId } });
    await writeAudit(tx, {
      actorId: userId,
      action: "PASSWORD_CHANGED",
      entityType: "user",
      entityId: userId,
      summary: "Changed own password",
      details: { otherSessionsEnded: sessions.count },
      ip,
    });
    return sessions.count;
  });
  if (ended === null) {
    return { ok: false, reason: "try_again", message: "Your password was changed at the same moment from somewhere else. Please try again." };
  }

  await clearFailedLogins(user.email);
  return { ok: true, otherSessionsEnded: ended };
}
