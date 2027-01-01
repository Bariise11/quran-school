import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getOpenCharges, mainGuardianName, schoolCurrency } from "@/lib/fees/fees";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { pageStudentTable } from "@/lib/school/student-table";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, PageHeader, linkQuiet } from "../../../../_components/app-shell";
import { inputClass } from "../../../../_components/form-ui";
import { BackLink, Loading, formatDate } from "../../../../_components/page-bits";
import { RecordPaymentForm } from "../../finance-forms";

export const metadata: Metadata = { title: "Record a payment" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const MAX_STUDENTS = 10;

export default function NewPaymentPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <NewPayment {...props} />
    </Suspense>
  );
}

async function NewPayment({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  // The students of this payment are in the address (?student=4&student=9), so the page can be bookmarked and works without JavaScript.
  const asked = [query.student ?? []].flat();
  const ids = [...new Set(asked.map((value) => parseId(value)).filter((id): id is number => id !== null))].slice(0, MAX_STUDENTS);
  const search = (typeof query.q === "string" ? query.q : "").trim().slice(0, 80);

  const today = await schoolToday();
  const [groups, currency, found, payer] = await Promise.all([
    getOpenCharges(admin, ids),
    schoolCurrency(),
    search === "" ? null : pageStudentTable(admin, { search }),
    ids.length > 0 ? mainGuardianName(admin, ids[0]) : null,
  ]);
  const chosen = groups.map((group) => group.student.id);

  const hrefWith = (students: number[], q = "") => {
    const params = new URLSearchParams();
    for (const id of students) params.append("student", String(id));
    if (q) params.set("q", q);
    const qs = params.toString();
    return qs ? `/admin/finance/payments/new?${qs}` : "/admin/finance/payments/new";
  };
  const candidates = (found?.rows ?? []).filter((row) => !chosen.includes(row.id)).slice(0, 8);

  return (
    <AppShell role="ADMIN" current="/admin/finance" title="Record a payment">
      <BackLink href="/admin/finance">Finance</BackLink>
      <PageHeader title="Record a payment" intro="Choose the student, then type how much was paid towards each charge." />

      <div className="flex flex-col gap-6">
        <Card title="Students">
          {groups.length > 0 ? (
            <ul className="mb-5 flex flex-wrap gap-2">
              {groups.map((group) => (
                <li key={group.student.id} className="flex items-center gap-1 rounded-full border border-line bg-background py-1 pr-1 pl-4 text-sm">
                  <span className="font-medium">{group.student.fullName}</span>
                  <span className="text-muted">· {group.student.admissionNo}</span>
                  <Link href={hrefWith(chosen.filter((id) => id !== group.student.id))} aria-label={`Remove ${group.student.fullName}`} className="flex size-8 items-center justify-center rounded-full text-muted transition hover:bg-line/60 focus-visible:outline-2 focus-visible:outline-ring">
                    ✕
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}

          {/* A plain GET form: it works without JavaScript. The students already chosen travel along. */}
          <form method="get" role="search" className="flex flex-wrap items-end gap-3">
            {chosen.map((id) => (
              <input key={id} type="hidden" name="student" value={id} />
            ))}
            <div className="min-w-56 flex-1">
              <label htmlFor="q" className="mb-1.5 block text-sm font-medium">
                {groups.length === 0 ? "Find the student" : "Add a brother or sister"}
              </label>
              <input id="q" name="q" type="search" defaultValue={search} maxLength={80} placeholder="Name or admission no." className={inputClass(false)} />
            </div>
            <button type="submit" className={`${linkQuiet} h-12`}>
              Search
            </button>
          </form>

          {found ? (
            candidates.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No other student matches “{search}”.</p>
            ) : (
              <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
                {candidates.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-medium break-words">{row.fullName}</p>
                      <p className="text-sm text-muted">
                        {row.admissionNo}
                        {row.className ? ` · ${row.className}` : ""}
                        {row.guardian ? ` · ${row.guardian.name}` : ""}
                      </p>
                    </div>
                    <Link href={hrefWith([...chosen, row.id])} className={`${linkQuiet} h-9`}>
                      {chosen.length === 0 ? "Choose" : "Add"}
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : null}
          {groups.length === 0 && !found ? <p className="mt-4 text-sm text-muted">Type part of a name or an admission number.</p> : null}
        </Card>

        {groups.length > 0 ? (
          <Card title="Payment">
            <RecordPaymentForm
              key={chosen.join(",")}
              currency={currency}
              defaults={{ payerName: payer ?? "", paidOn: isoDay(today) }}
              groups={groups.map((group) => ({
                student: group.student,
                charges: group.charges.map((charge) => ({ id: charge.id, label: charge.label, dueOn: isoDay(charge.dueOn), dueLabel: formatDate(charge.dueOn), balanceCents: charge.balanceCents, state: charge.state })),
              }))}
            />
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
