import Link from "next/link";
import { MESSAGE_KIND_LABEL } from "@/lib/school/message-rules";
import type { listApprovedMessagesFor, listMessagesFor } from "@/lib/school/messages";
import { Card } from "../../_components/app-shell";
import { Badge, formatDate } from "../../_components/page-bits";
import { DraftMessageForm } from "../../teacher/message-forms";

const STATUS_LABEL = { PENDING: "Draft: waiting for your review", APPROVED: "Approved", REJECTED: "Rejected" } as const;

// The teacher's side: ask the AI for a draft, and the list of messages for this student.
export function TeacherMessagesCard({ studentId, messages }: { studentId: number; messages: Awaited<ReturnType<typeof listMessagesFor>> }) {
  return (
    <Card title="Messages to parents">
      <p className="mb-4 text-sm text-muted">The AI drafts a message; you read it, change it if you like, and approve it. Parents can read it in the app only after you approve it.</p>
      <DraftMessageForm studentId={studentId} />
      {messages.length > 0 ? (
        <ul className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
          {messages.map((message) => (
            <li key={message.id}>
              <Link href={`/teacher/messages/${message.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3 text-sm transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="font-medium">{MESSAGE_KIND_LABEL[message.kind]}</span>
                <Badge tone={message.status === "APPROVED" ? "green" : message.status === "REJECTED" ? "grey" : "plain"}>{STATUS_LABEL[message.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

// The parent's side: approved messages about their own child, and nothing else.
export function ParentMessagesCard({ messages }: { messages: Awaited<ReturnType<typeof listApprovedMessagesFor>> }) {
  return (
    <Card title="Messages from the teacher">
      {messages.length === 0 ? (
        <p className="text-muted">There are no messages yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {messages.map((message) => (
            <li key={message.id} className="rounded-2xl border border-line p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge>{MESSAGE_KIND_LABEL[message.kind]}</Badge>
                {message.decidedAt ? <span className="text-sm text-muted">{formatDate(message.decidedAt)}</span> : null}
              </div>
              <p className="text-sm break-words whitespace-pre-wrap">{message.text}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
