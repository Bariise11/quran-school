import Link from "next/link";
import type { listPlansFor } from "@/lib/school/plans";
import { ButtonForm } from "../../_components/button-form";
import { Card } from "../../_components/app-shell";
import { Badge, formatDate } from "../../_components/page-bits";
import { generatePlanAction } from "../../teacher/actions";

type Plans = Awaited<ReturnType<typeof listPlansFor>>;

const STATUS_LABEL = { PENDING: "Draft: waiting for your review", APPROVED: "Approved", REJECTED: "Rejected" } as const;

// The weekly plans of one student, and the button that asks the AI for a draft. Teachers only.
export function PlanCard({ studentId, plans }: { studentId: number; plans: Plans }) {
  return (
    <Card title="Weekly plan">
      <p className="mb-4 text-sm text-muted">The AI drafts next week&apos;s lessons and revision from this student&apos;s history. You review, change and approve the draft; until then it has no effect.</p>
      <ButtonForm
        action={generatePlanAction}
        fields={{ studentId: String(studentId) }}
        label="Draft a weekly plan"
        pendingLabel="Drafting… up to a minute"
        tone="primary"
        small={false}
        confirmText="The AI sees only numbers: pages, ayah ranges, mistake counts and attendance. It never sees names. It can only save a draft."
      />
      {plans.length > 0 ? (
        <ul className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
          {plans.map((plan) => (
            <li key={plan.id}>
              <Link href={`/teacher/plans/${plan.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3 text-sm transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="font-medium">Week of {formatDate(plan.weekStart)}</span>
                <Badge tone={plan.status === "APPROVED" ? "green" : plan.status === "REJECTED" ? "grey" : "plain"}>{STATUS_LABEL[plan.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
