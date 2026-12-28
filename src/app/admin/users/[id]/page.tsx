import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getUserForAdmin } from "@/lib/users/admin-users";
import { Notice } from "../../../_components/form-ui";
import { RoleBadge, StatusBadge } from "../../../_components/status-badge";
import { AppShell, Card, linkDanger, linkQuiet } from "../../../_components/app-shell";
import { EditUserForm } from "../edit-user-form";
import { DONE_MESSAGES, isDoneKey } from "../form-state";
import { StatusForm } from "../status-form";

export const metadata: Metadata = { title: "User" };

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function UserPage(props: Props) {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="min-h-dvh" />}>
      <User {...props} />
    </Suspense>
  );
}

async function User({ params, searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const { id: rawId } = await params;
  if (!/^\d{1,9}$/.test(rawId)) notFound();
  const user = await getUserForAdmin(Number(rawId));
  if (!user) notFound();

  const { done: doneKey } = await searchParams;
  const done = isDoneKey(doneKey) ? DONE_MESSAGES[doneKey] : null;
  const isSelf = user.id === admin.id;

  return (
    <AppShell role="ADMIN" current="/admin/users">
      <p className="mb-4 text-sm">
        <Link href="/admin/users" className="font-medium underline underline-offset-4">
          ← All users
        </Link>
      </p>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{user.fullName}</h1>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <RoleBadge role={user.role} />
            <StatusBadge status={user.status} />
            {isSelf ? <span className="text-sm text-muted">This is you.</span> : null}
          </div>
          <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Created</dt>
              <dd className="mt-0.5">{dateTime.format(user.createdAt)} UTC</dd>
            </div>
            {user.statusChangedAt ? (
              <div>
                <dt className="text-muted">Status last changed</dt>
                <dd className="mt-0.5">
                  {dateTime.format(user.statusChangedAt)} UTC{user.statusChangedBy ? ` by ${user.statusChangedBy.fullName}` : ""}
                </dd>
              </div>
            ) : null}
            {user.statusReason ? (
              <div className="sm:col-span-2">
                <dt className="text-muted">Reason</dt>
                <dd className="mt-0.5 break-words whitespace-pre-wrap">{user.statusReason}</dd>
              </div>
            ) : null}
          </dl>
        </Card>

        <Card title="Details">
          <EditUserForm userId={user.id} name={user.fullName} email={user.email} phone={user.phone ?? ""} />
        </Card>

        <Card title="Access">
          <Access user={user} isSelf={isSelf} />
        </Card>
      </div>
    </AppShell>
  );
}

function Access({ user, isSelf }: { user: NonNullable<Awaited<ReturnType<typeof getUserForAdmin>>>; isSelf: boolean }) {
  const blocked = isSelf ? "You can not suspend or remove your own account." : null;

  return (
    <div className="flex flex-col gap-4">
      {user.status === "PENDING" ? (
        <>
          <p className="text-muted">This person asked for an account and can not sign in until you approve it.</p>
          <StatusForm userId={user.id} action="approve" label="Approve" pendingLabel="Approving…" />
          <Link href={`/admin/users/${user.id}/reject`} className={`${linkDanger} h-12 text-base`}>
            Reject…
          </Link>
        </>
      ) : null}

      {user.status === "ACTIVE" ? (
        blocked ? (
          <p className="text-muted">{blocked}</p>
        ) : (
          <>
            <p className="text-muted">This person can sign in. Suspending or removing ends their sessions at once.</p>
            <div className="flex flex-wrap gap-3">
              <Link href={`/admin/users/${user.id}/suspend`} className={`${linkQuiet} flex-1`}>
                Suspend…
              </Link>
              <Link href={`/admin/users/${user.id}/remove`} className={`${linkDanger} flex-1`}>
                Remove…
              </Link>
            </div>
          </>
        )
      ) : null}

      {user.status === "SUSPENDED" ? (
        <>
          <p className="text-muted">This account is suspended. The person can not sign in.</p>
          <StatusForm userId={user.id} action="reactivate" label="Reactivate" pendingLabel="Reactivating…" />
          <Link href={`/admin/users/${user.id}/remove`} className={`${linkDanger} h-12 text-base`}>
            Remove…
          </Link>
        </>
      ) : null}

      {user.status === "REMOVED" ? (
        <>
          <p className="text-muted">This account is removed. The record and its history are kept, but the person can not sign in.</p>
          <StatusForm userId={user.id} action="reactivate" label="Reactivate" pendingLabel="Reactivating…" />
        </>
      ) : null}
    </div>
  );
}
