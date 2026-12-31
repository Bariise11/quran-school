import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { AppShell, PageHeader } from "../../_components/app-shell";
import { BookIcon } from "../../_components/icons";
import { Loading, studentCount, teachersSummary } from "../../_components/page-bits";

export const metadata: Metadata = { title: "My classes" };

export default function TeacherClassesPage() {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <TeacherClasses />
    </Suspense>
  );
}

async function TeacherClasses() {
  const teacher = await requireRole("TEACHER");
  // Only the classes this teacher is assigned to (see src/lib/school/access.ts).
  const classes = await listClassesFor(teacher);

  return (
    <AppShell role="TEACHER" current="/teacher/classes" wide>
      <PageHeader title="My classes" intro="The classes you teach." />
      {classes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center text-muted">You are not assigned to a class yet. The school administrator assigns classes.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {classes.map((item) => (
            <li key={item.id} className="rounded-xl border border-line bg-surface shadow-sm">
              <Link href={`/teacher/classes/${item.id}`} className="block rounded-xl p-5 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
                <span className="flex items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-pill text-pill-text">
                    <BookIcon className="size-5" />
                  </span>
                  <span className="text-lg font-semibold break-words">{item.name}</span>
                </span>
                <p className="mt-3 text-sm text-muted">{teachersSummary(item.teachers)}</p>
                <p className="mt-1 text-sm font-medium">{studentCount(item._count.students)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
