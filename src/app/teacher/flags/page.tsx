import type { Metadata } from "next";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listOpenFlagsFor } from "@/lib/school/student-flags";
import { AppShell, Card, PageHeader } from "../../_components/app-shell";
import { Notice } from "../../_components/form-ui";
import { Loading } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";
import { FlagItem } from "../../students/[id]/flags-card";

export const metadata: Metadata = { title: "Flags" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function FlagsPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <Flags {...props} />
    </Suspense>
  );
}

async function Flags({ searchParams }: Props) {
  const teacher = await requireRole("TEACHER");
  // Only flags of students in this teacher's own classes (src/lib/school/student-flags.ts).
  const flags = await listOpenFlagsFor(teacher);
  const { done: doneKey } = await searchParams;
  const done = isSchoolDoneKey(doneKey) ? SCHOOL_DONE[doneKey] : null;

  return (
    <AppShell role="TEACHER" current="/teacher/flags" wide>
      <PageHeader title="Flags" intro="Students who may be falling behind, the most serious first. Open a student and use Check this student to look for new ones." />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      <Card>
        {flags.length === 0 ? (
          <p className="text-muted">No open flags.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {flags.map((flag) => (
              <FlagItem key={flag.id} flag={flag} from="flags" showStudent />
            ))}
          </ul>
        )}
      </Card>
    </AppShell>
  );
}
