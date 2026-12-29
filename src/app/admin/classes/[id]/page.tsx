import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getClassFor } from "@/lib/school/access";
import { listAssignableTeachers } from "@/lib/school/admin-school";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkPrimary } from "../../../_components/app-shell";
import { Notice } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, TEACHER_ROLE_LABELS, studentCount } from "../../../_components/page-bits";
import { ButtonForm } from "../../../_components/button-form";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../../school-messages";
import { classActiveAction, unassignTeacherAction } from "../actions";
import { AssignTeacherForm, ClassNameForm } from "../class-forms";

export const metadata: Metadata = { title: "Class" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ClassPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <ClassDetails {...props} />
    </Suspense>
  );
}

async function ClassDetails({ params, searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const classId = parseId((await params).id);
  if (!classId) notFound();
  const item = await getClassFor(admin, classId);
  if (!item) notFound();
  const teachers = await listAssignableTeachers(admin);

  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;
  const activeStudents = item.students.filter((student) => student.isActive);

  return (
    <AppShell role="ADMIN" current="/admin/classes">
      <BackLink href="/admin/classes">All classes</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{item.name}</h1>
            {item.isActive ? null : <Badge tone="grey">Not active</Badge>}
          </div>
          <p className="mt-2 text-muted">{studentCount(activeStudents.length)}</p>
        </Card>

        <Card title="Name">
          <ClassNameForm classId={item.id} name={item.name} />
        </Card>

        <Card title="Teachers">
          {item.teachers.length === 0 ? (
            <p className="mb-5 text-muted">No teacher is assigned to this class yet.</p>
          ) : (
            <ul className="mb-6 flex flex-col gap-3">
              {item.teachers.map(({ role, teacher }) => (
                <li key={teacher.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4">
                  <div>
                    <p className="font-medium break-words">{teacher.fullName}</p>
                    <p className="mt-0.5 text-sm text-muted">{TEACHER_ROLE_LABELS[role]}</p>
                  </div>
                  <div className="w-full sm:w-44">
                    <ButtonForm
                      action={unassignTeacherAction}
                      fields={{ classId: String(item.id), teacherId: String(teacher.id) }}
                      label="Remove"
                      pendingLabel="Removing…"
                      tone="danger"
                      confirmText="This teacher will no longer see this class or its students. You can assign them again later."
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {item.isActive ? (
            <>
              <h3 className="mb-3 font-medium">Assign a teacher</h3>
              <AssignTeacherForm classId={item.id} teachers={teachers} />
            </>
          ) : (
            <p className="text-muted">Reactivate the class to assign teachers.</p>
          )}
        </Card>

        <Card title="Students">
          {item.students.length === 0 ? (
            <p className="text-muted">There are no students in this class yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {item.students.map((student) => (
                <li key={student.id}>
                  <Link href={`/admin/students/${student.id}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-4 py-3 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring">
                    <span className="font-medium break-words">{student.fullName}</span>
                    {student.isActive ? null : <Badge tone="grey">Left</Badge>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {item.isActive ? (
            <div className="mt-5">
              <Link href={`/admin/students/new?class=${item.id}`} className={`${linkPrimary} w-full sm:w-auto`}>
                Add a student to this class
              </Link>
            </div>
          ) : null}
        </Card>

        <Card title="Status">
          {item.isActive ? (
            <div className="flex flex-col gap-3">
              <p className="text-muted">Deactivating a class hides it from teachers. It is only possible when no student is in it.</p>
              <ButtonForm
                action={classActiveAction}
                fields={{ classId: String(item.id), active: "false" }}
                label="Deactivate class"
                pendingLabel="Deactivating…"
                tone="danger"
                confirmText="Teachers will no longer see this class. The class and its history are kept, and you can reactivate it later."
                small={false}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-muted">This class is not active. Teachers can not see it.</p>
              <ButtonForm action={classActiveAction} fields={{ classId: String(item.id), active: "true" }} label="Reactivate class" pendingLabel="Reactivating…" tone="primary" small={false} />
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
