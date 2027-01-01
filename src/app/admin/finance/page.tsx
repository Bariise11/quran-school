import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { feeTotals, paymentStatusList, schoolCurrency, type MonthStatus } from "@/lib/fees/fees";
import { CHARGE_STATE_LABELS } from "@/lib/fees/labels";
import { formatMoney } from "@/lib/fees/money";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { AppShell, Card, PageHeader, linkPrimary, linkQuiet } from "../../_components/app-shell";
import { Notice, inputClass } from "../../_components/form-ui";
import { Loading } from "../../_components/page-bits";
import { FINANCE_DONE, StateBadge, isFinanceDoneKey, isMonth, monthLabel, shiftMonth } from "./finance-bits";
import { GenerateChargesForm } from "./finance-forms";

export const metadata: Metadata = { title: "Finance" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const PAGE_SIZE = 25;
const STATES = Object.keys(CHARGE_STATE_LABELS).filter((key) => key !== "CANCELLED") as MonthStatus[];

export default function FinancePage(props: Props) {
  return (
    // Finding out who is signed in reads the cookie, so everything sits behind Suspense.
    <Suspense fallback={<Loading />}>
      <Finance {...props} />
    </Suspense>
  );
}

async function Finance({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const today = await schoolToday();
  const thisMonth = isoDay(today).slice(0, 7);

  // Everything in the address is untrusted text: each part is checked against the allowed values.
  const month = isMonth(text("month")) ? text("month") : thisMonth;
  const search = text("q").trim().slice(0, 80);
  const state = STATES.find((item) => item === text("state"));
  const wantedPage = Number(text("page")) || 1;
  const number = (key: string) => (/^\d{1,6}$/.test(text(key)) ? Number(text(key)) : 0);
  const done = isFinanceDoneKey(query.done) ? FINANCE_DONE[query.done] : null;

  const from = new Date(`${month}-01T00:00:00.000Z`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
  const [everyone, totals, currency] = await Promise.all([paymentStatusList(admin, month), feeTotals(admin, { from, to }), schoolCurrency()]);

  const needle = search.toLowerCase();
  const rows = everyone.filter((row) => (!state || row.state === state) && (needle === "" || row.fullName.toLowerCase().includes(needle) || row.admissionNo.toLowerCase().includes(needle)));
  const pages = Math.max(Math.ceil(rows.length / PAGE_SIZE), 1);
  const page = Math.min(Math.max(Math.trunc(wantedPage) || 1, 1), pages);
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filtered = search !== "" || state !== undefined;

  const charged = everyone.reduce((sum, row) => sum + row.chargedCents, 0);
  const paid = everyone.reduce((sum, row) => sum + row.paidCents, 0);
  const money = (cents: number) => formatMoney(cents, currency);

  const href = (change: { month?: string; page?: number }) => {
    const params = new URLSearchParams();
    const nextMonth = change.month ?? month;
    if (nextMonth !== thisMonth) params.set("month", nextMonth);
    if (search) params.set("q", search);
    if (state) params.set("state", state);
    if (change.page && change.page > 1) params.set("page", String(change.page));
    const qs = params.toString();
    return qs ? `/admin/finance?${qs}` : "/admin/finance";
  };

  return (
    <AppShell role="ADMIN" current="/admin/finance" wide>
      <PageHeader
        title="Finance"
        intro="What each student owes and has paid. Amounts are in the school currency."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/finance/payments" className={linkQuiet}>
              All payments
            </Link>
            <Link href="/admin/finance/payments/new" className={linkPrimary}>
              Record a payment
            </Link>
          </div>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      {query.done === "chargesMade" ? (
        <div className="mb-5">
          <Notice tone="success">
            {number("made")} {number("made") === 1 ? "charge was" : "charges were"} made for {monthLabel(month)}.
            {number("skipped") > 0 ? ` ${number("skipped")} already had one.` : ""}
            {number("nofee") > 0 ? ` ${number("nofee")} ${number("nofee") === 1 ? "student has" : "students have"} no monthly fee set, so no charge was made. Set it on the student's fees page.` : ""}
          </Notice>
        </div>
      ) : null}

      <nav aria-label="Month" className="mb-4 flex flex-wrap items-center gap-3">
        <Link href={href({ month: shiftMonth(month, -1), page: 1 })} aria-label="Previous month" className="flex h-10 items-center rounded-lg border border-field bg-surface px-3 text-sm font-medium transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring">
          ←
        </Link>
        <h2 className="min-w-44 text-center text-lg font-semibold">{monthLabel(month)}</h2>
        <Link href={href({ month: shiftMonth(month, 1), page: 1 })} aria-label="Next month" className="flex h-10 items-center rounded-lg border border-field bg-surface px-3 text-sm font-medium transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-ring">
          →
        </Link>
        {month !== thisMonth ? (
          <Link href="/admin/finance" className="text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            This month
          </Link>
        ) : null}
      </nav>

      <dl className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={`Charged for ${monthLabel(month)}`} value={money(charged)} />
        <Stat label="Paid towards it" value={money(paid)} />
        <Stat label="Still to pay for the month" value={money(charged - paid)} />
        <Stat label="Overdue, all months" value={money(totals.overdueCents)} tone={totals.overdueCents > 0 ? "red" : undefined} />
      </dl>

      <Card title="Make the month's charges" className="mb-6">
        <GenerateChargesForm month={month} dueOn={`${month}-10`} monthLabel={monthLabel(month)} />
      </Card>

      <section aria-label="Payment status of each student">
          {/* A plain GET form: it works without JavaScript and keeps the address shareable. */}
          <form method="get" role="search" className="mb-3 flex flex-wrap items-end gap-3">
            <input type="hidden" name="month" value={month} />
            <div className="min-w-48 flex-[2]">
              <label htmlFor="q" className="mb-1.5 block text-xs font-medium text-muted">
                Search
              </label>
              <input id="q" name="q" type="search" defaultValue={search} maxLength={80} placeholder="Name or admission no." className={inputClass(false)} />
            </div>
            <div className="min-w-36 flex-1">
              <label htmlFor="state" className="mb-1.5 block text-xs font-medium text-muted">
                Status
              </label>
              <select id="state" name="state" defaultValue={state ?? ""} className={inputClass(false)}>
                <option value="">All</option>
                {STATES.map((item) => (
                  <option key={item} value={item}>
                    {CHARGE_STATE_LABELS[item]}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className={`${linkQuiet} h-12`}>
              Show
            </button>
            {filtered ? (
              <Link href={month !== thisMonth ? `/admin/finance?month=${month}` : "/admin/finance"} className="flex h-12 items-center px-1 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                Clear
              </Link>
            ) : null}
          </form>

          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
              <p className="font-medium">{filtered ? "No student matches" : "No students to show for this month"}</p>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{filtered ? "Try a shorter name, or clear the filter." : "Students appear here once they are at the school. Use “Make the month's charges” after setting each student's monthly fee."}</p>
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
                <table className="w-full text-sm">
                  <thead className="bg-background text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">Student</th>
                      <th scope="col" className="px-4 py-3 font-medium">Class</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Charged</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Paid</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Balance</th>
                      <th scope="col" className="px-4 py-3 font-medium">Status</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {shown.map((row) => (
                      <tr key={row.studentId} className="align-middle hover:bg-background">
                        <th scope="row" className="px-4 py-3 text-left font-medium">
                          <Link href={`/admin/students/${row.studentId}/fees`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                            {row.fullName}
                          </Link>
                          <span className="block text-xs font-normal whitespace-nowrap text-muted">{row.admissionNo}</span>
                        </th>
                        <td className="px-4 py-3">{row.className ?? <span className="text-muted">—</span>}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{row.state === "NO_CHARGE" ? <span className="text-muted">—</span> : money(row.chargedCents)}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{row.state === "NO_CHARGE" ? <span className="text-muted">—</span> : money(row.paidCents)}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{row.state === "NO_CHARGE" ? <span className="text-muted">—</span> : money(row.balanceCents)}</td>
                        <td className="px-4 py-3">
                          <StateBadge state={row.state} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {row.balanceCents > 0 ? (
                            <Link href={`/admin/finance/payments/new?student=${row.studentId}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                              Record payment<span className="sr-only"> for {row.fullName}</span>
                            </Link>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-col gap-3 md:hidden">
                {shown.map((row) => (
                  <li key={row.studentId} className="rounded-xl border border-line bg-surface p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link href={`/admin/students/${row.studentId}/fees`} className="font-medium break-words underline-offset-4 hover:underline">
                        {row.fullName}
                      </Link>
                      <StateBadge state={row.state} />
                    </div>
                    <p className="mt-0.5 text-sm text-muted">
                      {row.admissionNo}
                      {row.className ? ` · ${row.className}` : ""}
                    </p>
                    {row.state === "NO_CHARGE" ? null : (
                      <p className="mt-2 text-sm">
                        Charged {money(row.chargedCents)} · paid {money(row.paidCents)} · <span className="font-medium">balance {money(row.balanceCents)}</span>
                      </p>
                    )}
                    {row.balanceCents > 0 ? (
                      <Link href={`/admin/finance/payments/new?student=${row.studentId}`} className="mt-2 inline-block text-sm font-medium underline underline-offset-4">
                        Record payment
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
              <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <p className="text-muted" aria-live="polite">
                  Showing {(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + shown.length} of {rows.length}
                </p>
                <div className="flex items-center gap-2">
                  <PageLink href={page > 1 ? href({ page: page - 1 }) : null}>Previous</PageLink>
                  <span className="min-w-24 text-center text-muted">
                    Page {page} of {pages}
                  </span>
                  <PageLink href={page < pages ? href({ page: page + 1 }) : null}>Next</PageLink>
                </div>
              </nav>
            </>
          )}
      </section>
    </AppShell>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "red" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "red" ? "text-danger" : ""}`}>{value}</dd>
    </div>
  );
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
