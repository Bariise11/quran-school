import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { STATUS_RULES, getUserForAdmin, isStatusAction } from "@/lib/users/admin-users";
import { RoleBadge, StatusBadge } from "../../../../_components/status-badge";
import { AppShell, Card, PageHeader, linkQuiet } from "../../../../_components/app-shell";
import { StatusForm } from "../../status-form";

export const metadata: Metadata = { title: "Please confirm" };

// Only the actions that lock a person out need a confirmation page.
const CONFIRM = {
  suspend: {
    title: "Suspend this account?",
    effect: "They will be signed out of every device straight away and can not sign in until you reactivate the account.",
    button: "Suspend account",
    pending: "Suspending…",
  },
  remove: {
    title: "Remove this account?",
    effect: "They will be signed out of every device straight away and can not sign in. The record and its history are kept; you can reactivate the account later.",
    button: "Remove account",
    pending: "Removing…",
  },
  reject: {
    title: "Reject this sign-up?",
    effect: "They will not get an account and can not sign in. The request is kept in the Removed list.",
    button: "Reject sign-up",
    pending: "Rejecting…",
  },
} as const;

type Props = { params: Promise<{ id: string; action: string }> };

export default function ConfirmPage(props: Props) {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="min-h-dvh" />}>
      <Confirm {...props} />
    </Suspense>
  );
}

async function Confirm({ params }: Props) {
  const admin = await requireRole("ADMIN");
  const { id: rawId, action } = await params;
  if (!/^\d{1,9}$/.test(rawId) || !isStatusAction(action) || !(action in CONFIRM)) notFound();
  const text = CONFIRM[action as keyof typeof CONFIRM];
  const user = await getUserForAdmin(Number(rawId));
  if (!user) notFound();

  // Nothing to confirm if the account is no longer in a state this applies to.
  if (!(STATUS_RULES[action].from as readonly string[]).includes(user.status)) redirect(`/admin/users/${user.id}`);

  const blocked = user.id === admin.id ? "You can not suspend or remove your own account." : null;

  return (
    <AppShell role="ADMIN" current="/admin/users">
      <PageHeader title={text.title} />
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium break-words">{user.fullName}</p>
          <RoleBadge role={user.role} />
          <StatusBadge status={user.status} />
        </div>
        <p className="mt-1 text-sm break-all text-muted">{user.email}</p>

        {blocked ? (
          <>
            <p className="mt-5 text-muted">{blocked}</p>
            <Link href={`/admin/users/${user.id}`} className={`${linkQuiet} mt-5 w-full`}>
              Back
            </Link>
          </>
        ) : (
          <>
            <p className="mt-5">{text.effect}</p>
            <div className="mt-5 flex flex-col gap-4">
              <StatusForm userId={user.id} action={action} label={text.button} pendingLabel={text.pending} tone="danger" withReason />
              <Link href={`/admin/users/${user.id}`} className={`${linkQuiet} h-12 text-base`}>
                Cancel
              </Link>
            </div>
          </>
        )}
      </Card>
    </AppShell>
  );
}
