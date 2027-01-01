import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { PROGRAM_LABELS } from "@/lib/school/labels";
import { STUDENT_SEARCH_MAX, STUDENT_SORTS, STUDENT_TABLE_CAP, pageStudentTable, type SortDirection, type StudentSort, type StudentTableFilter, type StudentTableRow } from "@/lib/school/student-table";
import { PROGRAMS, parseId } from "@/lib/school/validation";
import { AppShell, PageHeader, linkPrimary, linkQuiet } from "../../_components/app-shell";
import { Notice, inputClass } from "../../_components/form-ui";
import { Badge, Loading, formatDate } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";
import { ColumnsMenu, FilterSelect } from "./list-controls";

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

const STATUSES = { all: "All", active: "Active", left: "Left" } as const;
const ARCHIVED = { all: "All", no: "Not archived", yes: "Archived" } as const;
type Status = keyof typeof STATUSES;
type Archived = keyof typeof ARCHIVED;

const COLUMN_LABELS: Record<StudentSort, string> = { name: "Name", admission: "Admission no.", program: "Program", class: "Class", guardian: "Guardians", enrolled: "Enrolled on", status: "Status" };

async function Students({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");

  // Everything in the address is untrusted text: each part is checked against the allowed values.
  const search = text("q").trim().slice(0, STUDENT_SEARCH_MAX);
  const status: Status = text("status") in STATUSES ? (text("status") as Status) : "all";
  const archived: Archived = text("archived") in ARCHIVED ? (text("archived") as Archived) : "all";
  const program = PROGRAMS.find((item) => item === text("program")) ?? (text("program") === "none" ? ("none" as const) : undefined);
  const classId = text("class") === "none" ? ("none" as const) : (parseId(text("class")) ?? undefined);
  const sort: StudentSort = STUDENT_SORTS.find((item) => item === text("sort")) ?? "name";
  const dir: SortDirection = text("dir") === "desc" ? "desc" : "asc";
  const wantedPage = Number(text("page")) || 1;
  const done = isSchoolDoneKey(query.done) ? SCHOOL_DONE[query.done] : null;

  const filter: StudentTableFilter = { search, status, archived, program, classId, sort, dir, page: wantedPage };
  const [result, classes] = await Promise.all([pageStudentTable(admin, filter), listClassesFor(admin)]);
  const filtered = search !== "" || status !== "all" || archived !== "all" || program !== undefined || classId !== undefined;

  // A link to the same list with some parts changed (another page, another sort), keeping the rest.
  const href = (change: { page?: number; sort?: StudentSort; dir?: SortDirection }) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status !== "all") params.set("status", status);
    if (program) params.set("program", program);
    if (classId !== undefined) params.set("class", String(classId));
    if (archived !== "all") params.set("archived", archived);
    const nextSort = change.sort ?? sort;
    if (nextSort !== "name" || (change.dir ?? dir) !== "asc") {
      params.set("sort", nextSort);
      params.set("dir", change.dir ?? dir);
    }
    if (change.page && change.page > 1) params.set("page", String(change.page));
    const qs = params.toString();
    return qs ? `/admin/students?${qs}` : "/admin/students";
  };
  // Choosing the column that is already sorted flips the direction; another column starts A to Z.
  const sortHref = (column: StudentSort) => href(column === sort ? { sort: column, dir: dir === "asc" ? "desc" : "asc" } : { sort: column, dir: "asc" });

  return (
    <AppShell role="ADMIN" current="/admin/students" title="Students" wide>
      <PageHeader
        title="Students"
        action={
          <Link href="/admin/students/new" className={`${linkPrimary} gap-2`}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="size-4">
              <path d="M10 4v12M4 10h12" />
            </svg>
            New student
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      {/* A plain GET form: it works without JavaScript and keeps the address shareable. */}
      <form method="get" role="search" className="mb-3 flex flex-wrap items-end gap-3">
        {sort !== "name" || dir !== "asc" ? (
          <>
            <input type="hidden" name="sort" value={sort} />
            <input type="hidden" name="dir" value={dir} />
          </>
        ) : null}
        <div className="relative min-w-56 flex-[3]">
          <label htmlFor="q" className="sr-only">
            Search by name or admission number
          </label>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted">
            <circle cx="9" cy="9" r="5.5" />
            <path d="m13.5 13.5 3 3" />
          </svg>
          <input id="q" name="q" type="search" defaultValue={search} maxLength={STUDENT_SEARCH_MAX} placeholder="Search by name or admission no." className={`${inputClass(false)} pl-11`} />
        </div>
        <FilterSelect id="status" name="status" label="Status" defaultValue={status}>
          {(Object.keys(STATUSES) as Status[]).map((key) => (
            <option key={key} value={key}>
              {STATUSES[key]}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect id="program" name="program" label="Program" defaultValue={program ?? ""}>
          <option value="">All</option>
          {PROGRAMS.map((item) => (
            <option key={item} value={item}>
              {PROGRAM_LABELS[item]}
            </option>
          ))}
          <option value="none">Not set</option>
        </FilterSelect>
        <FilterSelect id="class" name="class" label="Class" defaultValue={classId === undefined ? "" : String(classId)}>
          <option value="">All</option>
          {classes.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.isActive ? "" : " (not active)"}
            </option>
          ))}
          <option value="none">No class yet</option>
        </FilterSelect>
        <FilterSelect id="archived" name="archived" label="Archived" defaultValue={archived}>
          {(Object.keys(ARCHIVED) as Archived[]).map((key) => (
            <option key={key} value={key}>
              {ARCHIVED[key]}
            </option>
          ))}
        </FilterSelect>
        <button type="submit" className={`${linkQuiet} h-12`}>
          Show
        </button>
        {filtered ? (
          <Link href="/admin/students" className="flex h-12 items-center px-1 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            Clear
          </Link>
        ) : null}
      </form>

      <div className="mb-3 flex justify-end">
        <ColumnsMenu />
      </div>

      {result.total === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
          <p className="font-medium">{filtered ? "No student matches" : "No students yet"}</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{filtered ? "Try a shorter name, or clear the filters." : "Add the first student. A class can be chosen now or later."}</p>
          {filtered ? null : (
            <Link href="/admin/students/new" className={`${linkPrimary} mt-4`}>
              New student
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
                  {STUDENT_SORTS.map((column) => (
                    <th key={column} scope="col" data-col={column === "name" ? undefined : column} aria-sort={column === sort ? (dir === "asc" ? "ascending" : "descending") : undefined} className="px-4 py-3 font-medium whitespace-nowrap">
                      <Link href={sortHref(column)} className="-mx-1 inline-flex items-center gap-1.5 rounded px-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                        {COLUMN_LABELS[column]}
                        <span aria-hidden="true" className={column === sort ? "text-foreground" : "opacity-50"}>
                          {column === sort ? (dir === "asc" ? "↑" : "↓") : "↕"}
                        </span>
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((student) => (
                  <tr key={student.id} className="align-middle hover:bg-background">
                    <th scope="row" className="px-4 py-3.5 text-left font-medium">
                      <Link href={`/admin/students/${student.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                        {student.fullName}
                      </Link>
                    </th>
                    <td data-col="admission" className="px-4 py-3.5 whitespace-nowrap">
                      {student.admissionNo}
                    </td>
                    <td data-col="program" className="px-4 py-3.5">
                      {student.program ? <Badge>{PROGRAM_LABELS[student.program]}</Badge> : <Dash />}
                    </td>
                    <td data-col="class" className="px-4 py-3.5">
                      {student.className ?? <Dash />}
                    </td>
                    <td data-col="guardian" className="px-4 py-3.5">
                      <Guardian guardian={student.guardian} />
                    </td>
                    <td data-col="enrolled" className="px-4 py-3.5 whitespace-nowrap">
                      {formatDate(student.joinedOn)}
                    </td>
                    <td data-col="status" className="px-4 py-3.5">
                      <StudentStatus student={student} />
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
                    <StudentStatus student={student} />
                  </div>
                  <p className="mt-0.5 text-sm text-muted">{student.admissionNo}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    {student.program ? <Badge>{PROGRAM_LABELS[student.program]}</Badge> : null}
                    <span className="text-muted">{student.className ?? "No class"}</span>
                  </div>
                  {student.guardian ? (
                    <p className="mt-2 text-sm text-muted">
                      {student.guardian.name}
                      {student.guardian.phone ? ` · ${student.guardian.phone}` : ""}
                    </p>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>

          {result.capped ? <p className="mt-4 text-center text-sm text-muted">Only the first {STUDENT_TABLE_CAP} matches are listed. Use the search or a filter to narrow the list.</p> : null}
          <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-muted" aria-live="polite">
              Showing {result.from}–{result.to} of {result.total}
            </p>
            <div className="flex items-center gap-2">
              <PageLink href={result.page > 1 ? href({ page: result.page - 1 }) : null}>Previous</PageLink>
              <span className="min-w-24 text-center text-muted">
                Page {result.page} of {result.pages}
              </span>
              <PageLink href={result.page < result.pages ? href({ page: result.page + 1 }) : null}>Next</PageLink>
            </div>
          </nav>
        </>
      )}
    </AppShell>
  );
}

const Dash = () => <span className="text-muted">—</span>;

// The main guardian's name, with the phone under it. "+1 more" when there are other guardians.
function Guardian({ guardian }: { guardian: StudentTableRow["guardian"] }) {
  if (!guardian) return <Dash />;
  return (
    <div>
      <div>
        {guardian.name}
        {guardian.more > 0 ? <span className="ml-1.5 text-xs text-muted">+{guardian.more} more</span> : null}
      </div>
      {guardian.phone ? <div className="text-xs text-muted">{guardian.phone}</div> : null}
    </div>
  );
}

function StudentStatus({ student }: { student: StudentTableRow }) {
  return student.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Left{student.leftOn ? ` ${formatDate(student.leftOn)}` : ""}</Badge>;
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
