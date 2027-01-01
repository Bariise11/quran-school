import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireRole } from "@/lib/dal";
import { getStudentFees, getStudentPayments, schoolCurrency } from "@/lib/fees/fees";
import { PAYMENT_METHOD_LABELS } from "@/lib/fees/labels";
import { centsToInput, formatMoney } from "@/lib/fees/money";
import { getStudentAdminDetails } from "@/lib/school/admin-school";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { parseId } from "@/lib/school/validation";
import { AppShell, Card, PageHeader, linkPrimary } from "../../../../_components/app-shell";
import { Notice } from "../../../../_components/form-ui";
import { Badge, BackLink, Loading, formatDate } from "../../../../_components/page-bits";
import { FINANCE_DONE, StateBadge, isFinanceDoneKey } from "../../../finance/finance-bits";
import { AddChargeForm, CancelChargeForm, MonthlyFeeForm } from "../../../finance/finance-forms";

export const metadata: Metadata = { title: "Student fees" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function StudentFeesPage(props: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <StudentFees {...props} />
    </Suspense>
  );
}

async function StudentFees({ params, searchParams }: Props) {
  const admin = await requireRole("ADMIN");
  const studentId = parseId((await params).id);
  if (!studentId) notFound();
  const student = await getStudentAdminDetails(admin, studentId);
  if (!student) notFound();
  const { done: doneKey } = await searchParams;
  const done = isFinanceDoneKey(doneKey) ? FINANCE_DONE[doneKey] : null;

  const today = await schoolToday();
  const [fees, payments, currency] = await Promise.all([getStudentFees(admin, studentId), getStudentPayments(admin, studentId), schoolCurrency()]);
  const money = (cents: number) => formatMoney(cents, currency);

  return (
    <AppShell role="ADMIN" current="/admin/students" title="Student fees" wide>
      <BackLink href={`/admin/students/${student.id}`}>{student.fullName}</BackLink>
      <PageHeader
        title={`${student.fullName}: fees`}
        intro={`${student.admissionNo}${student.class ? ` · ${student.class.name}` : ""}${student.isActive ? "" : " · has left the school"}`}
        action={
          <Link href={`/admin/finance/payments/new?student=${student.id}`} className={linkPrimary}>
            Record a payment
          </Link>
        }
      />
      {done ? (
        <div className="mb-5">
          <Notice tone="success">{done}</Notice>
        </div>
      ) : null}

      <dl className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Charged" value={money(fees.chargedCents)} />
        <Stat label="Paid" value={money(fees.paidCents)} />
        <Stat label="Still owed" value={money(fees.balanceCents)} red={fees.balanceCents > 0 && fees.charges.some((c) => c.state === "OVERDUE")} />
      </dl>

      <div className="flex flex-col gap-6">
        <Card title="Charges">
          {fees.charges.length === 0 ? (
            <p className="text-muted">No charge yet. Make the month&apos;s charges on the Finance page, or add one below.</p>
          ) : (
            <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs text-muted">
                  <tr>
                    <th scope="col" className="py-2 pr-4 font-medium">Charge</th>
                    <th scope="col" className="px-4 py-2 font-medium">Due</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Amount</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Paid</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Balance</th>
                    <th scope="col" className="px-4 py-2 font-medium">Status</th>
                    <th scope="col" className="py-2 pl-4 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {fees.charges.map((charge) => (
                    <tr key={charge.id} className="align-top">
                      <th scope="row" className={`py-3 pr-4 text-left font-medium ${charge.state === "CANCELLED" ? "text-muted line-through" : ""}`}>
                        {charge.label}
                        {charge.state === "CANCELLED" && charge.cancelReason ? <span className="block text-xs font-normal no-underline">Cancelled: {charge.cancelReason}</span> : null}
                      </th>
                      <td className="px-4 py-3 whitespace-nowrap">{formatDate(charge.dueOn)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{money(charge.amountCents)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{charge.state === "CANCELLED" ? "—" : money(charge.paidCents)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{charge.state === "CANCELLED" ? "—" : money(charge.balanceCents)}</td>
                      <td className="px-4 py-3">
                        <StateBadge state={charge.state} />
                      </td>
                      <td className="min-w-36 py-3 pl-4">{charge.state !== "CANCELLED" && charge.paidCents === 0 ? <CancelChargeForm studentId={student.id} chargeId={charge.id} /> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* the same charges as cards on a phone */}
            <ul className="flex flex-col gap-3 md:hidden">
              {fees.charges.map((charge) => (
                <li key={charge.id} className="rounded-xl border border-line p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className={`font-medium break-words ${charge.state === "CANCELLED" ? "text-muted line-through" : ""}`}>{charge.label}</span>
                    <StateBadge state={charge.state} />
                  </div>
                  {charge.state === "CANCELLED" && charge.cancelReason ? <p className="mt-0.5 text-sm text-muted">Cancelled: {charge.cancelReason}</p> : null}
                  <p className="mt-1 text-sm text-muted">Due {formatDate(charge.dueOn)}</p>
                  {charge.state === "CANCELLED" ? (
                    <p className="mt-2 text-sm">{money(charge.amountCents)}</p>
                  ) : (
                    <p className="mt-2 text-sm">
                      {money(charge.amountCents)} · paid {money(charge.paidCents)} · <span className="font-medium">balance {money(charge.balanceCents)}</span>
                    </p>
                  )}
                  {charge.state !== "CANCELLED" && charge.paidCents === 0 ? (
                    <div className="mt-3">
                      <CancelChargeForm studentId={student.id} chargeId={charge.id} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            </>
          )}
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Monthly fee">
            <MonthlyFeeForm studentId={student.id} current={student.monthlyFeeCents === null ? "" : centsToInput(student.monthlyFeeCents)} />
            <p className="mt-3 text-sm text-muted">{student.monthlyFeeCents === null ? "No fee is set, so this student gets no charge when the month's charges are made." : `${money(student.monthlyFeeCents)} a month. Used when the month's charges are made.`}</p>
          </Card>
          <Card title="Add a charge">
            {student.isActive ? (
              <AddChargeForm studentId={student.id} defaultAmount={student.monthlyFeeCents === null ? "" : centsToInput(student.monthlyFeeCents)} defaultDueOn={isoDay(today)} />
            ) : (
              <p className="text-muted">This student has left, so no new charge can be made. What is still owed can be paid.</p>
            )}
          </Card>
        </div>

        <Card title="Payments">
          {payments.length === 0 ? (
            <p className="text-muted">No payment has been recorded for this student.</p>
          ) : (
            <ul className="divide-y divide-line">
              {payments.map((payment) => (
                <li key={`${payment.paymentId}-${payment.chargeLabel}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <Link href={`/admin/finance/payments/${payment.paymentId}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                      {payment.receiptNo}
                    </Link>
                    <p className="text-sm text-muted">
                      {formatDate(payment.paidOn)} · {PAYMENT_METHOD_LABELS[payment.method]} · for {payment.chargeLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {payment.status === "VOIDED" ? <Badge tone="red">Voided</Badge> : null}
                    <span className={`font-medium tabular-nums ${payment.status === "VOIDED" ? "text-muted line-through" : ""}`}>{money(payment.amountCents)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </AppShell>
  );
}

function Stat({ label, value, red = false }: { label: string; value: string; red?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${red ? "text-danger" : ""}`}>{value}</dd>
    </div>
  );
}
