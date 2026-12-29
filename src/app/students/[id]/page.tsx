import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { getStudentFor } from "@/lib/school/access";
import { listPlansFor } from "@/lib/school/plans";
import { getStudentRecords } from "@/lib/school/records";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkQuiet } from "../../_components/app-shell";
import { Notice } from "../../_components/form-ui";
import { Badge, BackLink, Loading, TEACHER_ROLE_LABELS, formatDate } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";
import { PlanCard } from "./plan-card";
import { ProgressView } from "./progress-view";

export const metadata: Metadata = { title: "Student" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function StudentProfilePage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <StudentProfile {...props} />
    </Suspense>
  );
}

// One profile page for all three kinds of person. WHAT they may open is decided
// by getStudentFor (src/lib/school/access.ts): a student outside their scope is
// "not found", the same as a student that does not exist.
async function StudentProfile({ params, searchParams }: Props) {
  const user = await requireUser();
  const studentId = parseId((await params).id);
  if (!studentId) notFound();
  const student = await getStudentFor(user, studentId);
  if (!student) notFound();
  // Lessons, mistakes and attendance: teachers (own students) and administrators only.
  // A parent gets nothing here; the parent view comes later.
  const records = await getStudentRecords(user, studentId);
  const plans = user.role === "TEACHER" ? await listPlansFor(user, studentId) : null;
  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;

  const backHref = user.role === "ADMIN" ? "/admin/students" : user.role === "TEACHER" ? "/teacher/classes" : "/parent/children";
  const currentNav = user.role === "PARENT" ? "/parent/children" : user.role === "TEACHER" ? "/teacher/classes" : "/admin/students";

  return (
    <AppShell role={user.role} current={currentNav}>
      <BackLink href={backHref}>{user.role === "PARENT" ? "My children" : user.role === "TEACHER" ? "My classes" : "All students"}</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{student.fullName}</h1>
            {student.isActive ? <Badge tone="green">At the school</Badge> : <Badge tone="grey">Left{student.leftOn ? ` on ${formatDate(student.leftOn)}` : ""}</Badge>}
          </div>
          <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Class</dt>
              <dd className="mt-0.5 font-medium break-words">{student.class.name}</dd>
            </div>
            <div>
              <dt className="text-muted">Joined</dt>
              <dd className="mt-0.5">{formatDate(student.joinedOn)}</dd>
            </div>
          </dl>
          {user.role === "ADMIN" ? (
            <div className="mt-5">
              <Link href={`/admin/students/${student.id}`} className={linkQuiet}>
                Edit this student
              </Link>
            </div>
          ) : null}
        </Card>

        {plans ? <PlanCard studentId={student.id} plans={plans} /> : null}

        {records ? <ProgressView records={records} canEdit={user.role === "TEACHER"} studentId={student.id} /> : null}

        <Card title="Teachers">
          {student.class.teachers.length === 0 ? (
            <p className="text-muted">No teacher is assigned to this class.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {student.class.teachers.map(({ role, teacher }) => (
                <li key={teacher.id}>
                  <span className="font-medium break-words">{teacher.fullName}</span> <span className="text-sm text-muted">· {TEACHER_ROLE_LABELS[role]}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
