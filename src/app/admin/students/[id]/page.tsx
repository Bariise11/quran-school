import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { getStudentAdminDetails, listLinkableParents } from "@/lib/school/admin-school";
import { GENDER_LABELS, PROGRAM_LABELS, RELATIONSHIP_LABELS } from "@/lib/school/labels";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card } from "../../../_components/app-shell";
import { Notice } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate } from "../../../_components/page-bits";
import { ButtonForm } from "../../../_components/button-form";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../../school-messages";
import { reactivateStudentAction, unlinkGuardianAction } from "../actions";
import { LeaveStudentForm, LinkParentForm, MoveStudentForm, NewParentForm, StudentForm } from "../student-forms";

export const metadata: Metadata = { title: "Student" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export default function StudentPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <StudentDetails {...props} />
    </Suspense>
  );
}

async function StudentDetails({ params, searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const studentId = parseId((await params).id);
  if (!studentId) notFound();
  const student = await getStudentAdminDetails(admin, studentId);
  if (!student) notFound();
  const [classes, parents] = await Promise.all([listClassesFor(admin), listLinkableParents(admin)]);

  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;
  const activeClasses = classes.filter((item) => item.isActive).map((item) => ({ id: item.id, name: item.name }));

  return (
    <AppShell role="ADMIN" current="/admin/students">
      <BackLink href="/admin/students">All students</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{student.fullName}</h1>
              {student.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Left</Badge>}
            </div>
            <Link href={`/admin/students/${student.id}/fees`} className="inline-flex h-10 items-center rounded-lg border border-field bg-surface px-4 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Fees
            </Link>
          </div>
          <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Class</dt>
              <dd className="mt-0.5">
                {student.class ? (
                  <Link href={`/admin/classes/${student.class.id}`} className="font-medium underline underline-offset-4">
                    {student.class.name}
                  </Link>
                ) : (
                  <span className="text-muted">No class yet</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Admission no.</dt>
              <dd className="mt-0.5 font-medium">{student.admissionNo}</dd>
            </div>
            <div>
              <dt className="text-muted">Program</dt>
              <dd className="mt-0.5">{student.program ? PROGRAM_LABELS[student.program] : <span className="text-muted">Not set</span>}</dd>
            </div>
            <div>
              <dt className="text-muted">Gender</dt>
              <dd className="mt-0.5">{student.gender ? GENDER_LABELS[student.gender] : <span className="text-muted">Not set</span>}</dd>
            </div>
            <div>
              <dt className="text-muted">Date of birth</dt>
              <dd className="mt-0.5">{student.dateOfBirth ? formatDate(student.dateOfBirth) : <span className="text-muted">Not given</span>}</dd>
            </div>
            <div>
              <dt className="text-muted">Enrolled on</dt>
              <dd className="mt-0.5">{formatDate(student.joinedOn)}</dd>
            </div>
            {student.leftOn ? (
              <div>
                <dt className="text-muted">Left</dt>
                <dd className="mt-0.5">{formatDate(student.leftOn)}</dd>
              </div>
            ) : null}
            {student.leftReason ? (
              <div className="sm:col-span-2">
                <dt className="text-muted">Reason for leaving</dt>
                <dd className="mt-0.5 break-words whitespace-pre-wrap">{student.leftReason}</dd>
              </div>
            ) : null}
          </dl>
        </Card>

        <Card title="Details">
          <StudentForm student={{ id: student.id, firstName: student.firstName, lastName: student.lastName, gender: student.gender ?? "", program: student.program ?? "", dateOfBirth: student.dateOfBirth ? isoDate(student.dateOfBirth) : "", joinedOn: isoDate(student.joinedOn) }} />
        </Card>

        <Card title="Parents and guardians">
          {student.guardians.length + student.guardianContacts.length === 0 ? (
            <p className="mb-5 text-muted">No parent is linked yet. A parent sees only the children linked here.</p>
          ) : (
            <ul className="mb-6 flex flex-col gap-3">
              {student.guardians.map(({ parent, relationship, isPrimary }) => (
                <li key={parent.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium break-words">{parent.fullName}</p>
                      <Badge>{RELATIONSHIP_LABELS[relationship]}</Badge>
                      {isPrimary ? <Badge tone="green">Main contact</Badge> : null}
                    </div>
                    <p className="mt-0.5 text-sm break-all text-muted">{parent.email}</p>
                    {parent.phone ? <p className="text-sm text-muted">{parent.phone}</p> : null}
                  </div>
                  <div className="w-full sm:w-44">
                    <ButtonForm
                      action={unlinkGuardianAction}
                      fields={{ studentId: String(student.id), parentId: String(parent.id) }}
                      label="Remove link"
                      pendingLabel="Removing…"
                      tone="danger"
                      confirmText="This parent will no longer see this child. The parent account is not changed."
                    />
                  </div>
                </li>
              ))}
              {student.guardianContacts.map((contact) => (
                <li key={`contact-${contact.id}`} className="rounded-2xl border border-line p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium break-words">{contact.fullName}</p>
                    <Badge>{RELATIONSHIP_LABELS[contact.relationship]}</Badge>
                    {contact.isPrimary ? <Badge tone="green">Main contact</Badge> : null}
                    <Badge tone="grey">No sign-in</Badge>
                  </div>
                  <p className="mt-0.5 text-sm text-muted">{contact.phone}</p>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mb-3 font-medium">Add a new parent</h3>
          <p className="mb-4 text-sm text-muted">Use this when the parent is not saved yet. With an email, the parent gets a sign-in account. Without one, the parent is saved as a contact.</p>
          <NewParentForm studentId={student.id} />
          <h3 className="mt-8 mb-3 border-t border-line pt-6 font-medium">Link a parent who already has an account</h3>
          <LinkParentForm studentId={student.id} parents={parents} />
        </Card>

        {student.isActive ? (
          <>
            <Card title="Class">
              <MoveStudentForm studentId={student.id} currentClassId={student.class?.id ?? null} classes={activeClasses} />
            </Card>
            <Card title="Leaving the school">
              <details className="rounded-xl border border-line">
                <summary className="flex h-10 cursor-pointer list-none items-center justify-center rounded-xl px-4 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">Mark as left…</summary>
                <div className="p-4 pt-3">
                  <LeaveStudentForm studentId={student.id} />
                </div>
              </details>
            </Card>
          </>
        ) : (
          <Card title="Leaving the school">
            <div className="flex flex-col gap-3">
              <p className="text-muted">This student has left. The record and the parent links are kept.</p>
              <ButtonForm action={reactivateStudentAction} fields={{ studentId: String(student.id) }} label="Reactivate student" pendingLabel="Reactivating…" tone="primary" small={false} />
            </div>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
