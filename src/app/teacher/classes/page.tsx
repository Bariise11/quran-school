import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { AppShell, PageHeader } from "../../_components/app-shell";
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
    <AppShell role="TEACHER" current="/teacher/classes">
      <PageHeader title="My classes" intro="The classes you teach." />
      {classes.length === 0 ? (
        <p className="rounded-3xl border border-line bg-surface p-8 text-center text-muted">You are not assigned to a class yet. The school administrator assigns classes.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {classes.map((item) => (
            <li key={item.id} className="rounded-2xl border border-line bg-surface shadow-sm">
              <Link href={`/teacher/classes/${item.id}`} className="block rounded-2xl p-4 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
                <span className="font-medium break-words">{item.name}</span>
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
