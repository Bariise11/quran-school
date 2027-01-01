"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { cancelCharge, createCharge, generateMonthlyCharges, recordPayment, setMonthlyFee, voidPayment } from "@/lib/fees/fees";
import { centsToInput, parseAmount } from "@/lib/fees/money";
import { parseId } from "@/lib/school/validation";
import { text } from "@/lib/users/validation";
import { clientIp, failure } from "../../action-helpers";
import type { AdminFormState } from "../users/form-state";

// Server Actions are public web addresses: anyone can send a request to one.
// So EACH action checks for an administrator itself, first. The student, the
// charge and the payment come from hidden form fields, so they are checked again
// by the code that saves (src/lib/fees/fees.ts).

const invalidRequest: AdminFormState = { message: "This request is not valid." };

export async function generateChargesAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const values = { month: text(formData.get("month")), dueOn: text(formData.get("dueOn")) };

  const result = await generateMonthlyCharges(admin.id, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/finance?month=${encodeURIComponent(values.month)}&done=chargesMade&made=${result.created}&skipped=${result.alreadyCharged}&nofee=${result.noFeeSet}`);
}

// The payment form has one amount box next to each charge (named amount_<charge number>). The total of the
// payment is the sum of the boxes that were filled in, so the total and the pieces can never disagree.
export async function recordPaymentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const typed = { payerName: text(formData.get("payerName")), paidOn: text(formData.get("paidOn")), method: text(formData.get("method")), reference: text(formData.get("reference")) };

  const amounts: Record<string, string> = {};
  const fieldErrors: Record<string, string[]> = {};
  const allocations: { chargeId: number; amount: string }[] = [];
  let totalCents = 0;
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith("amount_") || typeof value !== "string") continue;
    const chargeId = parseId(name.slice("amount_".length));
    if (!chargeId) continue;
    amounts[name] = value;
    if (value.trim() === "") continue; // nothing paid on this charge
    const parsed = parseAmount(value);
    if (!parsed.ok) {
      fieldErrors[name] = [parsed.message];
      continue;
    }
    allocations.push({ chargeId, amount: centsToInput(parsed.cents) });
    totalCents += parsed.cents;
  }
  const values = { ...typed, ...amounts };
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };
  if (allocations.length === 0) return { fieldErrors: { allocations: ["Enter the amount paid for at least one charge."] }, values };

  const result = await recordPayment(admin.id, { ...typed, amount: centsToInput(totalCents), allocations }, await clientIp());
  if (!result.ok) {
    const state = failure(result, values);
    // An error about the total belongs to the list of charges, where the amounts are typed.
    if (state.fieldErrors?.amount) return { ...state, fieldErrors: { ...state.fieldErrors, allocations: state.fieldErrors.amount } };
    return state;
  }
  redirect(`/admin/finance/payments/${result.paymentId}?done=paymentRecorded`);
}

export async function voidPaymentAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const paymentId = parseId(formData.get("paymentId"));
  const values = { reason: text(formData.get("reason")) };
  if (!paymentId) return { ...invalidRequest, values };

  const result = await voidPayment(admin.id, paymentId, values.reason, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/finance/payments/${paymentId}?done=paymentVoided`);
}

export async function addChargeAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const values = { kind: text(formData.get("kind")), label: text(formData.get("label")), month: text(formData.get("month")), amount: text(formData.get("amount")), dueOn: text(formData.get("dueOn")) };
  if (!studentId) return { ...invalidRequest, values };

  const result = await createCharge(admin.id, studentId, values, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${studentId}/fees?done=chargeAdded`);
}

export async function cancelChargeAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const chargeId = parseId(formData.get("chargeId"));
  const values = { reason: text(formData.get("reason")) };
  if (!studentId || !chargeId) return { ...invalidRequest, values };

  const result = await cancelCharge(admin.id, chargeId, values.reason, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${studentId}/fees?done=chargeCancelled`);
}

export async function setMonthlyFeeAction(_previous: AdminFormState, formData: FormData): Promise<AdminFormState> {
  const admin = await requireRole("ADMIN");
  const studentId = parseId(formData.get("studentId"));
  const values = { amount: text(formData.get("amount")) };
  if (!studentId) return { ...invalidRequest, values };

  const result = await setMonthlyFee(admin.id, studentId, values.amount, await clientIp());
  if (!result.ok) return failure(result, values);
  redirect(`/admin/students/${studentId}/fees?done=feeSet`);
}
