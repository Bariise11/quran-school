import type { listEvaluationsFor } from "@/lib/school/evaluations";
import { Card } from "../../_components/app-shell";
import { ButtonForm } from "../../_components/button-form";
import { Badge, formatDate, formatDay } from "../../_components/page-bits";
import { voidEvaluationAction } from "../../teacher/actions";
import { RatingForm } from "../../teacher/rating-form";

type Entries = Awaited<ReturnType<typeof listEvaluationsFor>>;

// The teacher's side: record a rating, and the entries already made for this student.
export function RatingsCard({ studentId, today, entries }: { studentId: number; today: string; entries: Entries }) {
  return (
    <Card title="Ratings and notes">
      <p className="mb-4 text-sm text-muted">Rate behavior and performance from 1 to 5, for a week or a day. The note is private unless you share the entry with the parents. The AI assistant sees the ratings as numbers; it never sees a note.</p>
      <RatingForm studentId={studentId} today={today} />

      {entries.length > 0 ? (
        <ul className="mt-6 flex flex-col gap-3 border-t border-line pt-5">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-2xl border border-line p-4">
              <p className="font-medium">{entry.period === "WEEK" ? `Week of ${formatDate(entry.periodStart)}` : formatDay(entry.periodStart)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge>Behavior {entry.behaviorRating} of 5</Badge>
                <Badge>Performance {entry.performanceRating} of 5</Badge>
                {entry.shareWithParent ? <Badge tone="green">Shared with parents</Badge> : <Badge tone="grey">Private</Badge>}
              </div>
              {entry.note ? <p className="mt-2 text-sm break-words whitespace-pre-wrap">{entry.note}</p> : null}
              <p className="mt-2 text-xs text-muted">{entry.mine ? "Written by you" : `Written by ${entry.authorName}`}</p>
              {entry.mine ? (
                <div className="mt-3 sm:w-44">
                  <ButtonForm action={voidEvaluationAction} fields={{ evaluationId: String(entry.id) }} label="Void" pendingLabel="Voiding…" tone="danger" confirmText="This entry no longer counts, and the parents can not see it. Use it for an entry made by mistake." />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
