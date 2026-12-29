import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { MESSAGE_KIND_LABEL } from "@/lib/school/message-rules";
import { getMessageFor } from "@/lib/school/messages";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card } from "../../../_components/app-shell";
import { ButtonForm } from "../../../_components/button-form";
import { Notice } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate } from "../../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../../school-messages";
import { approveMessageAction, rejectMessageAction } from "../../actions";
import { EditMessageForm } from "../../message-forms";

export const metadata: Metadata = { title: "Message to parents" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function MessagePage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <MessageDetails {...props} />
    </Suspense>
  );
}

async function MessageDetails({ params, searchParams }: Props) {
  const teacher = await requireRole("TEACHER");
  const messageId = parseId((await params).id);
  if (!messageId) notFound();
  // A message about a student outside this teacher's classes is "not found", the same as one that does not exist.
  const message = await getMessageFor(teacher, messageId);
  if (!message) notFound();

  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;
  const pending = message.status === "PENDING";

  return (
    <AppShell role="TEACHER" current="/teacher/classes">
      <BackLink href={`/students/${message.student.id}`}>{message.student.fullName}</BackLink>
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">Message to parents</h1>
            <Badge>{MESSAGE_KIND_LABEL[message.kind]}</Badge>
            {pending ? <Badge>Draft: waiting for your review</Badge> : message.status === "APPROVED" ? <Badge tone="green">Approved</Badge> : <Badge tone="grey">Rejected</Badge>}
            {message.edited ? <Badge tone="grey">Edited by a teacher</Badge> : null}
          </div>
          <p className="mt-2 break-words text-muted">About {message.student.fullName}</p>
          {pending ? (
            <p className="mt-4 text-sm">This message was drafted by the AI assistant from the student&apos;s records. No parent can see it until you approve it. You can change the wording first.</p>
          ) : (
            <p className="mt-4 text-sm text-muted">
              {message.status === "APPROVED" ? "Approved" : "Rejected"} by {message.decidedBy?.fullName ?? "a teacher"}
              {message.decidedAt ? ` on ${formatDate(message.decidedAt)}` : ""}. A decided message can not be changed.
              {message.status === "REJECTED" ? " No parent saw it." : ""}
            </p>
          )}
        </Card>

        <Card title="Who will be able to read it">
          {message.recipients.length === 0 ? (
            <p className="text-sm">No parent is linked to receive messages for this student, so it can not be approved. Ask the administrator to link a parent.</p>
          ) : (
            <p className="text-sm break-words">{message.recipients.join(", ")}</p>
          )}
        </Card>

        {pending ? (
          <Card title="The message">
            <EditMessageForm messageId={message.id} body={message.body} />
          </Card>
        ) : null}

        <Card title={pending ? "How it will look to the parents" : "What the parents read"}>
          <p className="text-sm break-words whitespace-pre-wrap">{message.preview}</p>
          {pending ? <p className="mt-3 text-xs text-muted">The names above are filled in for the first parent in the list. Each parent sees their own name.</p> : null}
        </Card>

        {message.edited ? (
          <details className="rounded-2xl border border-line bg-surface p-4">
            <summary className="cursor-pointer text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">What the AI wrote</summary>
            <p className="mt-3 text-sm break-words whitespace-pre-wrap text-muted">{message.originalBody}</p>
          </details>
        ) : null}

        {pending ? (
          <Card title="Your decision">
            <div className="flex flex-col gap-3">
              <ButtonForm
                action={approveMessageAction}
                fields={{ messageId: String(message.id) }}
                label="Approve"
                pendingLabel="Approving…"
                tone="primary"
                small={false}
                confirmText="Approve this message? The parents listed above can then read it in the app. Your name and the time are recorded. You can not change it afterwards."
              />
              <ButtonForm action={rejectMessageAction} fields={{ messageId: String(message.id) }} label="Reject" pendingLabel="Rejecting…" tone="danger" small={false} confirmText="Reject this draft? No parent will see it. It is kept in the records." />
            </div>
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
