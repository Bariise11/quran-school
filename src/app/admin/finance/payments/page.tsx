import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { PAYMENT_SEARCH_MAX, listPayments, schoolCurrency } from "@/lib/fees/fees";
import { PAYMENT_METHOD_LABELS } from "@/lib/fees/labels";
import { formatMoney } from "@/lib/fees/money";
import { AppShell, PageHeader, linkPrimary, linkQuiet } from "../../../_components/app-shell";
import { inputClass } from "../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate } from "../../../_components/page-bits";

export const metadata: Metadata = { title: "Payments" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const STATUSES = { all: "All", recorded: "Recorded", voided: "Voided" } as const;
type Status = keyof typeof STATUSES;

export default function PaymentsPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <Payments {...props} />
    </Suspense>
  );
}

async function Payments({ searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const search = text("q").trim().slice(0, PAYMENT_SEARCH_MAX);
  const status: Status = text("status") in STATUSES ? (text("status") as Status) : "all";
  const [result, currency] = await Promise.all([listPayments(admin, { search, status, page: Number(text("page")) || 1 }), schoolCurrency()]);
  const filtered = search !== "" || status !== "all";

  const href = (page: number) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status !== "all") params.set("status", status);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    return qs ? `/admin/finance/payments?${qs}` : "/admin/finance/payments";
  };

  return (
    <AppShell role="ADMIN" current="/admin/finance" title="Payments" wide>
      <BackLink href="/admin/finance">Finance</BackLink>
      <PageHeader
        title="Payments"
        intro="Every payment that was recorded, newest first. A voided payment stays on record."
        action={
          <Link href="/admin/finance/payments/new" className={linkPrimary}>
            Record a payment
          </Link>
        }
      />

      <form method="get" role="search" className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-[2]">
          <label htmlFor="q" className="mb-1.5 block text-xs font-medium text-muted">
            Search
          </label>
          <input id="q" name="q" type="search" defaultValue={search} maxLength={PAYMENT_SEARCH_MAX} placeholder="Receipt number or who paid" className={inputClass(false)} />
        </div>
        <div className="min-w-36 flex-1">
          <label htmlFor="status" className="mb-1.5 block text-xs font-medium text-muted">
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
        <button type="submit" className={`${linkQuiet} h-12`}>
          Show
        </button>
        {filtered ? (
          <Link href="/admin/finance/payments" className="flex h-12 items-center px-1 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            Clear
          </Link>
        ) : null}
      </form>

      {result.total === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center">
          <p className="font-medium">{filtered ? "No payment matches" : "No payments yet"}</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{filtered ? "Try a shorter search, or clear the filter." : "Record the first payment when money is received."}</p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Receipt</th>
                  <th scope="col" className="px-4 py-3 font-medium">Date</th>
                  <th scope="col" className="px-4 py-3 font-medium">Paid by</th>
                  <th scope="col" className="px-4 py-3 font-medium">For</th>
                  <th scope="col" className="px-4 py-3 font-medium">Method</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((payment) => (
                  <tr key={payment.id} className="align-middle hover:bg-background">
                    <th scope="row" className="px-4 py-3 text-left font-medium whitespace-nowrap">
                      <Link href={`/admin/finance/payments/${payment.id}`} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                        {payment.receiptNo}
                      </Link>
                    </th>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(payment.paidOn)}</td>
                    <td className="px-4 py-3">{payment.payerName}</td>
                    <td className="px-4 py-3">{payment.for.join(", ")}</td>
                    <td className="px-4 py-3">{PAYMENT_METHOD_LABELS[payment.method]}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{formatMoney(payment.amountCents, currency)}</td>
                    <td className="px-4 py-3">{payment.status === "VOIDED" ? <Badge tone="red">Voided</Badge> : <Badge tone="green">Recorded</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {result.rows.map((payment) => (
              <li key={payment.id} className="rounded-xl border border-line bg-surface">
                <Link href={`/admin/finance/payments/${payment.id}`} className="block rounded-xl p-4 transition hover:bg-background focus-visible:outline-2 focus-visible:outline-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{payment.receiptNo}</span>
                    {payment.status === "VOIDED" ? <Badge tone="red">Voided</Badge> : <Badge tone="green">Recorded</Badge>}
                  </div>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(payment.amountCents, currency)}</p>
                  <p className="mt-0.5 text-sm text-muted">
                    {formatDate(payment.paidOn)} · {PAYMENT_METHOD_LABELS[payment.method]} · {payment.payerName}
                  </p>
                  <p className="text-sm text-muted">{payment.for.join(", ")}</p>
                </Link>
              </li>
            ))}
          </ul>
          <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-muted" aria-live="polite">
              Showing {result.from}–{result.to} of {result.total}
            </p>
            <div className="flex items-center gap-2">
              <PageLink href={result.page > 1 ? href(result.page - 1) : null}>Previous</PageLink>
              <span className="min-w-24 text-center text-muted">
                Page {result.page} of {result.pages}
              </span>
              <PageLink href={result.page < result.pages ? href(result.page + 1) : null}>Next</PageLink>
            </div>
          </nav>
        </>
      )}
    </AppShell>
  );
}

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
