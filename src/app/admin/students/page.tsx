import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { SEARCH_MAX, listClassesFor, pageStudentsFor } from "@/lib/school/access";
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

const STATUSES = { active: "At the school", left: "Left", all: "All" } as const;
type Status = keyof typeof STATUSES;

async function Students({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const search = text("q").trim().slice(0, SEARCH_MAX);
  const status: Status = text("status") in STATUSES ? (text("status") as Status) : "active";
  const classId = parseId(text("class"));
  const wantedPage = Number(text("page")) || 1;
  const done = isSchoolDoneKey(query.done) ? SCHOOL_DONE[query.done] : null;

  const [result, classes] = await Promise.all([pageStudentsFor(admin, { search, status, classId: classId ?? undefined, page: wantedPage }), listClassesFor(admin)]);
  const filtered = search !== "" || status !== "active" || classId !== null;

  // A link to another page of the same list, keeping the search and the filters.
  const pageHref = (page: number) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status !== "active") params.set("status", status);
    if (classId) params.set("class", String(classId));
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    return qs ? `/admin/students?${qs}` : "/admin/students";
  };

  return (
    <AppShell role="ADMIN" current="/admin/students" title="Students" wide>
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

      {/* A plain GET form: it works without JavaScript and keeps the address shareable. */}
      <form method="get" role="search" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="min-w-56 flex-[2]">
          <label htmlFor="q" className="mb-1.5 block text-sm font-medium">
            Search by name
          </label>
          <input id="q" name="q" type="search" defaultValue={search} maxLength={SEARCH_MAX} placeholder="Type a name" className={inputClass(false)} />
        </div>
        <div className="min-w-40 flex-1">
          <label htmlFor="status" className="mb-1.5 block text-sm font-medium">
            Status
          </label>
          <select id="status" name="status" defaultValue={status} className={inputClass(false)}>
            {(Object.keys(STATUSES) as Status[]).map((key) => (
              <option key={key} value={key}>
                {STATUSES[key]}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-40 flex-1">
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
        {filtered ? (
          <Link href="/admin/students" className="flex h-12 items-center px-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            Clear
          </Link>
        ) : null}
      </form>

      {result.total === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
          <p className="font-medium">{filtered ? "No student matches" : "No students yet"}</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{filtered ? "Try a shorter name, or clear the filters." : "Add the first student and put them in a class."}</p>
          {filtered ? null : (
            <Link href="/admin/students/new" className={`${linkPrimary} mt-4`}>
              Add a student
            </Link>
          )}
        </div>
      ) : (
        <>
          {/* a table on a wide screen, cards on a phone */}
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Student</th>
                  <th scope="col" className="px-4 py-3 font-medium">Class</th>
                  <th scope="col" className="px-4 py-3 font-medium">Joined</th>
                  <th scope="col" className="px-4 py-3 font-medium">Parents</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((student) => (
                  <tr key={student.id} className="hover:bg-background">
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      <Link href={`/admin/students/${student.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                        {student.fullName}
                      </Link>
                    </th>
                    <td className="px-4 py-3">{student.class?.name ?? <span className="text-muted">No class</span>}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted">{formatDate(student.joinedOn)}</td>
                    <td className="px-4 py-3">{student._count.guardians === 0 ? <span className="text-muted">None linked</span> : student._count.guardians}</td>
                    <td className="px-4 py-3">
                      <StudentStatus active={student.isActive} leftOn={student.leftOn} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/admin/students/${student.id}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                        Manage<span className="sr-only"> {student.fullName}</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {result.rows.map((student) => (
              <li key={student.id} className="rounded-xl border border-line bg-surface">
                <Link href={`/admin/students/${student.id}`} className="block rounded-xl p-4 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium break-words">{student.fullName}</span>
                    <StudentStatus active={student.isActive} leftOn={student.leftOn} />
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {student.class?.name ?? "No class"} · {student._count.guardians === 0 ? "No parent linked" : `${student._count.guardians} ${student._count.guardians === 1 ? "parent" : "parents"}`}
                  </p>
                </Link>
              </li>
            ))}
          </ul>

          <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-muted" aria-live="polite">
              Showing {result.from}–{result.to} of {result.total}
            </p>
            <div className="flex items-center gap-2">
              <PageLink href={result.page > 1 ? pageHref(result.page - 1) : null}>Previous</PageLink>
              <span className="min-w-24 text-center text-muted">
                Page {result.page} of {result.pages}
              </span>
              <PageLink href={result.page < result.pages ? pageHref(result.page + 1) : null}>Next</PageLink>
            </div>
          </nav>
        </>
      )}
    </AppShell>
  );
}

function StudentStatus({ active, leftOn }: { active: boolean; leftOn: Date | null }) {
  return active ? <Badge tone="green">At the school</Badge> : <Badge tone="grey">Left{leftOn ? ` ${formatDate(leftOn)}` : ""}</Badge>;
}

// A button-sized link; with no address (first or last page) it is shown dimmed and is not a link.
function PageLink({ href, children }: { href: string | null; children: string }) {
  const style = "flex h-10 items-center rounded-lg border border-field px-4 font-medium";
  return href ? (
    <Link href={href} className={`${style} bg-surface transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring`}>
      {children}
    </Link>
  ) : (
    <span aria-disabled="true" className={`${style} text-muted opacity-50`}>
      {children}
    </span>
  );
}
