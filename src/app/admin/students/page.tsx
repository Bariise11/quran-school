import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor, listStudentsFor } from "@/lib/school/access";
import { LIST_LIMIT } from "@/lib/users/admin-users";
import { parseId } from "@/lib/school/validation";
import { AppShell, PageHeader, linkPrimary, linkQuiet } from "../../_components/app-shell";
import { Notice, inputClass } from "../../_components/form-ui";
import { Badge, Loading, formatDate } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";

export const metadata: Metadata = { title: "Students" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function StudentsPage(props: Props) {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <Students {...props} />
    </Suspense>
  );
}

async function Students({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const showLeft = query.status === "left";
  const classId = parseId(typeof query.class === "string" ? query.class : "");
  const done = isSchoolDoneKey(query.done) ? SCHOOL_DONE[query.done] : null;

  const [students, classes] = await Promise.all([listStudentsFor(admin, { left: showLeft, classId: classId ?? undefined }), listClassesFor(admin)]);
  const tab = (active: boolean) => `flex h-10 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${active ? "border-primary bg-primary text-primary-foreground" : "border-field bg-surface hover:bg-line/50"}`;

  return (
    <AppShell role="ADMIN" current="/admin/students">
      <PageHeader
        title="Students"
        intro="Add students, move them between classes and link their parents."
        action={
          <Link href="/admin/students/new" className={linkPrimary}>
            Add a student
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Link href={classId ? `/admin/students?class=${classId}` : "/admin/students"} aria-current={showLeft ? undefined : "page"} className={tab(!showLeft)}>
          At the school
        </Link>
        <Link href={`/admin/students?status=left${classId ? `&class=${classId}` : ""}`} aria-current={showLeft ? "page" : undefined} className={tab(showLeft)}>
          Left
        </Link>
      </div>

      {/* A plain GET form: it works without JavaScript and keeps the address shareable. */}
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3">
        {showLeft ? <input type="hidden" name="status" value="left" /> : null}
        <div className="min-w-48 flex-1">
          <label htmlFor="class" className="mb-1.5 block text-sm font-medium">
            Class
          </label>
          <select id="class" name="class" defaultValue={classId ? String(classId) : ""} className={inputClass(false)}>
            <option value="">All classes</option>
            {classes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isActive ? "" : " (not active)"}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={`${linkQuiet} h-12`}>
          Show
        </button>
      </form>

      {students.length === 0 ? (
        <p className="rounded-3xl border border-line bg-surface p-8 text-center text-muted">{showLeft ? "No student has left." : "No students yet. Add the first one."}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {students.map((student) => (
            <li key={student.id} className="rounded-2xl border border-line bg-surface shadow-sm">
              <Link href={`/admin/students/${student.id}`} className="block rounded-2xl p-4 transition hover:bg-line/30 focus-visible:outline-2 focus-visible:outline-ring sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{student.fullName}</span>
                  {student.isActive ? null : <Badge tone="grey">Left{student.leftOn ? ` on ${formatDate(student.leftOn)}` : ""}</Badge>}
                </div>
                <p className="mt-1 text-sm text-muted">{student.class.name}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {students.length === LIST_LIMIT ? <p className="mt-4 text-center text-sm text-muted">Showing the first {LIST_LIMIT}. Choose a class to narrow the list.</p> : null}
    </AppShell>
  );
}
