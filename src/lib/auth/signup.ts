import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { signupSchema, text } from "@/lib/users/validation";
import { normalizeEmail } from "./email";
import { hashPassword } from "./password";

// Public sign-up: a visitor asks for a Parent or Teacher account. Nothing is
// opened to them: the account is PENDING until an administrator approves it.

// Limits inside the window (counted for every valid attempt, successful or not).
export const SIGNUP_EMAIL_LIMIT = 3; // per email address
export const SIGNUP_IP_LIMIT = 10; // per IP address (only when the IP is known, see client-ip.ts)
export const SIGNUP_TOTAL_LIMIT = 60; // all sign-ups together: protects the approval queue even when no IP is known
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000; // one hour

export type SignupInput = {
  name: unknown;
  email: unknown;
  phone: unknown;
  role: unknown;
  password: unknown;
  confirmPassword: unknown;
  // A field that real visitors never see. A bot that fills in every field fills this one too.
  trap?: unknown;
  ip?: string | null;
};

export type SignupResult =
  | { ok: true }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number; message: string }
  | { ok: false; reason: "invalid_input"; fieldErrors: Record<string, string[] | undefined> };

// The moment a block ends, or null if there is none. `times` is oldest first.
function blockedUntil(times: Date[], limit: number): number | null {
  return times.length < limit ? null : times[times.length - limit].getTime() + SIGNUP_WINDOW_MS;
}

async function checkAllowed(email: string, ip: string | null, now: Date): Promise<number | null> {
  const since = new Date(now.getTime() - SIGNUP_WINDOW_MS);
  const times = async (where: Prisma.SignupAttemptWhereInput) =>
    (await prisma.signupAttempt.findMany({ where: { ...where, createdAt: { gt: since } }, orderBy: { createdAt: "asc" }, select: { createdAt: true } })).map(
      (row) => row.createdAt,
    );

  const ends = [
    blockedUntil(await times({ email }), SIGNUP_EMAIL_LIMIT),
    ip ? blockedUntil(await times({ ipAddress: ip }), SIGNUP_IP_LIMIT) : null,
    blockedUntil(await times({}), SIGNUP_TOTAL_LIMIT),
  ].filter((end): end is number => end !== null);

  return ends.length === 0 ? null : Math.max(1, Math.ceil((Math.max(...ends) - now.getTime()) / 1000));
}

function tryAgainMessage(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return `Too many sign-up attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export async function requestSignup(input: SignupInput, now: Date = new Date()): Promise<SignupResult> {
  const ip = input.ip?.trim() ? input.ip.trim().slice(0, 64) : null;
  const email = normalizeEmail(text(input.email)).slice(0, 320);

  // 1. Rate limit first, before any work. A blocked attempt is not counted, so
  //    a blocked person can not extend their own block.
  const waitSeconds = await checkAllowed(email, ip, now);
  if (waitSeconds !== null) {
    return { ok: false, reason: "rate_limited", retryAfterSeconds: waitSeconds, message: tryAgainMessage(waitSeconds) };
  }

  // 2. The trap field. A bot gets the normal answer and nothing is created, so
  //    it learns nothing; the attempt still counts against its IP.
  if (text(input.trap).trim() !== "") {
    await recordAttempt(email, ip, now);
    return { ok: true };
  }

  // 3. Validate. Bad input is reported field by field and is not counted.
  const parsed = signupSchema.safeParse({
    name: text(input.name),
    email: text(input.email),
    phone: text(input.phone),
    role: text(input.role),
    password: text(input.password),
    confirmPassword: text(input.confirmPassword),
  });
  if (!parsed.success) {
    return { ok: false, reason: "invalid_input", fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  const data = parsed.data;
  await recordAttempt(data.email, ip, now);

  // 4. Hash the password for EVERY valid request, even if the email turns out
  //    to be taken, so both cases take the same time.
  const passwordHash = await hashPassword(data.password);

  try {
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { fullName: data.name, email: data.email, phone: data.phone, role: data.role, passwordHash, status: "PENDING" },
        select: { id: true },
      });
      await writeAudit(tx, {
        actorId: null,
        action: "SIGNUP_REQUESTED",
        entityType: "user",
        entityId: user.id,
        summary: `Sign-up requested as ${data.role}`,
        ip,
      });
    });
  } catch (error) {
    // The email is already registered. Change nothing, say nothing different.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      await prisma.auditLog.create({
        data: { actorId: null, action: "SIGNUP_IGNORED", entityType: "user", summary: "Sign-up ignored: the email is already registered", ipAddress: ip },
      });
    } else {
      throw error;
    }
  }

  // 5. Housekeeping: attempts older than the window can never block anyone again.
  await prisma.signupAttempt.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - SIGNUP_WINDOW_MS) } } });

  return { ok: true };
}

async function recordAttempt(email: string, ip: string | null, now: Date): Promise<void> {
  await prisma.signupAttempt.create({ data: { email, ipAddress: ip, createdAt: now } });
}
