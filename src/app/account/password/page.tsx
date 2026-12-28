import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { AppShell, Card, PageHeader } from "../../_components/app-shell";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Change password" };

export default function PasswordPage() {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<div role="status" aria-label="Loading" className="min-h-dvh" />}>
      <Password />
    </Suspense>
  );
}

async function Password() {
  const user = await requireUser();

  return (
    <AppShell role={user.role}>
      <p className="mb-4 text-sm">
        <Link href="/dashboard" className="font-medium underline underline-offset-4">
          ← Dashboard
        </Link>
      </p>
      <PageHeader title="Change password" intro="You will stay signed in here. Every other device is signed out." />
      <Card>
        <PasswordForm />
      </Card>
    </AppShell>
  );
}
