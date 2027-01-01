"use client";

import { useActionState, useId, useRef, useState } from "react";
import { centsToInput, formatMoney, parseAmount } from "@/lib/fees/money";
import { PAYMENT_METHOD_LABELS } from "@/lib/fees/labels";
import { Field, Notice, errorProps, inputClass } from "../../_components/form-ui";
import { SubmitButton } from "../../_components/submit-button";
import type { AdminFormState } from "../users/form-state";
import { addChargeAction, cancelChargeAction, generateChargesAction, recordPaymentAction, setMonthlyFeeAction, voidPaymentAction } from "./actions";

type Errors = Record<string, string[] | undefined>;

// ---------- make the month's charges ----------

export function GenerateChargesForm({ month, dueOn, monthLabel }: { month: string; dueOn: string; monthLabel: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(generateChargesAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { month, dueOn };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <Field id="genMonth" label="Month" errors={errors.month}>
          <input id="genMonth" name="month" type="month" defaultValue={values.month} {...errorProps(errors, "month")} className={inputClass(!!errors.month)} />
        </Field>
        <Field id="genDueOn" label="Due date" errors={errors.dueOn}>
          <input id="genDueOn" name="dueOn" type="date" defaultValue={values.dueOn} {...errorProps(errors, "dueOn")} className={inputClass(!!errors.dueOn)} />
        </Field>
      </div>
      <p className="max-w-2xl text-sm text-muted">Makes one tuition charge for every student at the school who has a monthly fee. A student who already has the month&apos;s charge is skipped, so it is safe to run twice.</p>
      <div className="sm:w-80">
        <SubmitButton pendingLabel="Making charges…">Make the charges for {monthLabel}</SubmitButton>
      </div>
    </form>
  );
}

// ---------- record a payment ----------

export type PaymentGroup = {
  student: { id: number; fullName: string; admissionNo: string };
  charges: { id: number; label: string; dueOn: string; dueLabel: string; balanceCents: number; state: string }[];
};

// The amount paid is typed next to each charge. The total is worked out from those boxes (here as a
// preview, and again on the server when it is saved), so the total and the pieces can never disagree.
export function RecordPaymentForm({ groups, currency, defaults }: { groups: PaymentGroup[]; currency: string; defaults: { payerName: string; paidOn: string } }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(recordPaymentAction, {});
  const errors: Errors = state.fieldErrors ?? {};
  const values = state.values ?? { payerName: defaults.payerName, paidOn: defaults.paidOn, method: "CASH", reference: "" };
  const formRef = useRef<HTMLFormElement>(null);

  const totalOf = (read: (name: string) => string) =>
    groups.flatMap((g) => g.charges).reduce((sum, charge) => {
      const parsed = parseAmount(read(`amount_${charge.id}`));
      return parsed.ok ? sum + parsed.cents : sum;
    }, 0);
  const [total, setTotal] = useState(() => totalOf((name) => values[name] ?? ""));
  const recalculate = () => {
    const form = formRef.current;
    if (form) setTotal(totalOf((name) => (form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? ""));
  };
  const payInFull = (chargeId: number, balanceCents: number) => {
    const input = formRef.current?.elements.namedItem(`amount_${chargeId}`) as HTMLInputElement | null;
    if (input) input.value = centsToInput(balanceCents);
    recalculate();
  };

  return (
    <form ref={formRef} action={formAction} noValidate onInput={recalculate} className="flex flex-col gap-6">
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}

      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Field id="payerName" label="Paid by" errors={errors.payerName}>
          <input id="payerName" name="payerName" type="text" autoComplete="off" defaultValue={values.payerName} {...errorProps(errors, "payerName")} className={inputClass(!!errors.payerName)} />
        </Field>
        <Field id="paidOn" label="Date received" errors={errors.paidOn}>
          <input id="paidOn" name="paidOn" type="date" defaultValue={values.paidOn} {...errorProps(errors, "paidOn")} className={inputClass(!!errors.paidOn)} />
        </Field>
        <Field id="method" label="How it was paid" errors={errors.method}>
          <select id="method" name="method" key={values.method} defaultValue={values.method} {...errorProps(errors, "method")} className={inputClass(!!errors.method)}>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="reference" label="Reference" optional errors={errors.reference} hint="For example the bank or mobile-money code.">
          <input id="reference" name="reference" type="text" autoComplete="off" defaultValue={values.reference} {...errorProps(errors, "reference")} className={inputClass(!!errors.reference)} />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-base font-semibold">What is being paid</legend>
        {errors.allocations ? <Notice tone="error">{errors.allocations.join(" ")}</Notice> : null}
        {groups.map((group) => (
          <div key={group.student.id} className="rounded-xl border border-line">
            <p className="border-b border-line bg-background px-4 py-2.5 text-sm font-medium">
              {group.student.fullName} <span className="font-normal text-muted">· {group.student.admissionNo}</span>
            </p>
            {group.charges.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">Nothing is owed. Add a charge first, on the student&apos;s fees page.</p>
            ) : (
              <ul className="divide-y divide-line">
                {group.charges.map((charge) => {
                  const name = `amount_${charge.id}`;
                  return (
                    <li key={charge.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-48 flex-1">
                        <p className="font-medium break-words">{charge.label}</p>
                        <p className="text-sm text-muted">
                          Due {charge.dueLabel}
                          {charge.state === "OVERDUE" ? <span className="ml-2 font-medium text-danger">Overdue</span> : null} · still owed {formatMoney(charge.balanceCents, currency)}
                        </p>
                      </div>
                      <div className="w-full sm:w-64">
                        <label htmlFor={name} className="sr-only">
                          Amount paid for {charge.label}
                        </label>
                        <div className="flex gap-2">
                          <input id={name} name={name} type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" defaultValue={values[name] ?? ""} {...errorProps(errors, name)} className={`${inputClass(!!errors[name])} min-w-0 flex-1`} />
                          <button type="button" onClick={() => payInFull(charge.id, charge.balanceCents)} className="h-12 shrink-0 rounded-xl border border-field bg-surface px-3 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                            Full
                          </button>
                        </div>
                        {errors[name] ? <p id={`${name}-error`} className="mt-1.5 text-sm text-danger">{errors[name]?.join(" ")}</p> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-background px-4 py-3">
        <p className="text-sm text-muted">Total received</p>
        <p className="text-xl font-semibold tabular-nums" aria-live="polite">
          {formatMoney(total, currency)}
        </p>
      </div>
      <SubmitButton pendingLabel="Saving…">Record payment</SubmitButton>
    </form>
  );
}

// ---------- void a payment ----------

export function VoidPaymentForm({ paymentId }: { paymentId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(voidPaymentAction, {});
  const errors = state.fieldErrors ?? {};

  return (
    <details className="rounded-xl border border-line print:hidden" open={!!state.message || !!state.fieldErrors}>
      <summary className="flex h-10 cursor-pointer list-none items-center justify-center rounded-xl px-4 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">Void this payment…</summary>
      <form action={formAction} noValidate className="flex flex-col gap-4 p-4 pt-3">
        <input type="hidden" name="paymentId" value={paymentId} />
        {state.message ? <Notice tone="error">{state.message}</Notice> : null}
        <p className="text-sm text-muted">Use this when the payment was entered by mistake. The receipt stays on record as voided, and the charges it paid are owed again.</p>
        <Field id="voidReason" label="Reason" errors={errors.reason}>
          <textarea id="voidReason" name="reason" rows={2} maxLength={500} defaultValue={state.values?.reason} {...errorProps(errors, "reason")} className={`${inputClass(!!errors.reason)} h-auto py-3`} />
        </Field>
        <SubmitButton tone="danger" pendingLabel="Voiding…">
          Void payment
        </SubmitButton>
      </form>
    </details>
  );
}

// ---------- charges and the monthly fee of one student ----------

export function AddChargeForm({ studentId, defaultAmount, defaultDueOn }: { studentId: number; defaultAmount: string; defaultDueOn: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(addChargeAction, {});
  const errors = state.fieldErrors ?? {};
  const values = state.values ?? { kind: "TUITION", label: "", month: "", amount: defaultAmount, dueOn: defaultDueOn };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <input type="hidden" name="studentId" value={studentId} />
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Field id="kind" label="Kind of charge" errors={errors.kind}>
          <select id="kind" name="kind" key={values.kind} defaultValue={values.kind} {...errorProps(errors, "kind")} className={inputClass(!!errors.kind)}>
            <option value="TUITION">Tuition for a month</option>
            <option value="OTHER">Something else (books, uniform…)</option>
          </select>
        </Field>
        <Field id="month" label="Month" optional errors={errors.month} hint="Needed for tuition.">
          <input id="month" name="month" type="month" defaultValue={values.month} {...errorProps(errors, "month")} className={inputClass(!!errors.month)} />
        </Field>
        <Field id="label" label="What it is for" optional errors={errors.label} hint="Tuition gets its name from the month. Something else needs a name.">
          <input id="label" name="label" type="text" autoComplete="off" defaultValue={values.label} {...errorProps(errors, "label")} className={inputClass(!!errors.label)} />
        </Field>
        <Field id="amount" label="Amount" errors={errors.amount}>
          <input id="amount" name="amount" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" defaultValue={values.amount} {...errorProps(errors, "amount")} className={inputClass(!!errors.amount)} />
        </Field>
        <Field id="dueOn" label="Due date" errors={errors.dueOn}>
          <input id="dueOn" name="dueOn" type="date" defaultValue={values.dueOn} {...errorProps(errors, "dueOn")} className={inputClass(!!errors.dueOn)} />
        </Field>
      </div>
      <SubmitButton pendingLabel="Saving…">Add the charge</SubmitButton>
    </form>
  );
}

export function CancelChargeForm({ studentId, chargeId }: { studentId: number; chargeId: number }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(cancelChargeAction, {});
  const errors = state.fieldErrors ?? {};
  // The same charge is shown in the table and in the phone cards, so each form needs its own id.
  const fieldId = useId();

  return (
    <details className="rounded-lg border border-line" open={!!state.message || !!state.fieldErrors}>
      <summary className="flex h-9 cursor-pointer list-none items-center justify-center rounded-lg px-3 text-sm font-medium transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">Cancel…</summary>
      <form action={formAction} noValidate className="flex flex-col gap-3 p-3 pt-2">
        <input type="hidden" name="studentId" value={studentId} />
        <input type="hidden" name="chargeId" value={chargeId} />
        {state.message ? <Notice tone="error">{state.message}</Notice> : null}
        <Field id={fieldId} label="Reason" errors={errors.reason}>
          <input id={fieldId} name="reason" type="text" maxLength={500} autoComplete="off" defaultValue={state.values?.reason} aria-invalid={errors.reason ? true : undefined} aria-describedby={errors.reason ? `${fieldId}-error` : undefined} className={inputClass(!!errors.reason)} />
        </Field>
        <SubmitButton tone="danger" small pendingLabel="Cancelling…">
          Cancel charge
        </SubmitButton>
      </form>
    </details>
  );
}

export function MonthlyFeeForm({ studentId, current }: { studentId: number; current: string }) {
  const [state, formAction] = useActionState<AdminFormState, FormData>(setMonthlyFeeAction, {});
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} noValidate className="flex flex-wrap items-start gap-3">
      <input type="hidden" name="studentId" value={studentId} />
      <div className="min-w-48 flex-1">
        <Field id="monthlyFee" label="Monthly fee" errors={errors.amount} hint="Leave empty if this student has no set fee.">
          <input id="monthlyFee" name="amount" type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" defaultValue={state.values?.amount ?? current} {...errorProps(errors, "amount")} className={inputClass(!!errors.amount)} />
        </Field>
      </div>
      <div className="w-full pt-[1.6rem] sm:w-36">
        <SubmitButton tone="quiet" pendingLabel="Saving…">
          Save fee
        </SubmitButton>
      </div>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
    </form>
  );
}

// ---------- print ----------

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center justify-center rounded-lg border border-field bg-surface px-4 text-sm font-semibold transition hover:bg-line/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring print:hidden">
      Print receipt
    </button>
  );
}
