import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getReceipt } from "@/lib/fees/fees";
import { PAYMENT_METHOD_LABELS } from "@/lib/fees/labels";
import { formatMoney } from "@/lib/fees/money";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, linkQuiet } from "../../../../_components/app-shell";
import { Notice } from "../../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate } from "../../../../_components/page-bits";
import { FINANCE_DONE, isFinanceDoneKey } from "../../finance-bits";
import { PrintButton, VoidPaymentForm } from "../../finance-forms";

export const metadata: Metadata = { title: "Receipt" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ReceiptPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <Receipt {...props} />
    </Suspense>
  );
}

async function Receipt({ params, searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const paymentId = parseId((await params).id);
  if (!paymentId) notFound();
  const receipt = await getReceipt(admin, paymentId);
  if (!receipt) notFound();
  const { done: doneKey } = await searchParams;
  const done = isFinanceDoneKey(doneKey) ? FINANCE_DONE[doneKey] : null;
  const money = (cents: number) => formatMoney(cents, receipt.currency);
  const voided = receipt.status === "VOIDED";

  return (
    <AppShell role="ADMIN" current="/admin/finance" title="Receipt">
      <div className="print:hidden">
        <BackLink href="/admin/finance/payments">All payments</BackLink>
      </div>
      {done ? (
        <div className="mb-5 print:hidden">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}
      {voided ? (
        <div className="mb-5">
          <Notice tone="error">
            This payment was voided on {receipt.voidedAt ? formatDate(receipt.voidedAt) : ""}
            {receipt.voidedBy ? ` by ${receipt.voidedBy.fullName}` : ""}. Reason: {receipt.voidReason}. It does not count as money received.
          </Notice>
        </div>
      ) : null}

      <div className="flex flex-col gap-6">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-5">
            <div>
              <p className="text-sm text-muted">{receipt.schoolName ?? "Quran School"}</p>
              <h1 className="text-2xl font-semibold tracking-tight">Receipt {receipt.receiptNo}</h1>
            </div>
            {voided ? <Badge tone="red">Voided</Badge> : <Badge tone="green">Recorded</Badge>}
          </div>

          <dl className="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted">Received from</dt>
              <dd className="mt-0.5 font-medium break-words">{receipt.payerName}</dd>
            </div>
            <div>
              <dt className="text-muted">Date received</dt>
              <dd className="mt-0.5">{formatDate(receipt.paidOn)}</dd>
            </div>
            <div>
              <dt className="text-muted">How it was paid</dt>
              <dd className="mt-0.5">{PAYMENT_METHOD_LABELS[receipt.method]}</dd>
            </div>
            <div>
              <dt className="text-muted">Reference</dt>
              <dd className="mt-0.5 break-words">{receipt.reference ?? <span className="text-muted">—</span>}</dd>
            </div>
          </dl>

          <table className="mt-6 w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th scope="col" className="py-2 font-medium">Paid for</th>
                <th scope="col" className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {receipt.allocations.map((item) => (
                <tr key={item.charge.id}>
                  <td className="py-3">
                    <span className="font-medium">{item.charge.label}</span>
                    <span className="block text-muted">{item.charge.student.fullName}</span>
                  </td>
                  <td className="py-3 text-right align-top tabular-nums">{money(item.amountCents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-foreground/20">
                <th scope="row" className="pt-3 text-left text-base font-semibold">Total received</th>
                <td className="pt-3 text-right text-xl font-semibold tabular-nums">{money(receipt.amountCents)}</td>
              </tr>
            </tfoot>
          </table>

          <p className="mt-6 text-xs text-muted">Recorded by {receipt.createdBy.fullName}.</p>
        </Card>

        <div className="flex flex-wrap items-start gap-3 print:hidden">
          <PrintButton />
          <Link href="/admin/finance/payments/new" className={linkQuiet}>
            Record another payment
          </Link>
        </div>
        {voided ? null : <VoidPaymentForm paymentId={receipt.id} />}
      </div>
    </AppShell>
  );
}
