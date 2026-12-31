import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/dal";
import { LIST_LIMIT, USER_SEARCH_MAX, countUsersByStatus, listUsers } from "@/lib/users/admin-users";
import { Notice, inputClass } from "../../_components/form-ui";
import { ROLE_LABELS, RoleBadge, StatusBadge } from "../../_components/status-badge";
import { AppShell, PageHeader, linkDanger, linkPrimary, linkQuiet } from "../../_components/app-shell";
import { DONE_MESSAGES, isDoneKey } from "./form-state";
import { StatusForm } from "./status-form";

export const metadata: Metadata = { title: "Users" };

const TABS: { status: UserStatus; param: string; label: string; empty: string }[] = [
  { status: "PENDING", param: "pending", label: "Waiting", empty: "No sign-up requests are waiting." },
  { status: "ACTIVE", param: "active", label: "Active", empty: "No active accounts." },
  { status: "SUSPENDED", param: "suspended", label: "Suspended", empty: "No suspended accounts." },
  { status: "REMOVED", param: "removed", label: "Removed", empty: "No removed accounts." },
];
const ROLES = Object.keys(ROLE_LABELS) as Role[];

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
  const search = (typeof query.q === "string" ? query.q : "").trim().slice(0, USER_SEARCH_MAX);
  const role = ROLES.find((r) => r === query.role);
  const filtered = search !== "" || role !== undefined;
  const [counts, users] = await Promise.all([countUsersByStatus(), listUsers(tab.status, { search, role })]);

  return (
    <AppShell role="ADMIN" current="/admin/users" wide>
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

      <nav aria-label="Account status" className="mb-4">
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

      {/* A plain GET form: it works without JavaScript and keeps the address shareable. */}
      <form method="get" role="search" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
        <input type="hidden" name="status" value={tab.param} />
        <div className="min-w-56 flex-[2]">
          <label htmlFor="q" className="mb-1.5 block text-sm font-medium">
            Search by name or email
          </label>
          <input id="q" name="q" type="search" defaultValue={search} maxLength={USER_SEARCH_MAX} placeholder="Type a name or an email" className={inputClass(false)} />
        </div>
        <div className="min-w-40 flex-1">
          <label htmlFor="role" className="mb-1.5 block text-sm font-medium">
            Role
          </label>
          <select id="role" name="role" defaultValue={role ?? ""} className={inputClass(false)}>
            <option value="">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={`${linkQuiet} h-12`}>
          Show
        </button>
        {filtered ? (
          <Link href={`/admin/users?status=${tab.param}`} className="flex h-12 items-center px-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            Clear
          </Link>
        ) : null}
      </form>

      {users.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center text-muted">{filtered ? "No account matches. Try a shorter name, or clear the filters." : tab.empty}</p>
      ) : (
        <>
          {/* a table on a wide screen, cards on a phone */}
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Email</th>
                  <th scope="col" className="px-4 py-3 font-medium">Role</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 font-medium">Requested</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.map((user) => (
                  <tr key={user.id} className="align-middle hover:bg-background">
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      <Link href={`/admin/users/${user.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                        {user.fullName}
                      </Link>
                    </th>
                    <td className="px-4 py-3 break-all text-muted">{user.email}</td>
                    <td className="px-4 py-3">
                      <RoleBadge role={user.role} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={user.status} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">{date.format(user.createdAt)}</td>
                    <td className="px-4 py-3">
                      {user.status === "PENDING" ? (
                        <div className="flex items-start justify-end gap-2">
                          <div className="w-28">
                            <StatusForm userId={user.id} action="approve" label="Approve" pendingLabel="Approving…" returnTo="queue" small />
                          </div>
                          <Link href={`/admin/users/${user.id}/reject`} className={`${linkDanger} w-28`}>
                            Reject…
                          </Link>
                        </div>
                      ) : (
                        <div className="text-right">
                          <Link href={`/admin/users/${user.id}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                            Manage<span className="sr-only"> {user.fullName}</span>
                          </Link>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {users.map((user) => (
              <li key={user.id} className="rounded-xl border border-line bg-surface">
                <Link href={`/admin/users/${user.id}`} className="block rounded-xl p-4 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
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
                  <div className="flex flex-wrap items-start gap-3 border-t border-line p-4">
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
        </>
      )}
      {!filtered && counts[tab.status] > LIST_LIMIT ? <p className="mt-4 text-center text-sm text-muted">Showing the first {LIST_LIMIT} of {counts[tab.status]}. Use the search to find the others.</p> : null}
      {filtered && users.length === LIST_LIMIT ? <p className="mt-4 text-center text-sm text-muted">Showing the first {LIST_LIMIT} matches. Type more of the name to narrow the list.</p> : null}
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
