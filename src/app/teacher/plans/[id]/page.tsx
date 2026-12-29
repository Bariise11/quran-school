import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getPlanFor } from "@/lib/school/plans";
import { PLAN_REASON_TEXT } from "@/lib/school/plan-rules";
import { parseId } from "@/lib/school/validation";
import { ButtonForm } from "../../../_components/button-form";
import { AppShell, Card } from "../../../_components/app-shell";
import { Notice } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate, formatDay } from "../../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../../school-messages";
import { approvePlanAction, rejectPlanAction, removePlanItemAction } from "../../actions";
import { PlanItemEditForm } from "../../plan-forms";

export const metadata: Metadata = { title: "Weekly plan" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function PlanPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <PlanDetails {...props} />
    </Suspense>
  );
}

const TYPE_LABEL = { NEW: "New lesson", REVISION: "Revision" } as const;

async function PlanDetails({ params, searchParams }: Props) {
  const teacher = await requireRole("TEACHER");
  const planId = parseId((await params).id);
  if (!planId) notFound();
  // A plan of a student outside this teacher's classes is "not found", the same as one that does not exist.
  const plan = await getPlanFor(teacher, planId);
  if (!plan) notFound();

  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;
  const pending = plan.status === "PENDING";
  const dayOptions = plan.days.map((d) => ({ iso: d.date.toISOString().slice(0, 10), label: formatDay(d.date) }));

  return (
    <AppShell role="TEACHER" current="/teacher/classes">
      <BackLink href={`/students/${plan.student.id}`}>{plan.student.fullName}</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">Weekly plan</h1>
            {pending ? <Badge>Draft: waiting for your review</Badge> : plan.status === "APPROVED" ? <Badge tone="green">Approved</Badge> : <Badge tone="grey">Rejected</Badge>}
            {plan.edited ? <Badge tone="grey">Edited by a teacher</Badge> : null}
          </div>
          <p className="mt-2 break-words text-muted">
            {plan.student.fullName} · week of {formatDate(plan.weekStart)}
          </p>
          {pending ? (
            <p className="mt-4 text-sm">This plan was drafted by the AI assistant from the student&apos;s lessons, mistakes and attendance. It has no effect until you approve it. You can change or remove any line first.</p>
          ) : (
            <p className="mt-4 text-sm text-muted">
              {plan.status === "APPROVED" ? "Approved" : "Rejected"} by {plan.decidedBy?.fullName ?? "a teacher"}
              {plan.decidedAt ? ` on ${formatDate(plan.decidedAt)}` : ""}. A decided plan can not be changed.
            </p>
          )}
        </Card>

        <Card title="Lessons">
          {plan.items.length === 0 ? (
            <p className="text-muted">This plan has no lessons{pending ? ". Reject it, then draft a new one." : "."}</p>
          ) : (
            <ul className="flex flex-col gap-3">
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
                  {pending ? (
                    <div className="mt-4 flex flex-col gap-3">
                      <details className="rounded-xl border border-line bg-surface open:bg-background">
                        <summary className="flex h-10 cursor-pointer list-none items-center justify-center rounded-xl px-4 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">Change…</summary>
                        <div className="p-4 pt-2">
                          <PlanItemEditForm
                            item={{ id: item.id, planDate: item.planDate.toISOString().slice(0, 10), lessonType: item.lessonType, surahNumber: item.surahNumber, startAyah: item.startAyah, endAyah: item.endAyah, reason: item.reason }}
                            days={dayOptions}
                            surahs={plan.surahs}
                          />
                        </div>
                      </details>
                      <ButtonForm action={removePlanItemAction} fields={{ itemId: String(item.id) }} label="Remove" pendingLabel="Removing…" tone="danger" confirmText="This lesson is taken out of the plan." />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {pending ? (
          <Card title="Your decision">
            <div className="flex flex-col gap-3">
              <ButtonForm
                action={approvePlanAction}
                fields={{ planId: String(plan.id) }}
                label="Approve"
                pendingLabel="Approving…"
                tone="primary"
                small={false}
                confirmText="Approve this plan for the week? Your name and the time are recorded. You can not change it afterwards."
              />
              <ButtonForm
                action={rejectPlanAction}
                fields={{ planId: String(plan.id) }}
                label="Reject"
                pendingLabel="Rejecting…"
                tone="danger"
                small={false}
                confirmText="Reject this plan? It is kept in the records, and you can draft a new one."
              />
            </div>
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
