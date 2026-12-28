import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listStudentsFor } from "@/lib/school/access";
import { AppShell, PageHeader } from "../../_components/app-shell";
import { Badge, Loading, formatDate } from "../../_components/page-bits";

export const metadata: Metadata = { title: "My children" };

export default function ParentChildrenPage() {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <ParentChildren />
    </Suspense>
  );
}

async function ParentChildren() {
  const parent = await requireRole("PARENT");
  // Only the children linked to this parent (see src/lib/school/access.ts).
  const children = await listStudentsFor(parent);

  return (
    <AppShell role="PARENT" current="/parent/children">
      <PageHeader title="My children" intro="The children linked to your account." />
      {children.length === 0 ? (
        <p className="rounded-3xl border border-line bg-surface p-8 text-center text-muted">No child is linked to your account yet. The school administrator links your children after you ask.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {children.map((child) => (
            <li key={child.id} className="rounded-2xl border border-line bg-surface shadow-sm">
              <Link href={`/students/${child.id}`} className="block rounded-2xl p-4 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{child.fullName}</span>
                  {child.isActive ? null : <Badge tone="grey">Left{child.leftOn ? ` on ${formatDate(child.leftOn)}` : ""}</Badge>}
                </div>
                <p className="mt-1 text-sm text-muted">{child.class.name}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
