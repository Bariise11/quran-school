import type { Prisma } from "@/generated/prisma/client";

// Writes one line of the audit trail. Pass the SAME transaction client (`tx`)
// that makes the change, so the change and its log entry succeed or fail
// together: an admin action can never happen without being recorded.
//
// Keep `summary` short and free of personal data (no names, emails, phones).
// IDs and field NAMES belong in `details`; the audit table is append-only.
export type AuditEntry = {
  actorId: number | null; // null = nobody was signed in (a public sign-up)
  action: string; // e.g. USER_SUSPENDED
  entityType: string; // e.g. "user"
  entityId?: number | string | null;
  summary: string;
  details?: Prisma.InputJsonValue;
  ip?: string | null;
};

export async function writeAudit(db: Pick<Prisma.TransactionClient, "auditLog">, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId == null ? null : String(entry.entityId),
      summary: entry.summary,
      details: entry.details,
      ipAddress: entry.ip ?? null,
    },
  });
}
