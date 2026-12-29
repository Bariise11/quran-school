import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { countsFor } from "@/lib/school/access";
import { AppShell } from "../_components/app-shell";
import { Loading } from "../_components/page-bits";
import { ROLE_LABELS } from "../_components/status-badge";
import { AdminDashboard } from "./admin-dashboard";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    // Finding out who is logged in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <Dashboard />
    </Suspense>
  );
}

async function Dashboard() {
  // Sends visitors who are not logged in to /login.
  const user = await requireUser();

  // The administrator has their own, wide dashboard.
  if (user.role === "ADMIN") {
    return (
      <AppShell role="ADMIN" current="/dashboard" wide>
        <AdminDashboard user={user} />
      </AppShell>
    );
  }

  // Classes and students are counted inside the person's own scope.
  const school = await countsFor(user);

  return (
    <AppShell role={user.role} current="/dashboard">
      <section aria-labelledby="welcome-heading" className="relative overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-10">
        {/* a thin gold line along the top of the card */}
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold via-gold/60 to-transparent" />

        <span className="inline-flex items-center rounded-full bg-pill px-3 py-1 text-sm font-medium text-pill-text">{ROLE_LABELS[user.role]}</span>
        <h1 id="welcome-heading" className="mt-4 font-heading text-3xl font-semibold tracking-tight break-words sm:text-4xl">
          Welcome, {user.fullName}
        </h1>
        <p className="mt-2 text-muted">You are signed in.</p>

        <dl className="mt-8 border-t border-line pt-6">
          <dt className="text-sm text-muted">Email</dt>
          <dd className="mt-1 text-lg font-medium break-all">{user.email}</dd>
        </dl>
      </section>

      <div className="mt-6 flex flex-col gap-6">
        {user.role === "TEACHER" ? (
          <DashboardCard
            id="classes-heading"
            title="My classes"
            href="/teacher/classes"
            action="Open my classes"
            text={school.classes === 0 ? "You are not assigned to a class yet." : `You teach ${school.classes} ${school.classes === 1 ? "class" : "classes"} with ${school.students} ${school.students === 1 ? "student" : "students"}.`}
          />
        ) : (
          <DashboardCard
            id="children-heading"
            title="My children"
            href="/parent/children"
            action="Open my children"
            text={school.students === 0 ? "No child is linked to your account yet." : `${school.students} ${school.students === 1 ? "child is" : "children are"} linked to your account.`}
          />
        )}
      </div>
    </AppShell>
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
