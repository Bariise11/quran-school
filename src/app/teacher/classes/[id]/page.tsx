import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getClassFor } from "@/lib/school/access";
import { schoolToday } from "@/lib/school/dates";
import { getClassDay } from "@/lib/school/records";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkPrimary, linkQuiet } from "../../../_components/app-shell";
import { Notice } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, TEACHER_ROLE_LABELS, studentCount } from "../../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../../school-messages";

export const metadata: Metadata = { title: "Class" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function TeacherClassPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <TeacherClass {...props} />
    </Suspense>
  );
}

const ATTENDANCE_LABEL = { PRESENT: "Present", LATE: "Late", ABSENT: "Absent", EXCUSED: "Excused" } as const;

async function TeacherClass({ params, searchParams }: Props) {
  const teacher = await requireRole("TEACHER");
  const classId = parseId((await params).id);
  if (!classId) notFound();
  // A class this teacher is not assigned to is "not found", the same as a class that does not exist.
  const item = await getClassFor(teacher, classId);
  if (!item) notFound();
  const today = await schoolToday();
  const day = await getClassDay(teacher, classId, today);
  if (!day) notFound();

  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;

  return (
    <AppShell role="TEACHER" current="/teacher/classes" title={item.name} wide>
      <BackLink href="/teacher/classes">My classes</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      <div className="flex flex-col gap-6">
        <Card>
          <h1 className="font-heading text-3xl font-semibold tracking-tight break-words">{item.name}</h1>
          <p className="mt-2 text-muted">{studentCount(day.students.length)}</p>
          <ul className="mt-4 flex flex-col gap-1 border-t border-line pt-4 text-sm">
            {item.teachers.map(({ role, teacher: colleague }) => (
              <li key={colleague.id}>
                <span className="font-medium">{colleague.fullName}</span> <span className="text-muted">· {TEACHER_ROLE_LABELS[role]}</span>
              </li>
            ))}
          </ul>
          {day.students.length > 0 ? (
            <div className="mt-5">
              <Link href={`/teacher/classes/${item.id}/attendance`} className={linkPrimary}>
                Take attendance
              </Link>
            </div>
          ) : null}
        </Card>

        <Card title="Students">
          {day.students.length === 0 ? (
            <p className="text-muted">There are no students in this class yet.</p>
          ) : (
            <>
              <p className="mb-4 text-sm text-muted">Today&apos;s attendance and lessons are shown next to each name.</p>
              <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
                <table className="w-full text-sm">
                  <thead className="bg-background text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">Student</th>
                      <th scope="col" className="px-4 py-3 font-medium">Attendance today</th>
                      <th scope="col" className="px-4 py-3 font-medium">Lessons today</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {day.students.map((student) => (
                      <tr key={student.id} className="hover:bg-background">
                        <th scope="row" className="px-4 py-3 text-left font-medium">
                          <Link href={`/students/${student.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                            {student.fullName}
                          </Link>
                        </th>
                        <td className="px-4 py-3">{student.attendance ? <Badge tone={student.attendance === "PRESENT" ? "green" : "plain"}>{ATTENDANCE_LABEL[student.attendance]}</Badge> : <Badge tone="grey">Not marked</Badge>}</td>
                        <td className="px-4 py-3">{student.lessonsToday > 0 ? <Badge tone="green">{student.lessonsToday === 1 ? "1 lesson" : `${student.lessonsToday} lessons`}</Badge> : <span className="text-muted">None yet</span>}</td>
                        <td className="px-4 py-3 text-right">
                          <Link href={`/teacher/students/${student.id}/lesson`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                            Record lesson<span className="sr-only"> for {student.fullName}</span>
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-col gap-3 md:hidden">
                {day.students.map((student) => (
                  <li key={student.id} className="rounded-xl border border-line p-4">
                    <Link href={`/students/${student.id}`} className="font-medium break-words underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                      {student.fullName}
                    </Link>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {student.attendance ? <Badge tone={student.attendance === "PRESENT" ? "green" : "plain"}>{ATTENDANCE_LABEL[student.attendance]}</Badge> : <Badge tone="grey">Not marked</Badge>}
                      {student.lessonsToday > 0 ? <Badge tone="green">{student.lessonsToday === 1 ? "1 lesson today" : `${student.lessonsToday} lessons today`}</Badge> : null}
                    </div>
                    <div className="mt-3">
                      <Link href={`/teacher/students/${student.id}/lesson`} className={`${linkQuiet} h-12 w-full`}>
                        Record lesson
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
