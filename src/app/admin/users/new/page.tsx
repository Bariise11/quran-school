import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { AdminShell, Card, PageHeader } from "../../_components/admin-shell";
import { CreateUserForm } from "../create-user-form";

export const metadata: Metadata = { title: "Add a user" };

export default function NewUserPage() {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading" className="min-h-dvh" />}>
      <NewUser />
    </Suspense>
  );
}

async function NewUser() {
  await requireRole("ADMIN");
  return (
    <AdminShell current="/admin/users">
      <PageHeader title="Add a user" intro="The account is active as soon as you create it." />
      <Card>
        <CreateUserForm />
      </Card>
      <p className="mt-5 text-center text-sm">
        <Link href="/admin/users" className="font-medium underline underline-offset-4">
          Back to users
        </Link>
      </p>
    </AdminShell>
  );
}
