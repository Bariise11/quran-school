import type { Role, UserStatus } from "@/generated/prisma/enums";

export const ROLE_LABELS: Record<Role, string> = { ADMIN: "Administrator", TEACHER: "Teacher", PARENT: "Parent" };

const STATUS: Record<UserStatus, { label: string; style: string }> = {
  PENDING: { label: "Waiting for approval", style: "bg-pill text-pill-text" },
  ACTIVE: { label: "Active", style: "bg-brand text-brand-foreground" },
  SUSPENDED: { label: "Suspended", style: "bg-danger-bg text-danger border border-danger-line" },
  REMOVED: { label: "Removed", style: "border border-field text-muted" },
};

const base = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

export function StatusBadge({ status }: { status: UserStatus }) {
  return <span className={`${base} ${STATUS[status].style}`}>{STATUS[status].label}</span>;
}

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`${base} border border-line bg-surface text-foreground`}>{ROLE_LABELS[role]}</span>;
}
