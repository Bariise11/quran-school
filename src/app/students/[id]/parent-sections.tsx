import Link from "next/link";
import type { AttendanceStatus } from "@/generated/prisma/enums";
import { PLAN_REASON_TEXT } from "@/lib/school/plan-rules";
import type { AttendanceMonth, ChildProgress, MonthSummary, ParentPlan, SharedEvaluation } from "@/lib/school/parent-view";
import { Card, linkQuiet } from "../../_components/app-shell";
import { Badge, formatDate, formatDay } from "../../_components/page-bits";
import { QuranMap } from "./quran-map";

// What a parent sees of their own child. The data comes from src/lib/school/parent-view.ts,
// which has already limited it to this parent's child and to approved items.

const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: "Present", LATE: "Late", ABSENT: "Absent", EXCUSED: "Excused" };
const statusTone = (status: AttendanceStatus) => (status === "PRESENT" ? "green" : status === "EXCUSED" ? "grey" : "plain");

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words">{children}</dd>
    </div>
  );
}

export function ParentProgressCard({ progress }: { progress: ChildProgress }) {
  return (
    <Card title="Memorization progress" className="lg:col-span-2">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <Fact label="Current position">{progress.current ? `Surah ${progress.current.surahName}, ayah ${progress.current.ayah}` : "No lesson has been recorded yet"}</Fact>
        <Fact label="Pages memorized">
          {progress.pagesMemorized} of {progress.totalPages}
        </Fact>
        <Fact label="Juz memorized">{progress.juzMemorized.length === 0 ? "None yet" : `${progress.juzMemorized.length} (${progress.juzMemorized.join(", ")})`}</Fact>
      </dl>
      <p className="mt-4 text-xs text-muted">The current position is where the latest new lesson that was passed ended. A page counts once every ayah on it has been passed in a new lesson.</p>
      <QuranMap progress={progress} />
    </Card>
  );
}

const summaryLine = (s: { present: number; late: number; absent: number; excused: number }) => `Present ${s.present} · Late ${s.late} · Absent ${s.absent} · Excused ${s.excused}`;

export function ParentAttendanceCard({ studentId, month, months }: { studentId: number; month: AttendanceMonth; months: MonthSummary[] }) {
  const link = (target: string) => `/students/${studentId}?month=${target}#attendance`;
  return (
    <Card title="Attendance">
      <div id="attendance" className="flex items-center justify-between gap-2">
        {month.previous ? (
          <Link href={link(month.previous)} className={linkQuiet} aria-label="Previous month">
            ← Earlier
          </Link>
        ) : (
          <span />
        )}
        <p className="text-center font-medium">{month.label}</p>
        {month.next ? (
          <Link href={link(month.next)} className={linkQuiet} aria-label="Next month">
            Later →
          </Link>
        ) : (
          <span />
        )}
      </div>

      {month.days.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No days were marked in this month.</p>
      ) : (
        <>
          <p className="mt-4 text-sm">{summaryLine(month.summary)}</p>
          <p className="mt-1 text-sm font-medium">{month.summary.ratePercent === null ? "Only excused days: no rate." : `Attendance rate for the month: ${month.summary.ratePercent}%`}</p>
          <ul className="mt-4 flex flex-col divide-y divide-line rounded-2xl border border-line">
            {month.days.map((day) => (
              <li key={day.date.toISOString()} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span>{formatDay(day.date)}</span>
                <Badge tone={statusTone(day.status)}>{STATUS_LABEL[day.status]}</Badge>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Only the days the teacher marked are shown. Excused days are left out of the rate.</p>
        </>
      )}

      <h3 className="mt-6 mb-2 text-sm font-semibold">Recent months</h3>
      <ul className="flex flex-col gap-2">
        {months.map((m) => (
          <li key={m.month}>
            <Link href={link(m.month)} aria-current={m.month === month.month ? "true" : undefined} className={`block rounded-xl border px-4 py-3 text-sm transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring ${m.month === month.month ? "border-gold" : "border-line"}`}>
              <span className="font-medium">{m.label}</span>
              <span className="block text-muted">{m.recorded === 0 ? "No days marked" : `${summaryLine(m)}${m.ratePercent === null ? "" : ` · ${m.ratePercent}%`}`}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const TYPE_LABEL = { NEW: "New lesson", REVISION: "Revision" } as const;

export function ParentPlansCard({ plans }: { plans: ParentPlan[] }) {
  return (
    <Card title="Weekly plans">
      {plans.length === 0 ? (
        <p className="text-muted">There is no approved plan yet. When the teacher approves a weekly plan, it appears here.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {plans.map((plan) => (
            <section key={plan.id}>
              <h3 className="font-medium">Week of {formatDate(plan.weekStart)}</h3>
              {plan.approvedOn ? <p className="text-xs text-muted">Approved by the teacher on {formatDate(plan.approvedOn)}</p> : null}
              {plan.items.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No lessons in this plan.</p>
              ) : (
                <ul className="mt-3 flex flex-col gap-2">
                  {plan.items.map((item) => (
                    <li key={item.id} className="rounded-2xl border border-line p-4">
                      <p className="text-sm text-muted">{formatDay(item.planDate)}</p>
                      <p className="mt-1 font-medium break-words">
                        {item.surahName} {item.startAyah === item.endAyah ? item.startAyah : `${item.startAyah} to ${item.endAyah}`}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge>{TYPE_LABEL[item.lessonType]}</Badge>
                        {item.firstPage ? <Badge tone="grey">{item.firstPage === item.lastPage ? `Page ${item.firstPage}` : `Pages ${item.firstPage} to ${item.lastPage}`}</Badge> : null}
                        {item.juz ? <Badge tone="grey">Juz {item.juz}</Badge> : null}
                      </div>
                      <p className="mt-2 text-sm text-muted">{PLAN_REASON_TEXT[item.reason]}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

// What the teacher chose to share: ratings (as numbers) and the note, newest first.
export function ParentCommentsCard({ entries }: { entries: SharedEvaluation[] }) {
  return (
    <Card title="Teacher comments">
      {entries.length === 0 ? (
        <p className="text-muted">The teacher has not shared any comments yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-2xl border border-line p-4">
              <p className="font-medium">{entry.period === "WEEK" ? `Week of ${formatDate(entry.periodStart)}` : formatDay(entry.periodStart)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge>Behavior {entry.behaviorRating} of 5</Badge>
                <Badge>Performance {entry.performanceRating} of 5</Badge>
              </div>
              {entry.note ? <p className="mt-2 text-sm break-words whitespace-pre-wrap">{entry.note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
