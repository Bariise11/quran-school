import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { getClassDay } from "@/lib/school/records";
import { MAX_BACKDATE_DAYS, recordingDate } from "@/lib/school/record-validation";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkQuiet } from "../../../../_components/app-shell";
import { Field, inputClass } from "../../../../_components/form-ui";
import { BackLink, Loading, formatDate } from "../../../../_components/page-bits";
import { AttendanceForm } from "../../../record-forms";

export const metadata: Metadata = { title: "Attendance" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function AttendancePage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <Attendance {...props} />
    </Suspense>
  );
}

async function Attendance({ params, searchParams }: Props) {
  const teacher = await requireRole("TEACHER");
  const classId = parseId((await params).id);
  if (!classId) notFound();
  const today = await schoolToday();

  // The day comes from the address (?date=2026-06-29). A missing or wrong date means today.
  const { date: requested } = await searchParams;
  const chosen = recordingDate(today, "").safeParse(typeof requested === "string" ? requested : "");
  const date = chosen.success ? chosen.data : today;

  const day = await getClassDay(teacher, classId, date);
  if (!day) notFound();
  const students = day.students.filter((student) => student.joinedOn <= date);
  const earliest = new Date(today.getTime() - MAX_BACKDATE_DAYS * 24 * 60 * 60 * 1000);

  return (
    <AppShell role="TEACHER" current="/teacher/classes" title="Attendance" wide>
      <BackLink href={`/teacher/classes/${day.id}`}>{day.name}</BackLink>
      <div className="flex flex-col gap-6">
        <Card title="Attendance">
          <p className="mb-4 font-medium">{formatDate(date)}</p>
          {/* A plain GET form: choosing another day only changes the address. */}
          <form method="get" className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <Field id="date" label="Day">
                <input id="date" name="date" type="date" min={isoDay(earliest)} max={isoDay(today)} defaultValue={isoDay(date)} className={inputClass(false)} />
              </Field>
            </div>
            <button type="submit" className={`${linkQuiet} shrink-0 cursor-pointer`}>
              Show
            </button>
          </form>
        </Card>

        <div>
          {students.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center text-muted">No student of this class had joined the school on this day.</p>
          ) : (
            <>
              <p className="mb-4 text-sm text-muted">{students.some((s) => s.attendance) ? "The marks already saved for this day are shown. Change any of them and save." : "Everyone starts as Present. Change anyone who was not, then save."}</p>
              {/* The key makes the form start again when another day is shown. */}
              <AttendanceForm key={isoDay(date)} classId={day.id} date={isoDay(date)} students={students.map((s) => ({ id: s.id, fullName: s.fullName, current: s.attendance }))} />
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
