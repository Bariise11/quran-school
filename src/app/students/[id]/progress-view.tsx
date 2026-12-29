import Link from "next/link";
import type { LessonStatus, LessonType, MistakeType } from "@/generated/prisma/enums";
import type { getStudentRecords } from "@/lib/school/records";
import { ButtonForm } from "../../_components/button-form";
import { Card, linkPrimary } from "../../_components/app-shell";
import { Badge, formatDate } from "../../_components/page-bits";
import { voidLessonAction } from "../../teacher/actions";

type Records = NonNullable<Awaited<ReturnType<typeof getStudentRecords>>>;

const TOTAL_PAGES = 604; // the Madani mushaf (decision 3 of docs/plan.md)
const SHOWN_OVERDUE = 20;

const TYPE_LABEL: Record<LessonType, string> = { NEW: "New lesson", REVISION: "Revision" };
const STATUS_LABEL: Record<LessonStatus, string> = { PASSED: "Passed", INCOMPLETE: "Incomplete", WEAK: "Weak" };
const MISTAKE_LABEL: Record<MistakeType, string> = { FORGOTTEN: "Forgotten", TAJWEED: "Tajweed", PRONUNCIATION: "Pronunciation", SKIPPED: "Skipped" };

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words">{children}</dd>
    </div>
  );
}

// "Forgotten: 2, 4 · Tajweed: 3" from the mistakes of one lesson.
function mistakesSummary(mistakes: Records["recentLessons"][number]["mistakes"]): string {
  const byType = new Map<MistakeType, number[]>();
  for (const mistake of mistakes) byType.set(mistake.mistakeType, [...(byType.get(mistake.mistakeType) ?? []), mistake.ayahNumber]);
  return [...byType].map(([type, ayahs]) => `${MISTAKE_LABEL[type]}: ${ayahs.join(", ")}`).join(" · ");
}

export function ProgressView({ records, canEdit, studentId }: { records: Records; canEdit: boolean; studentId: number }) {
  const { progress, attendance, recentLessons } = records;
  const overdue = progress.overduePages;

  return (
    <>
      <Card title="Memorization">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <Fact label="Pages memorized">
            {progress.pagesMemorized} of {TOTAL_PAGES}
          </Fact>
          <Fact label="Juz memorized">{progress.juzMemorized.length === 0 ? "None yet" : `${progress.juzMemorized.length} (${progress.juzMemorized.join(", ")})`}</Fact>
          <Fact label="Ayahs memorized">{progress.ayahsMemorized}</Fact>
          <Fact label="Last lesson">{progress.lastLessonOn ? formatDate(progress.lastLessonOn) : "No lesson recorded yet"}</Fact>
          <Fact label="Last revision">{progress.lastRevisionOn ? formatDate(progress.lastRevisionOn) : "No revision recorded yet"}</Fact>
          <Fact label="Pages that need revision">
            {overdue.length === 0 ? "None" : `${overdue.length} (page ${overdue.slice(0, SHOWN_OVERDUE).join(", ")}${overdue.length > SHOWN_OVERDUE ? ` and ${overdue.length - SHOWN_OVERDUE} more` : ""})`}
          </Fact>
        </dl>
        <p className="mt-4 text-xs text-muted">A page counts once every ayah on it was passed in a new lesson. Pages and juz come from the verified reference table.</p>
      </Card>

      <Card title={`Attendance, last ${attendance.weeks} weeks`}>
        {attendance.recorded === 0 ? (
          <p className="text-muted">No attendance has been recorded in this time.</p>
        ) : (
          <>
            <p className="text-sm">
              Present {attendance.present} · Late {attendance.late} · Absent {attendance.absent} · Excused {attendance.excused}
            </p>
            <p className="mt-2 font-medium">{attendance.ratePercent === null ? "Only excused days: no rate." : `Attendance rate: ${attendance.ratePercent}%`}</p>
            <p className="mt-1 text-xs text-muted">Only the days that were marked are counted. Excused days are left out of the rate.</p>
          </>
        )}
      </Card>

      <Card title="Recent lessons">
        {canEdit ? (
          <div className="mb-5">
            <Link href={`/teacher/students/${studentId}/lesson`} className={linkPrimary}>
              Record a lesson
            </Link>
          </div>
        ) : null}
        {recentLessons.length === 0 ? (
          <p className="text-muted">No lesson has been recorded yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {recentLessons.map((lesson) => (
              <li key={lesson.id} className="rounded-2xl border border-line p-4">
                <p className={`font-medium break-words ${lesson.voidedAt ? "text-muted line-through" : ""}`}>
                  {lesson.surahName} {lesson.startAyah === lesson.endAyah ? lesson.startAyah : `${lesson.startAyah} to ${lesson.endAyah}`}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-sm text-muted">{formatDate(lesson.lessonDate)}</span>
                  <Badge>{TYPE_LABEL[lesson.lessonType]}</Badge>
                  <Badge tone={lesson.status === "PASSED" ? "green" : "plain"}>{STATUS_LABEL[lesson.status]}</Badge>
                  {lesson.voidedAt ? <Badge tone="grey">Voided</Badge> : null}
                </div>
                {lesson.mistakes.length > 0 ? <p className="mt-2 text-sm break-words">{mistakesSummary(lesson.mistakes)}</p> : null}
                {canEdit && !lesson.voidedAt ? (
                  <div className="mt-3 sm:w-44">
                    <ButtonForm
                      action={voidLessonAction}
                      fields={{ lessonId: String(lesson.id) }}
                      label="Void"
                      pendingLabel="Voiding…"
                      tone="danger"
                      confirmText="This lesson stays in the history, marked as voided, but no longer counts towards progress."
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
