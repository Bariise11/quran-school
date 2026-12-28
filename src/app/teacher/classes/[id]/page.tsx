import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getClassFor } from "@/lib/school/access";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card } from "../../../_components/app-shell";
import { BackLink, Loading, TEACHER_ROLE_LABELS, studentCount } from "../../../_components/page-bits";

export const metadata: Metadata = { title: "Class" };

type Props = { params: Promise<{ id: string }> };

export default function TeacherClassPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <TeacherClass {...props} />
    </Suspense>
  );
}

async function TeacherClass({ params }: Props) {
  const teacher = await requireRole("TEACHER");
  const classId = parseId((await params).id);
  if (!classId) notFound();
  // A class this teacher is not assigned to is "not found", the same as a class that does not exist.
  const item = await getClassFor(teacher, classId);
  if (!item) notFound();

  return (
    <AppShell role="TEACHER" current="/teacher/classes">
      <BackLink href="/teacher/classes">My classes</BackLink>
      <div className="flex flex-col gap-6">
        <Card>
          <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{item.name}</h1>
          <p className="mt-2 text-muted">{studentCount(item.students.length)}</p>
          <ul className="mt-4 flex flex-col gap-1 border-t border-line pt-4 text-sm">
            {item.teachers.map(({ role, teacher: colleague }) => (
              <li key={colleague.id}>
                <span className="font-medium">{colleague.fullName}</span> <span className="text-muted">· {TEACHER_ROLE_LABELS[role]}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Students">
          {item.students.length === 0 ? (
            <p className="text-muted">There are no students in this class yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {item.students.map((student) => (
                <li key={student.id}>
                  <Link href={`/students/${student.id}`} className="block rounded-xl border border-line px-4 py-3 font-medium break-words transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring">
                    {student.fullName}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
