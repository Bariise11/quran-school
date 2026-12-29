import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { isoDay } from "@/lib/school/dates";
import { getLessonFormContext } from "@/lib/school/records";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card } from "../../../../_components/app-shell";
import { BackLink, Loading } from "../../../../_components/page-bits";
import { LessonForm } from "../../../record-forms";

export const metadata: Metadata = { title: "Record a lesson" };

type Props = { params: Promise<{ id: string }> };

export default function RecordLessonPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <RecordLesson {...props} />
    </Suspense>
  );
}

async function RecordLesson({ params }: Props) {
  const teacher = await requireRole("TEACHER");
  const studentId = parseId((await params).id);
  if (!studentId) notFound();
  // A student outside this teacher's classes is "not found", the same as one that does not exist.
  const context = await getLessonFormContext(teacher, studentId);
  if (!context) notFound();

  return (
    <AppShell role="TEACHER" current="/teacher/classes">
      <BackLink href={`/teacher/classes/${context.student.classId}`}>Back to the class</BackLink>
      <Card title="Record a lesson">
        <p className="mb-5 text-lg font-medium break-words">{context.student.fullName}</p>
        <LessonForm studentId={context.student.id} today={isoDay(context.today)} surahs={context.surahs} start={context.next} />
      </Card>
    </AppShell>
  );
}
