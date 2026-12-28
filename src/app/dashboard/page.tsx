import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { countsFor } from "@/lib/school/access";
import { countUsersByStatus } from "@/lib/users/admin-users";
import { AccountActions } from "../_components/account-actions";
import { DataCredit } from "../_components/data-credit";
import { ROLE_LABELS } from "../_components/status-badge";
import { TopBar } from "../_components/top-bar";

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
  // Classes and students are counted inside the person's own scope.
  const school = await countsFor(user);

  return (
    <div className="flex min-h-dvh flex-1 flex-col">
      <TopBar>
        <AccountActions />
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

          <div className="mt-6 flex flex-col gap-6">
            {counts ? (
              <DashboardCard
                id="users-heading"
                title="Users"
                href="/admin/users"
                action="Manage users"
                text={`${
                  counts.PENDING === 0
                    ? "No sign-up requests are waiting."
                    : `${counts.PENDING} sign-up ${counts.PENDING === 1 ? "request is" : "requests are"} waiting for approval.`
                } ${counts.ACTIVE} active ${counts.ACTIVE === 1 ? "account" : "accounts"}.`}
              />
            ) : null}
            {user.role === "ADMIN" ? (
              <>
                <DashboardCard id="classes-heading" title="Classes" href="/admin/classes" action="Manage classes" text={`${school.classes} active ${school.classes === 1 ? "class" : "classes"}.`} />
                <DashboardCard id="students-heading" title="Students" href="/admin/students" action="Manage students" text={`${school.students} ${school.students === 1 ? "student" : "students"} at the school.`} />
              </>
            ) : null}
            {user.role === "TEACHER" ? (
              <DashboardCard
                id="classes-heading"
                title="My classes"
                href="/teacher/classes"
                action="Open my classes"
                text={school.classes === 0 ? "You are not assigned to a class yet." : `You teach ${school.classes} ${school.classes === 1 ? "class" : "classes"} with ${school.students} ${school.students === 1 ? "student" : "students"}.`}
              />
            ) : null}
            {user.role === "PARENT" ? (
              <DashboardCard
                id="children-heading"
                title="My children"
                href="/parent/children"
                action="Open my children"
                text={school.students === 0 ? "No child is linked to your account yet." : `${school.students} ${school.students === 1 ? "child is" : "children are"} linked to your account.`}
              />
            ) : null}
          </div>
        </div>
      </main>

      <footer className="px-4 pb-6 text-center sm:px-6">
        <DataCredit />
      </footer>
    </div>
  );
}

function DashboardCard({ id, title, text, href, action }: { id: string; title: string; text: string; href: string; action: string }) {
  return (
    <section aria-labelledby={id} className="rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-8">
      <h2 id={id} className="font-heading text-xl font-semibold">
        {title}
      </h2>
      <p className="mt-2 text-muted">{text}</p>
      <Link
        href={href}
        className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {action}
      </Link>
    </section>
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
