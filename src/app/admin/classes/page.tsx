import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { listClassesFor } from "@/lib/school/access";
import { AppShell, PageHeader, linkPrimary, linkQuiet } from "../../_components/app-shell";
import { Notice, inputClass } from "../../_components/form-ui";
import { Badge, Loading, studentCount, teachersSummary } from "../../_components/page-bits";
import { SCHOOL_DONE, isSchoolDoneKey } from "../../school-messages";

export const metadata: Metadata = { title: "Classes" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ClassesPage(props: Props) {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <Classes {...props} />
    </Suspense>
  );
}

async function Classes({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const done = isSchoolDoneKey(query.done) ? SCHOOL_DONE[query.done] : null;
  const all = await listClassesFor(admin);
  // There are only a few classes, so the search and the filter work on the list already read.
  const search = (typeof query.q === "string" ? query.q : "").trim().slice(0, 80);
  const status = query.status === "active" || query.status === "inactive" ? query.status : "";
  const classes = all.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()) && (status === "" || c.isActive === (status === "active")));
  const filtered = search !== "" || status !== "";

  return (
    <AppShell role="ADMIN" current="/admin/classes" wide>
      <PageHeader
        title="Classes"
        intro="Create classes and choose who teaches each one."
        action={
          <Link href="/admin/classes/new" className={linkPrimary}>
            Add a class
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      {all.length > 0 ? (
        <form method="get" role="search" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4">
          <div className="min-w-56 flex-[2]">
            <label htmlFor="q" className="mb-1.5 block text-sm font-medium">
              Search by class name
            </label>
            <input id="q" name="q" type="search" defaultValue={search} maxLength={80} placeholder="Type a class name" className={inputClass(false)} />
          </div>
          <div className="min-w-40 flex-1">
            <label htmlFor="status" className="mb-1.5 block text-sm font-medium">
              Status
            </label>
            <select id="status" name="status" defaultValue={status} className={inputClass(false)}>
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="inactive">Not active</option>
            </select>
          </div>
          <button type="submit" className={`${linkQuiet} h-12`}>
            Show
          </button>
          {filtered ? (
            <Link href="/admin/classes" className="flex h-12 items-center px-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
              Clear
            </Link>
          ) : null}
        </form>
      ) : null}

      {classes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
          <p className="font-medium">{filtered ? "No class matches" : "No classes yet"}</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{filtered ? "Try a shorter name, or clear the filters." : "Add the first class, then choose who teaches it."}</p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Class</th>
                  <th scope="col" className="px-4 py-3 font-medium">Teachers</th>
                  <th scope="col" className="px-4 py-3 font-medium">Students</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {classes.map((item) => (
                  <tr key={item.id} className="hover:bg-background">
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      <Link href={`/admin/classes/${item.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                        {item.name}
                      </Link>
                    </th>
                    <td className="px-4 py-3 text-muted">{teachersSummary(item.teachers)}</td>
                    <td className="px-4 py-3 tabular-nums">{item._count.students}</td>
                    <td className="px-4 py-3">{item.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Not active</Badge>}</td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/admin/classes/${item.id}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                        Manage<span className="sr-only"> {item.name}</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {classes.map((item) => (
              <li key={item.id} className="rounded-xl border border-line bg-surface">
                <Link href={`/admin/classes/${item.id}`} className="block rounded-xl p-4 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium break-words">{item.name}</span>
                    {item.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Not active</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-muted">{teachersSummary(item.teachers)}</p>
                  <p className="mt-0.5 text-sm text-muted">{studentCount(item._count.students)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </AppShell>
  );
}
