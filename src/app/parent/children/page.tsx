import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listStudentsFor } from "@/lib/school/access";
import { getChildProgress } from "@/lib/school/parent-view";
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
  // The same numbers the child's own page shows, read through the parent-only function.
  const progress = await Promise.all(children.map((child) => getChildProgress(parent, child.id)));

  return (
    <AppShell role="PARENT" current="/parent/children" wide>
      <PageHeader title="My children" intro="The children linked to your account." />
      {children.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center text-muted">No child is linked to your account yet. The school administrator links your children after you ask.</p>
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {children.map((child, i) => {
              const p = progress[i];
              const percent = p ? Math.round((p.pagesMemorized / p.totalPages) * 100) : 0;
              return (
                <li key={child.id} className="rounded-xl border border-line bg-surface shadow-sm">
                  <Link href={`/students/${child.id}`} className="block rounded-xl p-5 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-semibold break-words">{child.fullName}</span>
                      {child.isActive ? null : <Badge tone="grey">Left{child.leftOn ? ` on ${formatDate(child.leftOn)}` : ""}</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-muted">{child.class?.name ?? "No class yet"}</p>
                    {p ? (
                      <div className="mt-4">
                        <div className="flex items-baseline justify-between text-sm">
                          <span className="text-muted">Pages memorized</span>
                          <span className="font-medium tabular-nums">
                            {p.pagesMemorized} of {p.totalPages}
                          </span>
                        </div>
                        <div role="img" aria-label={`${p.pagesMemorized} of ${p.totalPages} pages memorized`} className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-line">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${p.pagesMemorized === 0 ? 0 : Math.max(percent, 2)}%` }} />
                        </div>
                        <p className="mt-2 text-sm text-muted">{p.current ? `Now at ${p.current.surahName}, ayah ${p.current.ayah}` : "No lesson has been recorded yet"}</p>
                      </div>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </AppShell>
  );
}
