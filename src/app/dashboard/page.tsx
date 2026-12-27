import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { countUsersByStatus } from "@/lib/users/admin-users";
import { DataCredit } from "../_components/data-credit";
import { ROLE_LABELS } from "../_components/status-badge";
import { TopBar } from "../_components/top-bar";
import { logoutAction } from "./actions";
import { LogoutButton } from "./logout-button";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    // Finding out who is logged in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<DashboardPlaceholder />}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  // Sends visitors who are not logged in to /login.
  const user = await requireUser();
  // Real numbers from the database, only for an administrator.
  const counts = user.role === "ADMIN" ? await countUsersByStatus() : null;

  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <TopBar>
        <form action={logoutAction}>
          <LogoutButton />
        </form>
      </TopBar>

      <main className="flex-1 px-4 py-8 sm:px-6 sm:py-14">
        <div className="mx-auto w-full max-w-3xl">
          <section
            aria-labelledby="welcome-heading"
            className="relative overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-10"
          >
            {/* a thin gold line along the top of the card */}
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold via-gold/60 to-transparent" />

            <span className="inline-flex items-center rounded-full bg-pill px-3 py-1 text-sm font-medium text-pill-text">
              {ROLE_LABELS[user.role]}
            </span>
            <h1
              id="welcome-heading"
              className="mt-4 font-heading text-3xl font-semibold tracking-tight break-words sm:text-4xl"
            >
              Welcome, {user.fullName}
            </h1>
            <p className="mt-2 text-muted">You are signed in.</p>

            <dl className="mt-8 border-t border-line pt-6">
              <dt className="text-sm text-muted">Email</dt>
              <dd className="mt-1 text-lg font-medium break-all">{user.email}</dd>
            </dl>
          </section>

          {counts ? (
            <section aria-labelledby="users-heading" className="mt-6 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-8">
              <h2 id="users-heading" className="font-heading text-xl font-semibold">
                Users
              </h2>
              <p className="mt-2 text-muted">
                {counts.PENDING === 0
                  ? "No sign-up requests are waiting."
                  : `${counts.PENDING} sign-up ${counts.PENDING === 1 ? "request is" : "requests are"} waiting for approval.`}{" "}
                {counts.ACTIVE} active {counts.ACTIVE === 1 ? "account" : "accounts"}.
              </p>
              <Link
                href="/admin/users"
                className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Manage users
              </Link>
            </section>
          ) : null}
        </div>
      </main>

      <footer className="px-4 pb-6 text-center sm:px-6">
        <DataCredit />
      </footer>
    </div>
  );
}

function DashboardPlaceholder() {
  return (
    <div role="status" aria-label="Loading" className="flex min-h-dvh flex-1 flex-col">
      <TopBar />
      <div className="flex-1 px-4 py-8 sm:px-6 sm:py-14">
        <div className="mx-auto w-full max-w-3xl animate-pulse rounded-3xl border border-line bg-surface p-6 sm:p-10">
          <div className="h-7 w-28 rounded-full bg-line" />
          <div className="mt-5 h-9 w-3/4 rounded-lg bg-line" />
          <div className="mt-3 h-5 w-40 rounded bg-line" />
          <div className="mt-10 h-14 w-2/3 rounded-lg bg-line" />
        </div>
      </div>
    </div>
  );
}
