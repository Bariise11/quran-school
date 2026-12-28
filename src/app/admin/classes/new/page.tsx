import type { Metadata } from "next";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { AppShell, Card, PageHeader } from "../../../_components/app-shell";
import { BackLink, Loading } from "../../../_components/page-bits";
import { ClassNameForm } from "../class-forms";

export const metadata: Metadata = { title: "Add a class" };

export default function NewClassPage() {
  return (
    <Suspense fallback={<Loading />}>
      <NewClass />
    </Suspense>
  );
}

async function NewClass() {
  await requireRole("ADMIN");
  return (
    <AppShell role="ADMIN" current="/admin/classes">
      <BackLink href="/admin/classes">All classes</BackLink>
      <PageHeader title="Add a class" intro="You choose the teachers after the class is created." />
      <Card>
        <ClassNameForm />
      </Card>
    </AppShell>
  );
}
