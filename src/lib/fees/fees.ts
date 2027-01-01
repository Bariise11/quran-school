import type { FeeChargeKind, PaymentMethod } from "@/generated/prisma/enums";
import { Refused, invalid, runAsAdmin, type AdminResult, type FieldErrors, type Tx } from "@/lib/admin-tx";
import { z } from "zod";
import { writeAudit, type AuditEntry } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { Who } from "@/lib/school/access";
import { isoDay, schoolToday } from "@/lib/school/dates";
import { dateField } from "@/lib/school/validation";
import { reasonSchema, text } from "@/lib/users/validation";
import { formatMoney, parseAmount } from "./money";
import { chargeSchema, monthField, paymentSchema } from "./validation";

// Fees: what a student owes (charges), money received (payments) and which charges a payment
// paid (allocations). Money is whole cents (see money.ts), in the currency of school_settings.
//
// Only an administrator can read or change any of it. Every change runs through runAsAdmin
// (src/lib/admin-tx.ts): one database lock, the actor re-checked as an ACTIVE admin, and the
// audit entry written in the same transaction. The audit trail holds ids and amounts, never names.
// The database keeps the last line of defence (see the migration "fees"): a payment can never be
// edited or deleted, the pieces of a payment add up to the payment, and a charge is never overpaid.
//
// Nothing is deleted. A wrong charge is cancelled, a wrong payment is voided, both with a reason.

const audit = (tx: Tx, actorId: number, ip: string | null, action: string, entityType: string, entityId: number | string, summary: string, details?: AuditEntry["details"]) =>
  writeAudit(tx, { actorId, action, entityType, entityId, summary, ip, ...(details ? { details } : {}) });

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const tuitionLabel = (month: Date) => `Tuition ${MONTH_NAMES[month.getUTCMonth()]} ${month.getUTCFullYear()}`;
const lastDayOf = (month: Date) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));

// The currency code the school uses (KES), read from the settings every time it is shown.
export async function schoolCurrency(db: Pick<Tx, "schoolSettings"> = prisma): Promise<string> {
  return (await db.schoolSettings.findUnique({ where: { id: 1 }, select: { currency: true } }))?.currency ?? "KES";
}

// A problem with the reason of a cancel or a void is shown under the reason box.
const reasonProblem = (error: z.ZodError): AdminResult<never> => ({ ok: false, reason: "invalid_input", fieldErrors: { reason: z.flattenError(error).formErrors } });

// ---------- the state of a charge (worked out, never stored) ----------

export type ChargeState = "UNPAID" | "PARTIAL" | "PAID" | "OVERDUE" | "CANCELLED";

export function chargeState(charge: { status: "ACTIVE" | "CANCELLED"; amountCents: number; dueOn: Date }, paidCents: number, today: Date): ChargeState {
  if (charge.status === "CANCELLED") return "CANCELLED";
  if (paidCents >= charge.amountCents) return "PAID";
  if (charge.dueOn.getTime() < today.getTime()) return "OVERDUE"; // past its due date and not fully paid
  return paidCents > 0 ? "PARTIAL" : "UNPAID";
}

// The money recorded on each charge. A voided payment does not count.
async function paidByCharge(db: Pick<Tx, "paymentAllocation">, chargeIds: number[]): Promise<Map<number, number>> {
  if (chargeIds.length === 0) return new Map();
  const rows = await db.paymentAllocation.groupBy({
    by: ["chargeId"],
    where: { chargeId: { in: chargeIds }, payment: { status: "RECORDED" } },
    _sum: { amountCents: true },
  });
  return new Map(rows.map((row) => [row.chargeId, row._sum.amountCents ?? 0]));
}

// ---------- the monthly fee of a student ----------

// An empty amount clears the fee ("not set").
export async function setMonthlyFee(actorId: number, studentId: number, amountInput: unknown, ip: string | null = null): Promise<AdminResult<{ monthlyFeeCents: number | null }>> {
  const blank = text(amountInput).trim() === "";
  const parsed = blank ? null : parseAmount(amountInput);
  if (parsed && !parsed.ok) return { ok: false, reason: "invalid_input", fieldErrors: { amount: [parsed.message] } };
  const cents = parsed?.ok ? parsed.cents : null;

  return runAsAdmin(actorId, async (tx) => {
    const student = await tx.student.findUnique({ where: { id: studentId }, select: { monthlyFeeCents: true } });
    if (!student) throw new Refused("not_found", "This student does not exist.");
    if (student.monthlyFeeCents === cents) return { monthlyFeeCents: cents };
    await tx.student.update({ where: { id: studentId }, data: { monthlyFeeCents: cents } });
    await audit(tx, actorId, ip, "STUDENT_FEE_SET", "student", studentId, cents === null ? "Cleared a monthly fee" : "Set a monthly fee", { monthlyFeeCents: cents });
    return { monthlyFeeCents: cents };
  });
}

// ---------- charges ----------

export type ChargeInput = { kind: unknown; label?: unknown; month?: unknown; amount: unknown; dueOn: unknown };

export async function createCharge(actorId: number, studentId: number, input: ChargeInput, ip: string | null = null): Promise<AdminResult<{ chargeId: number }>> {
  const parsed = chargeSchema.safeParse({ kind: text(input.kind), label: text(input.label), month: text(input.month), amount: input.amount, dueOn: text(input.dueOn) });
  // The rules that need more than one field, checked together with the others so every mistake is shown at once.
  const kindText = text(input.kind);
  const monthText = text(input.month).trim();
  const month = monthText === "" ? null : monthField.safeParse(monthText).data ?? null;
  const fieldErrors: FieldErrors = { ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors) };
  if (kindText === "OTHER" && text(input.label).trim().length < 2 && !fieldErrors.label) fieldErrors.label = ["Enter what the charge is for."];
  if ((kindText === "TUITION" || monthText !== "") && month === null && !fieldErrors.month) fieldErrors.month = ["Choose a month."];
  if (!parsed.success || Object.keys(fieldErrors).length > 0) return { ok: false, reason: "invalid_input", fieldErrors };
  const data = parsed.data;
  const label = data.kind === "TUITION" && data.label === "" && month ? tuitionLabel(month) : data.label;
  const kind: FeeChargeKind = data.kind;

  return runAsAdmin(
    actorId,
    async (tx) => {
      const student = await tx.student.findUnique({ where: { id: studentId }, select: { isActive: true } });
      if (!student) throw new Refused("not_found", "This student does not exist.");
      // New charges are for students at the school. What a student who left still owes stays as it is.
      if (!student.isActive) throw new Refused("invalid_target", "This student has left, so no new charge can be made.");
      if (kind === "TUITION" && month && (await tx.feeCharge.findFirst({ where: { studentId, kind: "TUITION", periodStart: month, status: "ACTIVE" }, select: { id: true } }))) {
        throw new Refused("duplicate", "This student already has a tuition charge for that month.", { month: ["This student already has a tuition charge for that month."] });
      }
      const charge = await tx.feeCharge.create({
        data: { studentId, kind, label, periodStart: month, amountCents: data.amount, dueOn: data.dueOn, createdById: actorId },
        select: { id: true },
      });
      await audit(tx, actorId, ip, "FEE_CHARGE_CREATED", "fee_charge", charge.id, "Created a fee charge", { studentId, kind, amountCents: data.amount });
      return { chargeId: charge.id };
    },
    { reason: "duplicate", message: "This student already has a tuition charge for that month." },
  );
}

// One tuition charge for the month for every student at the school who has a monthly fee and had
// joined by the end of that month. A student who already has that month's charge is skipped, so
// running it twice changes nothing the second time.
export async function generateMonthlyCharges(
  actorId: number,
  input: { month: unknown; dueOn: unknown },
  ip: string | null = null,
): Promise<AdminResult<{ created: number; alreadyCharged: number; noFeeSet: number }>> {
  const month = monthField.safeParse(text(input.month));
  const dueOn = dateField("Enter the due date.").safeParse(text(input.dueOn));
  if (!month.success || !dueOn.success) {
    return { ok: false, reason: "invalid_input", fieldErrors: { ...(month.success ? {} : { month: ["Choose a month."] }), ...(dueOn.success ? {} : { dueOn: ["Enter the due date."] }) } };
  }
  const period = month.data;

  return runAsAdmin(actorId, async (tx) => {
    const students = await tx.student.findMany({
      where: { isActive: true, joinedOn: { lte: lastDayOf(period) } },
      select: { id: true, monthlyFeeCents: true },
    });
    const charged = new Set((await tx.feeCharge.findMany({ where: { kind: "TUITION", periodStart: period, status: "ACTIVE" }, select: { studentId: true } })).map((row) => row.studentId));

    const toCharge = students.filter((s) => s.monthlyFeeCents !== null && !charged.has(s.id));
    const alreadyCharged = students.filter((s) => charged.has(s.id)).length;
    const noFeeSet = students.filter((s) => s.monthlyFeeCents === null && !charged.has(s.id)).length;
    if (toCharge.length > 0) {
      await tx.feeCharge.createMany({
        data: toCharge.map((s) => ({ studentId: s.id, kind: "TUITION" as const, label: tuitionLabel(period), periodStart: period, amountCents: s.monthlyFeeCents as number, dueOn: dueOn.data, createdById: actorId })),
      });
    }
    await audit(tx, actorId, ip, "FEE_CHARGES_GENERATED", "fee_charge", isoDay(period), "Made the month's tuition charges", { created: toCharge.length, alreadyCharged, noFeeSet });
    return { created: toCharge.length, alreadyCharged, noFeeSet };
  });
}

// A charge is cancelled, never deleted or edited. It can not be cancelled while money recorded on it counts:
// void that payment first (so a receipt is never left pointing at a charge that does not exist).
export async function cancelCharge(actorId: number, chargeId: number, reasonInput: unknown, ip: string | null = null, now: Date = new Date()): Promise<AdminResult> {
  const reason = reasonSchema.safeParse(text(reasonInput));
  if (!reason.success) return reasonProblem(reason.error);

  return runAsAdmin(actorId, async (tx) => {
    const charge = await tx.feeCharge.findUnique({ where: { id: chargeId }, select: { status: true } });
    if (!charge) throw new Refused("not_found", "This charge does not exist.");
    if (charge.status === "CANCELLED") throw new Refused("invalid_transition", "This charge is already cancelled.");
    if ((await paidByCharge(tx, [chargeId])).get(chargeId)) {
      throw new Refused("invalid_transition", "Money has been recorded on this charge. Void that payment first.");
    }
    await tx.feeCharge.update({ where: { id: chargeId }, data: { status: "CANCELLED", cancelledAt: now, cancelledById: actorId, cancelReason: reason.data } });
    await audit(tx, actorId, ip, "FEE_CHARGE_CANCELLED", "fee_charge", chargeId, "Cancelled a fee charge");
    return {};
  });
}

// ---------- payments ----------

export type PaymentInput = { payerName: unknown; amount: unknown; paidOn: unknown; method: unknown; reference?: unknown; allocations: { chargeId: unknown; amount: unknown }[] };

// Records money received and gives it a receipt number. The payment must be shared out in full over
// existing charges: the pieces add up to exactly the amount, and no charge gets more than it still owes.
export async function recordPayment(actorId: number, input: PaymentInput, ip: string | null = null, now: Date = new Date()): Promise<AdminResult<{ paymentId: number; receiptNo: string }>> {
  const parsed = paymentSchema(now).safeParse({
    payerName: text(input.payerName),
    amount: input.amount,
    paidOn: text(input.paidOn),
    method: text(input.method),
    reference: text(input.reference),
    allocations: Array.isArray(input.allocations) ? input.allocations : [],
  });
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;

  const ids = data.allocations.map((a) => a.chargeId);
  const problem = (message: string): AdminResult<never> => ({ ok: false, reason: "invalid_input", fieldErrors: { allocations: [message] } });
  if (new Set(ids).size !== ids.length) return problem("A charge can only be listed once in a payment.");
  const pieces = data.allocations.reduce((sum, a) => sum + a.amount, 0);
  if (pieces !== data.amount) {
    return problem(pieces < data.amount ? "Part of the payment is not assigned to a charge. Assign all of it." : "More is assigned to charges than the payment amount.");
  }
  const method: PaymentMethod = data.method;

  return runAsAdmin(actorId, async (tx) => {
    const charges = await tx.feeCharge.findMany({ where: { id: { in: ids } }, select: { id: true, label: true, status: true, amountCents: true } });
    const paid = await paidByCharge(tx, ids);
    const currency = await schoolCurrency(tx);
    for (const piece of data.allocations) {
      const charge = charges.find((c) => c.id === piece.chargeId);
      if (!charge) throw new Refused("not_found", "One of the charges does not exist.", { allocations: ["One of the charges does not exist."] });
      if (charge.status !== "ACTIVE") throw new Refused("invalid_target", `The charge "${charge.label}" is cancelled.`, { allocations: [`The charge "${charge.label}" is cancelled.`] });
      const owed = charge.amountCents - (paid.get(charge.id) ?? 0);
      if (piece.amount > owed) {
        const message = owed === 0 ? `The charge "${charge.label}" is already paid.` : `The charge "${charge.label}" only has ${formatMoney(owed, currency)} left to pay.`;
        throw new Refused("invalid_target", message, { allocations: [message] });
      }
    }
    const payment = await tx.payment.create({
      data: {
        amountCents: data.amount,
        paidOn: data.paidOn,
        method,
        reference: data.reference,
        payerName: data.payerName,
        createdById: actorId,
        allocations: { create: data.allocations.map((a) => ({ chargeId: a.chargeId, amountCents: a.amount })) },
      },
      select: { id: true, receiptNo: true },
    });
    await audit(tx, actorId, ip, "PAYMENT_RECORDED", "payment", payment.id, "Recorded a payment", { receiptNo: payment.receiptNo, amountCents: data.amount, method, charges: ids.length });
    return { paymentId: payment.id, receiptNo: payment.receiptNo };
  });
}

// A wrong payment is voided, not deleted: the receipt number stays on record, and the charges it paid owe that money again.
export async function voidPayment(actorId: number, paymentId: number, reasonInput: unknown, ip: string | null = null, now: Date = new Date()): Promise<AdminResult> {
  const reason = reasonSchema.safeParse(text(reasonInput));
  if (!reason.success) return reasonProblem(reason.error);

  return runAsAdmin(actorId, async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, select: { status: true, receiptNo: true, amountCents: true } });
    if (!payment) throw new Refused("not_found", "This payment does not exist.");
    if (payment.status === "VOIDED") throw new Refused("invalid_transition", "This payment is already voided.");
    await tx.payment.update({ where: { id: paymentId }, data: { status: "VOIDED", voidedAt: now, voidedById: actorId, voidReason: reason.data } });
    await audit(tx, actorId, ip, "PAYMENT_VOIDED", "payment", paymentId, "Voided a payment", { receiptNo: payment.receiptNo, amountCents: payment.amountCents });
    return {};
  });
}

// ---------- reads (administrator only: they show what families owe and have paid) ----------

function assertAdmin(user: Who): void {
  if (user.role !== "ADMIN") throw new Error("Only an administrator can read this.");
}

// Every charge of one student with what is paid, what is left and its state.
export async function getStudentFees(user: Who, studentId: number, now: Date = new Date()) {
  assertAdmin(user);
  const today = await schoolToday(now);
  const charges = await prisma.feeCharge.findMany({
    where: { studentId },
    select: { id: true, kind: true, label: true, periodStart: true, amountCents: true, dueOn: true, status: true, cancelReason: true },
    orderBy: [{ dueOn: "desc" }, { id: "desc" }],
  });
  const paid = await paidByCharge(prisma, charges.map((c) => c.id));
  const rows = charges.map((c) => {
    const paidCents = paid.get(c.id) ?? 0;
    return { ...c, paidCents, balanceCents: c.status === "ACTIVE" ? c.amountCents - paidCents : 0, state: chargeState(c, paidCents, today) };
  });
  return {
    charges: rows,
    chargedCents: rows.reduce((sum, c) => sum + (c.status === "ACTIVE" ? c.amountCents : 0), 0),
    paidCents: rows.reduce((sum, c) => sum + (c.status === "ACTIVE" ? c.paidCents : 0), 0),
    balanceCents: rows.reduce((sum, c) => sum + c.balanceCents, 0),
  };
}

export type MonthStatus = "NO_CHARGE" | "UNPAID" | "PARTIAL" | "PAID" | "OVERDUE";

// One row per student at the school: what is charged for the month, what is paid, and the state of the month.
export async function paymentStatusList(user: Who, monthInput: unknown, now: Date = new Date()) {
  assertAdmin(user);
  const month = monthField.safeParse(text(monthInput));
  if (!month.success) throw new Error("A month like 2027-01 is needed.");
  const today = await schoolToday(now);

  const students = await prisma.student.findMany({
    where: { isActive: true, joinedOn: { lte: lastDayOf(month.data) } },
    select: { id: true, fullName: true, admissionNo: true, class: { select: { name: true } }, feeCharges: { where: { status: "ACTIVE", periodStart: month.data }, select: { id: true, amountCents: true, dueOn: true } } },
    orderBy: [{ fullName: "asc" }, { id: "asc" }],
  });
  const paid = await paidByCharge(prisma, students.flatMap((s) => s.feeCharges.map((c) => c.id)));

  return students.map((s) => {
    const chargedCents = s.feeCharges.reduce((sum, c) => sum + c.amountCents, 0);
    const paidCents = s.feeCharges.reduce((sum, c) => sum + (paid.get(c.id) ?? 0), 0);
    const overdue = s.feeCharges.some((c) => chargeState({ status: "ACTIVE", amountCents: c.amountCents, dueOn: c.dueOn }, paid.get(c.id) ?? 0, today) === "OVERDUE");
    const state: MonthStatus = chargedCents === 0 ? "NO_CHARGE" : paidCents >= chargedCents ? "PAID" : overdue ? "OVERDUE" : paidCents > 0 ? "PARTIAL" : "UNPAID";
    return { studentId: s.id, fullName: s.fullName, admissionNo: s.admissionNo, className: s.class?.name ?? null, chargedCents, paidCents, balanceCents: chargedCents - paidCents, state };
  });
}

// The numbers for the dashboard: money collected between two dates, and what is still owed.
export async function feeTotals(user: Who, range: { from: Date; to: Date }, now: Date = new Date()) {
  assertAdmin(user);
  const today = await schoolToday(now);
  const [collected, charged, paidOnCharges, overdueCharged, overduePaid] = await Promise.all([
    prisma.payment.aggregate({ where: { status: "RECORDED", paidOn: { gte: range.from, lte: range.to } }, _sum: { amountCents: true } }),
    prisma.feeCharge.aggregate({ where: { status: "ACTIVE" }, _sum: { amountCents: true } }),
    prisma.paymentAllocation.aggregate({ where: { charge: { status: "ACTIVE" }, payment: { status: "RECORDED" } }, _sum: { amountCents: true } }),
    prisma.feeCharge.aggregate({ where: { status: "ACTIVE", dueOn: { lt: today } }, _sum: { amountCents: true } }),
    prisma.paymentAllocation.aggregate({ where: { charge: { status: "ACTIVE", dueOn: { lt: today } }, payment: { status: "RECORDED" } }, _sum: { amountCents: true } }),
  ]);
  const sum = (result: { _sum: { amountCents: number | null } }) => result._sum.amountCents ?? 0;
  return {
    collectedCents: sum(collected),
    outstandingCents: sum(charged) - sum(paidOnCharges),
    overdueCents: sum(overdueCharged) - sum(overduePaid),
  };
}

export const PAYMENT_PAGE_SIZE = 25;
export const PAYMENT_SEARCH_MAX = 80;

// The payments, newest first, for the payments list: a search by receipt number or payer, a filter by
// state, and paging. `for` lists the students the payment paid for.
export async function listPayments(user: Who, filter: { search?: string; status?: "all" | "recorded" | "voided"; page?: number } = {}) {
  assertAdmin(user);
  const search = (filter.search ?? "").trim().slice(0, PAYMENT_SEARCH_MAX);
  const status = filter.status ?? "all";
  const where = {
    AND: [
      status === "all" ? {} : { status: status === "voided" ? ("VOIDED" as const) : ("RECORDED" as const) },
      search ? { OR: [{ receiptNo: { contains: search, mode: "insensitive" as const } }, { payerName: { contains: search, mode: "insensitive" as const } }] } : {},
    ],
  };
  const total = await prisma.payment.count({ where });
  const pages = Math.max(Math.ceil(total / PAYMENT_PAGE_SIZE), 1);
  const page = Math.min(Math.max(Math.trunc(filter.page ?? 1) || 1, 1), pages);
  const found = await prisma.payment.findMany({
    where,
    select: {
      id: true,
      receiptNo: true,
      amountCents: true,
      paidOn: true,
      method: true,
      payerName: true,
      status: true,
      allocations: { select: { charge: { select: { student: { select: { id: true, fullName: true } } } } } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAYMENT_PAGE_SIZE,
    take: PAYMENT_PAGE_SIZE,
  });
  const rows = found.map(({ allocations, ...payment }) => ({
    ...payment,
    for: [...new Map(allocations.map((a) => [a.charge.student.id, a.charge.student.fullName])).values()],
  }));
  return { rows, total, page, pages, from: total === 0 ? 0 : (page - 1) * PAYMENT_PAGE_SIZE + 1, to: (page - 1) * PAYMENT_PAGE_SIZE + rows.length };
}

// What is still owed by these students (at most 10): their active charges with money left to pay,
// the one due first first. This is what a payment can be assigned to. A student who has left is
// included, because what they still owe can still be paid.
export async function getOpenCharges(user: Who, studentIds: number[], now: Date = new Date()) {
  assertAdmin(user);
  const ids = [...new Set(studentIds)].slice(0, 10);
  const today = await schoolToday(now);
  const students = await prisma.student.findMany({
    where: { id: { in: ids } },
    select: { id: true, fullName: true, admissionNo: true, feeCharges: { where: { status: "ACTIVE" }, select: { id: true, label: true, amountCents: true, dueOn: true, status: true }, orderBy: [{ dueOn: "asc" }, { id: "asc" }] } },
  });
  const paid = await paidByCharge(prisma, students.flatMap((s) => s.feeCharges.map((c) => c.id)));
  // In the order the students were asked for.
  return ids.flatMap((id) => {
    const student = students.find((s) => s.id === id);
    if (!student) return [];
    const charges = student.feeCharges
      .map((c) => ({ id: c.id, label: c.label, dueOn: c.dueOn, amountCents: c.amountCents, paidCents: paid.get(c.id) ?? 0, balanceCents: c.amountCents - (paid.get(c.id) ?? 0), state: chargeState(c, paid.get(c.id) ?? 0, today) }))
      .filter((c) => c.balanceCents > 0);
    return [{ student: { id: student.id, fullName: student.fullName, admissionNo: student.admissionNo }, charges }];
  });
}

// The name to suggest as the payer: the main guardian of the student (an account or a contact), if there is one.
export async function mainGuardianName(user: Who, studentId: number): Promise<string | null> {
  assertAdmin(user);
  const [account, contact] = await Promise.all([
    prisma.studentGuardian.findFirst({ where: { studentId }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { isPrimary: true, parent: { select: { fullName: true } } } }),
    prisma.guardianContact.findFirst({ where: { studentId }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { isPrimary: true, fullName: true } }),
  ]);
  if (account && (account.isPrimary || !contact)) return account.parent.fullName;
  return contact?.fullName ?? account?.parent.fullName ?? null;
}

// The payments that paid charges of one student, newest first, with how much of each went to this student.
export async function getStudentPayments(user: Who, studentId: number) {
  assertAdmin(user);
  const rows = await prisma.paymentAllocation.findMany({
    where: { charge: { studentId } },
    select: { amountCents: true, charge: { select: { label: true } }, payment: { select: { id: true, receiptNo: true, paidOn: true, method: true, status: true, createdAt: true } } },
    orderBy: [{ payment: { createdAt: "desc" } }, { paymentId: "desc" }],
    take: 100,
  });
  return rows.map((r) => ({ paymentId: r.payment.id, receiptNo: r.payment.receiptNo, paidOn: r.payment.paidOn, method: r.payment.method, status: r.payment.status, chargeLabel: r.charge.label, amountCents: r.amountCents }));
}

// A receipt: the payment and what it paid.
export async function getReceipt(user: Who, paymentId: number) {
  assertAdmin(user);
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      receiptNo: true,
      amountCents: true,
      paidOn: true,
      method: true,
      reference: true,
      payerName: true,
      status: true,
      voidedAt: true,
      voidReason: true,
      voidedBy: { select: { fullName: true } },
      createdBy: { select: { fullName: true } },
      allocations: { select: { amountCents: true, charge: { select: { id: true, label: true, student: { select: { id: true, fullName: true } } } } }, orderBy: { chargeId: "asc" } },
    },
  });
  if (!payment) return null;
  const settings = await prisma.schoolSettings.findUnique({ where: { id: 1 }, select: { currency: true, schoolName: true } });
  return { ...payment, currency: settings?.currency ?? "KES", schoolName: settings?.schoolName ?? null };
}
