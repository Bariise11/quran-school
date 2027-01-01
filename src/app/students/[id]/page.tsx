import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/dal";
import { getStudentFor, listStudentsFor } from "@/lib/school/access";
import { schoolToday, isoDay } from "@/lib/school/dates";
import { listEvaluationsFor } from "@/lib/school/evaluations";
import { listApprovedMessagesFor, listMessagesFor } from "@/lib/school/messages";
import { getAttendanceMonth, getAttendanceMonths, getChildProgress, listApprovedPlansFor, listSharedEvaluationsFor } from "@/lib/school/parent-view";
import { listPlansFor } from "@/lib/school/plans";
import { getStudentRecords } from "@/lib/school/records";
import { listOpenFlagsFor } from "@/lib/school/student-flags";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkQuiet } from "../../_components/app-shell";
import { ChildTabs } from "../../_components/child-tabs";
import { Notice } from "../../_components/form-ui";
import { Badge, BackLink, Loading, TEACHER_ROLE_LABELS, formatDate } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";
import { FlagsCard } from "./flags-card";
import { ParentMessagesCard, TeacherMessagesCard } from "./messages-card";
import { ParentAttendanceCard, ParentCommentsCard, ParentPlansCard, ParentProgressCard } from "./parent-sections";
import { RatingsCard } from "./ratings-card";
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
  const isTeacher = user.role === "TEACHER";
  const plans = isTeacher ? await listPlansFor(user, studentId) : null;
  const flags = isTeacher ? await listOpenFlagsFor(user, studentId) : null;
  const teacherMessages = isTeacher ? await listMessagesFor(user, studentId) : null;
  const evaluations = isTeacher ? await listEvaluationsFor(user, studentId) : null;
  const today = isTeacher ? isoDay(await schoolToday()) : "";
  // A parent reads only approved messages about their own child (see src/lib/school/messages.ts).
  const { done: doneKey, month: requestedMonth } = await searchParams;
  // The parent portal: only this parent's child, only approved items (src/lib/school/parent-view.ts).
  const parentView =
    user.role === "PARENT"
      ? await Promise.all([listApprovedMessagesFor(user, studentId), getChildProgress(user, studentId), getAttendanceMonth(user, studentId, requestedMonth), getAttendanceMonths(user, studentId), listApprovedPlansFor(user, studentId), listSharedEvaluationsFor(user, studentId)])
      : null;
  const siblings = user.role === "PARENT" ? await listStudentsFor(user) : [];
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;

  const backHref = user.role === "ADMIN" ? "/admin/students" : user.role === "TEACHER" ? "/teacher/classes" : "/parent/children";
  const currentNav = user.role === "PARENT" ? "/parent/children" : user.role === "TEACHER" ? "/teacher/classes" : "/admin/students";

  return (
    <AppShell role={user.role} current={currentNav} title={student.fullName} wide>
      <ChildTabs kids={siblings} activeId={student.id} />
      <BackLink href={backHref}>{user.role === "PARENT" ? "My children" : user.role === "TEACHER" ? "My classes" : "All students"}</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <Card className="lg:col-span-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{student.fullName}</h1>
            {student.isActive ? <Badge tone="green">At the school</Badge> : <Badge tone="grey">Left{student.leftOn ? ` on ${formatDate(student.leftOn)}` : ""}</Badge>}
          </div>
          <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-line pt-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Class</dt>
              <dd className="mt-0.5 font-medium break-words">{student.class?.name ?? "No class yet"}</dd>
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

        {flags ? <FlagsCard studentId={student.id} flags={flags} /> : null}

        {plans ? <PlanCard studentId={student.id} plans={plans} /> : null}

        {evaluations ? <RatingsCard studentId={student.id} today={today} entries={evaluations} /> : null}

        {teacherMessages ? <TeacherMessagesCard studentId={student.id} messages={teacherMessages} /> : null}

        {parentView ? <ParentSections studentId={student.id} view={parentView} /> : null}

        {records ? <ProgressView records={records} canEdit={user.role === "TEACHER"} studentId={student.id} /> : null}

        <Card title="Teachers">
          {!student.class || student.class.teachers.length === 0 ? (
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

// The parent's cards, in the order a parent is likely to want them.
function ParentSections({ studentId, view }: { studentId: number; view: [Awaited<ReturnType<typeof listApprovedMessagesFor>>, Awaited<ReturnType<typeof getChildProgress>>, Awaited<ReturnType<typeof getAttendanceMonth>>, Awaited<ReturnType<typeof getAttendanceMonths>>, Awaited<ReturnType<typeof listApprovedPlansFor>>, Awaited<ReturnType<typeof listSharedEvaluationsFor>>] }) {
  const [messages, progress, month, months, plans, comments] = view;
  return (
    <>
      {progress ? <ParentProgressCard progress={progress} /> : null}
      {month && months ? <ParentAttendanceCard studentId={studentId} month={month} months={months} /> : null}
      <ParentPlansCard plans={plans} />
      <ParentCommentsCard entries={comments} />
      <ParentMessagesCard messages={messages} />
    </>
  );
}
