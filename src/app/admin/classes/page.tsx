import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { AppShell, PageHeader, linkPrimary } from "../../_components/app-shell";
import { Notice } from "../../_components/form-ui";
import { Badge, Loading, studentCount, teachersSummary } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";

export const metadata: Metadata = { title: "Classes" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ClassesPage(props: Props) {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <Classes {...props} />
    </Suspense>
  );
}

async function Classes({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;
  const classes = await listClassesFor(admin);

  return (
    <AppShell role="ADMIN" current="/admin/classes">
      <PageHeader
        title="Classes"
        intro="Create classes and choose who teaches each one."
        action={
          <Link href="/admin/classes/new" className={linkPrimary}>
            Add a class
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      {classes.length === 0 ? (
        <p className="rounded-3xl border border-line bg-surface p-8 text-center text-muted">No classes yet. Add the first one.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {classes.map((item) => (
            <li key={item.id} className="rounded-2xl border border-line bg-surface shadow-sm">
              <Link href={`/admin/classes/${item.id}`} className="block rounded-2xl p-4 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{item.name}</span>
                  {item.isActive ? null : <Badge tone="grey">Not active</Badge>}
                </div>
                <p className="mt-1 text-sm text-muted">{teachersSummary(item.teachers)}</p>
                <p className="mt-0.5 text-sm text-muted">{studentCount(item._count.students)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
