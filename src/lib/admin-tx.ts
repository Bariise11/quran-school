import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

// The shared frame of every administrator change (users, classes, students).
// Each change runs through runAsAdmin, which:
//   - takes one database lock first, so two admins acting at the same moment
//     are handled one after the other;
//   - re-checks, after the lock, that the actor is an ACTIVE admin (the page or
//     action has already checked; this is the second lock);
//   - runs the change in one transaction, so a change and its audit entry
//     succeed or fail together.

export type Tx = Prisma.TransactionClient;

export type FieldErrors = Record<string, string[] | undefined>;
export type RefusalReason =
  | "not_found"
  | "self_action"
  | "invalid_transition"
  | "email_taken"
  | "not_allowed"
  | "duplicate"
  | "invalid_target";
export type AdminResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: "invalid_input"; fieldErrors: FieldErrors }
  | { ok: false; reason: RefusalReason; message: string };

// Thrown inside a transaction to undo it and report why. With `fieldErrors`
// the answer is shown under the form fields instead of as one message.
export class Refused extends Error {
  constructor(
    readonly reason: RefusalReason,
    message: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
  }
}

export const refusalResult = (error: Refused): AdminResult<never> =>
  error.fieldErrors ? { ok: false, reason: "invalid_input", fieldErrors: error.fieldErrors } : { ok: false, reason: error.reason, message: error.message };

const ADMIN_LOCK_KEY = 8801; // any fixed number: all admin changes queue behind it

// `onDuplicate` says what to answer if the database reports a unique-value
// clash (for users: the email is taken). Without it, the error is passed on.
export async function runAsAdmin<T extends object>(
  actorId: number,
  work: (tx: Tx) => Promise<T>,
  onDuplicate?: { reason: RefusalReason; message: string },
): Promise<AdminResult<T>> {
  try {
    const value = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK_KEY})`;
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true } });
      if (actor?.role !== "ADMIN" || actor.status !== "ACTIVE") {
        throw new Refused("not_allowed", "Only an active administrator can do this.");
      }
      return work(tx);
    });
    return { ok: true, ...value };
  } catch (error) {
    if (error instanceof Refused) return refusalResult(error);
    if (onDuplicate && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, ...onDuplicate };
    }
    throw error;
  }
}

export const invalid = (error: z.ZodError): AdminResult<never> => ({
  ok: false,
  reason: "invalid_input",
  fieldErrors: z.flattenError(error).fieldErrors,
});
