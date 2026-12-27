import type { Metadata } from "next";
import { Suspense } from "react";
import type { Role } from "@/generated/prisma/enums";
import { requireUser } from "@/lib/dal";
import { logoutAction } from "./actions";
import { LogoutButton } from "./logout-button";

export const metadata: Metadata = { title: "Dashboard" };

const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Administrator",
  TEACHER: "Teacher",
  PARENT: "Parent",
};

export default function DashboardPage() {
  return (
    <main className="flex flex-1 justify-center px-4 py-10">
      <div className="w-full max-w-md">
        {/* Finding out who is logged in reads the cookie, so it sits behind Suspense. */}
        <Suspense fallback={<DashboardPlaceholder />}>
          <Dashboard />
        </Suspense>
      </div>
    </main>
  );
}

async function Dashboard() {
  // Sends visitors who are not logged in to /login.
  const user = await requireUser();

  return (
    <>
      <p className="text-sm text-foreground/70">Quran School</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">
        Welcome, {user.fullName}
      </h1>

      <dl className="mt-6 divide-y divide-foreground/15 rounded-2xl border border-foreground/15">
        <div className="flex justify-between gap-4 p-4">
          <dt className="text-foreground/70">Role</dt>
          <dd className="font-medium">{ROLE_LABELS[user.role]}</dd>
        </div>
        <div className="flex justify-between gap-4 p-4">
          <dt className="text-foreground/70">Email</dt>
          <dd className="text-right font-medium break-all">{user.email}</dd>
        </div>
      </dl>

      <form action={logoutAction} className="mt-6">
        <LogoutButton />
      </form>
    </>
  );
}

function DashboardPlaceholder() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse">
      <div className="h-4 w-24 rounded bg-foreground/10" />
      <div className="mt-3 h-8 w-3/4 rounded bg-foreground/10" />
      <div className="mt-6 h-28 rounded-2xl bg-foreground/10" />
      <div className="mt-6 h-12 rounded-lg bg-foreground/10" />
    </div>
  );
}
