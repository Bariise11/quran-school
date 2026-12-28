import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { UserStatus } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/dal";
import { LIST_LIMIT, countUsersByStatus, listUsers } from "@/lib/users/admin-users";
import { Notice } from "../../_components/form-ui";
import { RoleBadge, StatusBadge } from "../../_components/status-badge";
import { AppShell, PageHeader, linkDanger, linkPrimary } from "../../_components/app-shell";
import { DONE_MESSAGES, isDoneKey } from "./form-state";
import { StatusForm } from "./status-form";

export const metadata: Metadata = { title: "Users" };

const TABS: { status: UserStatus; param: string; label: string; empty: string }[] = [
  { status: "PENDING", param: "pending", label: "Waiting", empty: "No sign-up requests are waiting." },
  { status: "ACTIVE", param: "active", label: "Active", empty: "No active accounts." },
  { status: "SUSPENDED", param: "suspended", label: "Suspended", empty: "No suspended accounts." },
  { status: "REMOVED", param: "removed", label: "Removed", empty: "No removed accounts." },
];

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export default function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Placeholder />}>
      <Users searchParams={searchParams} />
    </Suspense>
  );
}

async function Users({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole("ADMIN");
  const query = await searchParams;
  const tab = TABS.find((t) => t.param === query.status) ?? TABS[0];
  const done = isDoneKey(query.done) ? DONE_MESSAGES[query.done] : null;
  const [counts, users] = await Promise.all([countUsersByStatus(), listUsers(tab.status)]);

  return (
    <AppShell role="ADMIN" current="/admin/users">
      <PageHeader
        title="Users"
        intro="Approve sign-ups, and add, edit, suspend or remove accounts."
        action={
          <Link href="/admin/users/new" className={linkPrimary}>
            Add a user
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <nav aria-label="Account status" className="mb-5">
        <ul className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <li key={t.param}>
              <Link
                href={`/admin/users?status=${t.param}`}
                aria-current={t.status === tab.status ? "page" : undefined}
                className={`flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${t.status === tab.status ? "border-primary bg-primary text-primary-foreground" : "border-field bg-surface hover:bg-line/50"}`}
              >
                {t.label}
                <span className="tabular-nums opacity-80">{counts[t.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {users.length === 0 ? (
        <p className="rounded-3xl border border-line bg-surface p-8 text-center text-muted">{tab.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {users.map((user) => (
            <li key={user.id} className="rounded-2xl border border-line bg-surface shadow-sm">
              <Link href={`/admin/users/${user.id}`} className="block rounded-2xl p-4 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{user.fullName}</span>
                  <RoleBadge role={user.role} />
                  <StatusBadge status={user.status} />
                </div>
                <p className="mt-1 text-sm break-all text-muted">{user.email}</p>
                <p className="mt-0.5 text-sm text-muted">
                  {user.phone ? `${user.phone} · ` : ""}
                  Requested {date.format(user.createdAt)}
                </p>
              </Link>
              {user.status === "PENDING" ? (
                <div className="flex flex-wrap items-start gap-3 border-t border-line p-4 sm:px-5">
                  <div className="min-w-32 flex-1">
                    <StatusForm userId={user.id} action="approve" label="Approve" pendingLabel="Approving…" returnTo="queue" small />
                  </div>
                  <Link href={`/admin/users/${user.id}/reject`} className={`${linkDanger} min-w-32 flex-1`}>
                    Reject…
                  </Link>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {counts[tab.status] > LIST_LIMIT ? <p className="mt-4 text-center text-sm text-muted">Showing the first {LIST_LIMIT} of {counts[tab.status]}.</p> : null}
    </AppShell>
  );
}

function Placeholder() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-dvh flex-1 flex-col">
      <div className="h-16 bg-brand" />
      <div className="mx-auto w-full max-w-3xl animate-pulse px-4 py-10 sm:px-6">
        <div className="h-9 w-40 rounded-lg bg-line" />
        <div className="mt-8 h-24 rounded-2xl bg-line" />
        <div className="mt-3 h-24 rounded-2xl bg-line" />
      </div>
    </div>
  );
}
