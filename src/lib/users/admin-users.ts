import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/auth/password";
import { adminCreateUserSchema, adminEditUserSchema, reasonSchema, text } from "./validation";

// What an administrator can do with user accounts. Every function:
//   - re-checks, inside the database transaction, that the actor is an ACTIVE
//     admin (the page or action has already checked; this is the second lock);
//   - takes one database lock first, so two admins acting at the same moment
//     are handled one after the other;
//   - writes its audit entry in the SAME transaction as the change.
//
// There is always at least one active administrator, and no separate "last
// admin" check is needed: only an ACTIVE admin can act (checked after the lock,
// so two admins suspending each other at once can not both succeed), and nobody
// can suspend or remove themselves. Whoever suspends another admin is therefore
// still an active admin. tests/admin-users.test.ts proves this, including with
// two admins acting at the same moment.

type Tx = Prisma.TransactionClient;

export type FieldErrors = Record<string, string[] | undefined>;
export type RefusalReason = "not_found" | "self_action" | "invalid_transition" | "email_taken" | "not_allowed";
export type AdminResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: "invalid_input"; fieldErrors: FieldErrors }
  | { ok: false; reason: RefusalReason; message: string };

// Thrown inside a transaction to undo it and report why.
class Refused extends Error {
  constructor(
    readonly reason: RefusalReason,
    message: string,
  ) {
    super(message);
  }
}

const ADMIN_LOCK_KEY = 8801; // any fixed number: all admin changes queue behind it

async function runAsAdmin<T extends object>(actorId: number, work: (tx: Tx) => Promise<T>): Promise<AdminResult<T>> {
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
    if (error instanceof Refused) return { ok: false, reason: error.reason, message: error.message };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, reason: "email_taken", message: "Another account already uses this email address." };
    }
    throw error;
  }
}

const invalid = (error: z.ZodError): AdminResult<never> => ({
  ok: false,
  reason: "invalid_input",
  fieldErrors: z.flattenError(error).fieldErrors,
});

// ---------- create ----------

export type CreateUserInput = {
  name: unknown;
  email: unknown;
  phone: unknown;
  role: unknown;
  password: unknown;
  confirmPassword: unknown;
};

// The admin adds a person directly. The account is ACTIVE at once (the admin
// is the approval) and the admin tells the person the password themselves.
export async function createUserByAdmin(actorId: number, input: CreateUserInput, ip: string | null = null, now: Date = new Date()): Promise<AdminResult<{ userId: number }>> {
  const parsed = adminCreateUserSchema.safeParse({
    name: text(input.name),
    email: text(input.email),
    phone: text(input.phone),
    role: text(input.role),
    password: text(input.password),
    confirmPassword: text(input.confirmPassword),
  });
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;
  const passwordHash = await hashPassword(data.password);

  return runAsAdmin(actorId, async (tx) => {
    const user = await tx.user.create({
      data: {
        fullName: data.name,
        email: data.email,
        phone: data.phone,
        role: data.role,
        passwordHash,
        status: "ACTIVE",
        statusChangedAt: now,
        statusChangedById: actorId,
      },
      select: { id: true },
    });
    await writeAudit(tx, { actorId, action: "USER_CREATED", entityType: "user", entityId: user.id, summary: `Created a ${data.role} account`, ip });
    return { userId: user.id };
  });
}

// ---------- edit details ----------

// Name, email and phone only. The ROLE can not be changed after creation: it
// would change what the person may see, and it would let a last admin be
// demoted past the last-admin rule. To change a role, make a new account.
export async function updateUserDetails(actorId: number, userId: number, input: { name: unknown; email: unknown; phone: unknown }, ip: string | null = null): Promise<AdminResult<{ changed: string[] }>> {
  const parsed = adminEditUserSchema.safeParse({ name: text(input.name), email: text(input.email), phone: text(input.phone) });
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;

  return runAsAdmin(actorId, async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true, phone: true } });
    if (!user) throw new Refused("not_found", "This account does not exist.");

    const changed = [data.name !== user.fullName && "name", data.email !== user.email && "email", data.phone !== user.phone && "phone"].filter((field): field is string => field !== false);
    if (changed.length === 0) return { changed };

    await tx.user.update({ where: { id: userId }, data: { fullName: data.name, email: data.email, phone: data.phone } });
    // Field NAMES only: the audit trail does not copy personal data.
    await writeAudit(tx, { actorId, action: "USER_UPDATED", entityType: "user", entityId: userId, summary: `Edited ${changed.join(", ")}`, details: { fields: changed }, ip });
    return { changed };
  });
}

// ---------- approve, reject, suspend, remove, reactivate ----------

type Rule = {
  from: readonly UserStatus[];
  to: UserStatus;
  needsReason: boolean;
  // true = the person loses access, so their sessions end and the last-admin and self rules apply
  locksOut: boolean;
  audit: string;
  summary: string;
};

export const STATUS_RULES = {
  approve: { from: ["PENDING"], to: "ACTIVE", needsReason: false, locksOut: false, audit: "USER_APPROVED", summary: "Approved a sign-up" },
  reject: { from: ["PENDING"], to: "REMOVED", needsReason: true, locksOut: true, audit: "USER_REJECTED", summary: "Rejected a sign-up" },
  suspend: { from: ["ACTIVE"], to: "SUSPENDED", needsReason: true, locksOut: true, audit: "USER_SUSPENDED", summary: "Suspended an account" },
  remove: { from: ["ACTIVE", "SUSPENDED"], to: "REMOVED", needsReason: true, locksOut: true, audit: "USER_REMOVED", summary: "Removed an account" },
  reactivate: { from: ["SUSPENDED", "REMOVED"], to: "ACTIVE", needsReason: false, locksOut: false, audit: "USER_REACTIVATED", summary: "Reactivated an account" },
} as const satisfies Record<string, Rule>;

export type StatusAction = keyof typeof STATUS_RULES;
export const isStatusAction = (value: unknown): value is StatusAction => typeof value === "string" && Object.hasOwn(STATUS_RULES, value);

const STATUS_WORDS: Record<UserStatus, string> = { PENDING: "waiting for approval", ACTIVE: "active", SUSPENDED: "suspended", REMOVED: "removed" };

// "Remove" means deactivate: the row and all history stay.
export async function changeUserStatus(actorId: number, userId: number, action: StatusAction, reasonInput: unknown, ip: string | null = null, now: Date = new Date()): Promise<AdminResult<{ status: UserStatus }>> {
  const rule: Rule = STATUS_RULES[action];

  let reason: string | null = null;
  if (rule.needsReason) {
    const parsed = reasonSchema.safeParse(text(reasonInput));
    if (!parsed.success) return { ok: false, reason: "invalid_input", fieldErrors: { reason: z.flattenError(parsed.error).formErrors } };
    reason = parsed.data;
  }

  return runAsAdmin(actorId, async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
    if (!user) throw new Refused("not_found", "This account does not exist.");

    if (!rule.from.includes(user.status)) {
      throw new Refused("invalid_transition", `This account is ${STATUS_WORDS[user.status]}, so this action does not apply.`);
    }
    if (rule.locksOut && userId === actorId) {
      throw new Refused("self_action", "You can not suspend or remove your own account.");
    }

    await tx.user.update({
      where: { id: userId },
      data: { status: rule.to, statusReason: reason, statusChangedAt: now, statusChangedById: actorId },
    });
    // Access ends at once: every signed-in browser of this person is signed out.
    if (rule.locksOut) await tx.session.deleteMany({ where: { userId } });

    await writeAudit(tx, {
      actorId,
      action: rule.audit,
      entityType: "user",
      entityId: userId,
      summary: `${rule.summary} (${user.role})`,
      details: { from: user.status, to: rule.to, ...(reason ? { reason } : {}) },
      ip,
    });
    return { status: rule.to };
  });
}

// ---------- reading (the admin pages call requireRole("ADMIN") first) ----------

export type UserRow = { id: number; fullName: string; email: string; phone: string | null; role: Role; status: UserStatus; createdAt: Date };

const ROW = { id: true, fullName: true, email: true, phone: true, role: true, status: true, createdAt: true } as const;
export const LIST_LIMIT = 200;

export async function listUsers(status: UserStatus): Promise<UserRow[]> {
  return prisma.user.findMany({ where: { status }, select: ROW, orderBy: [{ createdAt: status === "PENDING" ? "asc" : "desc" }, { id: "asc" }], take: LIST_LIMIT });
}

export async function countUsersByStatus(): Promise<Record<UserStatus, number>> {
  const counts: Record<UserStatus, number> = { PENDING: 0, ACTIVE: 0, SUSPENDED: 0, REMOVED: 0 };
  for (const row of await prisma.user.groupBy({ by: ["status"], _count: { _all: true } })) counts[row.status] = row._count._all;
  return counts;
}

export async function getUserForAdmin(id: number) {
  return prisma.user.findUnique({
    where: { id },
    select: { ...ROW, statusReason: true, statusChangedAt: true, statusChangedBy: { select: { fullName: true } } },
  });
}
