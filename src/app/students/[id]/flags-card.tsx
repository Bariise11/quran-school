import Link from "next/link";
import type { listOpenFlagsFor } from "@/lib/school/student-flags";
import { FLAG_TITLE, describeFlag } from "@/lib/school/student-flags";
import { Card } from "../../_components/app-shell";
import { ButtonForm } from "../../_components/button-form";
import { Badge } from "../../_components/page-bits";
import { acknowledgeFlagAction, checkFlagsAction, dismissFlagAction } from "../../teacher/actions";

type Flags = Awaited<ReturnType<typeof listOpenFlagsFor>>;

const SEVERITY = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } as const;

// One open flag with its two buttons. `from` says which page to come back to.
export function FlagItem({ flag, from, showStudent = false }: { flag: Flags[number]; from: "student" | "flags"; showStudent?: boolean }) {
  return (
    <li className="rounded-2xl border border-line p-4">
      {showStudent ? (
        <Link href={`/students/${flag.student.id}`} className="mb-1 block text-sm font-medium break-words underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
          {flag.student.fullName}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{FLAG_TITLE[flag.kind]}</p>
        <Badge tone={flag.severity === "HIGH" ? "green" : "plain"}>{SEVERITY[flag.severity]}</Badge>
      </div>
      <p className="mt-1 text-sm">{describeFlag(flag.kind, flag.evidence)}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <ButtonForm action={acknowledgeFlagAction} fields={{ flagId: String(flag.id), from }} label="Acknowledge" pendingLabel="Saving…" tone="quiet" />
        <ButtonForm action={dismissFlagAction} fields={{ flagId: String(flag.id), from }} label="Dismiss" pendingLabel="Saving…" tone="danger" confirmText="The flag is closed. A new check can raise it again if the problem is still there." />
      </div>
    </li>
  );
}

// The open flags of one student, and the button that asks the AI to check them. Teachers only.
export function FlagsCard({ studentId, flags }: { studentId: number; flags: Flags }) {
  return (
    <Card title="Flags">
      <p className="mb-4 text-sm text-muted">Our code compares the records with the school&apos;s limits. The AI chooses which of those problems to flag and how serious each is; the numbers shown are ours. Flags are notes for you: nothing is sent to anyone.</p>
      <ButtonForm
        action={checkFlagsAction}
        fields={{ studentId: String(studentId) }}
        label="Check this student"
        pendingLabel="Checking… up to a minute"
        tone="quiet"
        small={false}
        confirmText="The AI sees only numbers: lessons, attendance and mistake counts. It never sees names, and it can only raise a flag that the school's limits support."
      />
      {flags.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No open flags.</p>
      ) : (
        <ul className="mt-5 flex flex-col gap-3 border-t border-line pt-4">
          {flags.map((flag) => (
            <FlagItem key={flag.id} flag={flag} from="student" />
          ))}
        </ul>
      )}
    </Card>
  );
}
