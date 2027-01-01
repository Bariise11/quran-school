import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { cancelCharge, createCharge, feeTotals, generateMonthlyCharges, getReceipt, getStudentFees, paymentStatusList, recordPayment, setMonthlyFee, voidPayment } from "@/lib/fees/fees";
import { prisma } from "@/lib/prisma";
import { splitName } from "@/lib/school/validation";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Fees through the core functions: who may use them, and that the money always adds up.

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const NOW = new Date("2027-02-15T10:00:00.000Z"); // school time zone: Nairobi, so "today" is 15 February 2027

beforeEach(resetDatabase);
afterAll(disconnect);

async function world() {
  const admin = await createTestUser({ role: "ADMIN", email: "admin@example.invalid" });
  const teacher = await createTestUser({ role: "TEACHER", email: "teacher@example.invalid" });
  const parent = await createTestUser({ role: "PARENT", email: "parent@example.invalid" });
  const klass = await prisma.class.create({ data: { name: "Hifz A" } });
  const student = (fullName: string, over: Record<string, unknown> = {}) =>
    prisma.student.create({ data: { fullName, ...splitName(fullName), joinedOn: day("2026-09-01"), classId: klass.id, ...over } });
  const amina = await student("Amina Yusuf", { monthlyFeeCents: 150000 });
  const bilal = await student("Bilal Omar", { monthlyFeeCents: 100000 });
  const carim = await student("Carim Noor"); // no monthly fee set
  const left = await student("Dina Left", { monthlyFeeCents: 100000, isActive: false, leftOn: day("2026-12-01") });
  const later = await student("Eman Later", { monthlyFeeCents: 100000, joinedOn: day("2027-03-15") }); // joins after February
  return { admin, teacher, parent, klass, amina, bilal, carim, left, later };
}

const tuition = (w: Awaited<ReturnType<typeof world>>, studentId: number, over: Record<string, unknown> = {}) =>
  createCharge(w.admin.id, studentId, { kind: "TUITION", month: "2027-02", amount: "1500.00", dueOn: "2027-02-10", ...over });
const pay = (w: Awaited<ReturnType<typeof world>>, amount: string, pieces: { chargeId: number; amount: string }[], over: Record<string, unknown> = {}) =>
  recordPayment(w.admin.id, { payerName: "Fatima Hassan", amount, paidOn: "2027-02-12", method: "CASH", allocations: pieces, ...over }, null, NOW);
const chargeId = async (result: Awaited<ReturnType<typeof tuition>>) => {
  if (!result.ok) throw new Error("charge was refused");
  return result.chargeId;
};
const audit = async () => (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).map((e) => e.action);

describe("who may touch money", () => {
  it("refuses a teacher, a parent and a suspended administrator, and saves nothing", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const p = await pay(w, "500.00", [{ chargeId: c, amount: "500.00" }]);
    if (!p.ok) throw new Error("payment refused");
    const suspended = await createTestUser({ role: "ADMIN", status: "SUSPENDED", email: "suspended@example.invalid" });
    const before = { charges: await prisma.feeCharge.count(), payments: await prisma.payment.count(), audits: await prisma.auditLog.count() };

    for (const actor of [w.teacher, w.parent, suspended]) {
      const results = [
        await setMonthlyFee(actor.id, w.amina.id, "900.00"),
        await createCharge(actor.id, w.amina.id, { kind: "OTHER", label: "Books", amount: "100.00", dueOn: "2027-02-20" }),
        await generateMonthlyCharges(actor.id, { month: "2027-03", dueOn: "2027-03-10" }),
        await cancelCharge(actor.id, c, "not owed"),
        await recordPayment(actor.id, { payerName: "Fatima Hassan", amount: "100.00", paidOn: "2027-02-12", method: "CASH", allocations: [{ chargeId: c, amount: "100.00" }] }, null, NOW),
        await voidPayment(actor.id, p.paymentId, "mistake"),
      ];
      for (const result of results) expect(result).toMatchObject({ ok: false, reason: "not_allowed" });
    }
    expect({ charges: await prisma.feeCharge.count(), payments: await prisma.payment.count(), audits: await prisma.auditLog.count() }).toEqual(before);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.amina.id } })).monthlyFeeCents).toBe(150000);
  });

  it("refuses a teacher and a parent every read, because they show what families owe and pay", async () => {
    const w = await world();
    for (const actor of [w.teacher, w.parent]) {
      await expect(getStudentFees(actor, w.amina.id, NOW)).rejects.toThrow("Only an administrator");
      await expect(paymentStatusList(actor, "2027-02", NOW)).rejects.toThrow("Only an administrator");
      await expect(feeTotals(actor, { from: day("2027-02-01"), to: day("2027-02-28") }, NOW)).rejects.toThrow("Only an administrator");
      await expect(getReceipt(actor, 1)).rejects.toThrow("Only an administrator");
    }
  });
});

describe("the monthly fee of a student", () => {
  it("is set, changed and cleared, and only a real change is recorded", async () => {
    const w = await world();
    expect(await setMonthlyFee(w.admin.id, w.carim.id, "1,200.50")).toEqual({ ok: true, monthlyFeeCents: 120050 });
    expect(await setMonthlyFee(w.admin.id, w.carim.id, "1,200.50")).toEqual({ ok: true, monthlyFeeCents: 120050 });
    expect(await audit()).toEqual(["STUDENT_FEE_SET"]);
    expect(await setMonthlyFee(w.admin.id, w.carim.id, "")).toEqual({ ok: true, monthlyFeeCents: null });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.carim.id } })).monthlyFeeCents).toBeNull();
  });

  it.each(["abc", "0", "-5", "12.345", "KES 500", "99999999999"])("refuses %s and changes nothing", async (bad) => {
    const w = await world();
    expect(await setMonthlyFee(w.admin.id, w.amina.id, bad)).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { amount: expect.any(Array) } });
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.amina.id } })).monthlyFeeCents).toBe(150000);
  });

  it("refuses a student who does not exist", async () => {
    const w = await world();
    expect(await setMonthlyFee(w.admin.id, 999999, "500")).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("charges", () => {
  it("makes a tuition charge for a month, with its own label", async () => {
    const w = await world();
    const result = await tuition(w, w.amina.id, { month: "2027-03", amount: "1,500.50" });
    expect(result.ok).toBe(true);
    expect(await prisma.feeCharge.findFirstOrThrow()).toMatchObject({ kind: "TUITION", label: "Tuition March 2027", periodStart: day("2027-03-01"), amountCents: 150050, dueOn: day("2027-02-10"), status: "ACTIVE" });
  });

  it("makes a one-off charge with a label and no month", async () => {
    const w = await world();
    expect((await createCharge(w.admin.id, w.amina.id, { kind: "OTHER", label: "  Books   and pens ", amount: "350", dueOn: "2027-02-20" })).ok).toBe(true);
    expect(await prisma.feeCharge.findFirstOrThrow()).toMatchObject({ kind: "OTHER", label: "Books and pens", periodStart: null, amountCents: 35000 });
  });

  it("refuses a second tuition charge for the same month, but another month is fine and a cancelled one frees the month", async () => {
    const w = await world();
    const first = await chargeId(await tuition(w, w.amina.id));
    expect(await tuition(w, w.amina.id)).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { month: expect.any(Array) } });
    expect((await tuition(w, w.amina.id, { month: "2027-03" })).ok).toBe(true);
    expect((await cancelCharge(w.admin.id, first, "made by mistake", null, NOW)).ok).toBe(true);
    expect((await tuition(w, w.amina.id)).ok).toBe(true);
  });

  it.each([
    ["no kind", { kind: "" }, "kind"],
    ["a kind that does not exist", { kind: "FINE" }, "kind"],
    ["no month for tuition", { month: "" }, "month"],
    ["a month that is not a month", { month: "2027-13" }, "month"],
    ["no amount", { amount: "" }, "amount"],
    ["an amount of 0", { amount: "0" }, "amount"],
    ["a negative amount", { amount: "-100" }, "amount"],
    ["an amount with 3 decimals", { amount: "10.123" }, "amount"],
    ["a number instead of text", { amount: 1500.5 }, "amount"],
    ["no due date", { dueOn: "" }, "dueOn"],
    ["a due date that does not exist", { dueOn: "2027-02-30" }, "dueOn"],
  ])("refuses %s and saves nothing", async (_name, over, field) => {
    const w = await world();
    const result = await tuition(w, w.amina.id, over);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    expect(await prisma.feeCharge.count()).toBe(0);
  });

  it("needs a label for a one-off charge", async () => {
    const w = await world();
    expect(await createCharge(w.admin.id, w.amina.id, { kind: "OTHER", label: " ", amount: "100", dueOn: "2027-02-20" })).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { label: expect.any(Array) } });
  });

  it("is not made for a student who has left, or one who does not exist", async () => {
    const w = await world();
    expect(await tuition(w, w.left.id)).toMatchObject({ ok: false, reason: "invalid_target" });
    expect(await tuition(w, 999999)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await prisma.feeCharge.count()).toBe(0);
  });

  it("keeps the audit trail free of names", async () => {
    const w = await world();
    await tuition(w, w.amina.id);
    const entry = (await prisma.auditLog.findMany())[0];
    expect(entry).toMatchObject({ action: "FEE_CHARGE_CREATED", entityType: "fee_charge" });
    expect(JSON.stringify(entry)).not.toContain("Amina");
  });

  it("is cancelled with a reason, and only once", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    expect(await cancelCharge(w.admin.id, c, " ", null, NOW)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect((await cancelCharge(w.admin.id, c, "wrong student", null, NOW)).ok).toBe(true);
    expect(await prisma.feeCharge.findUniqueOrThrow({ where: { id: c } })).toMatchObject({ status: "CANCELLED", cancelReason: "wrong student", cancelledById: w.admin.id });
    expect(await cancelCharge(w.admin.id, c, "again", null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await cancelCharge(w.admin.id, 999999, "nothing", null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("is not cancelled while recorded money is on it", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const p = await pay(w, "500.00", [{ chargeId: c, amount: "500.00" }]);
    expect(await cancelCharge(w.admin.id, c, "not owed", null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition", message: expect.stringContaining("Void that payment") });
    if (!p.ok) throw new Error("payment refused");
    await voidPayment(w.admin.id, p.paymentId, "wrong student", null, NOW);
    expect((await cancelCharge(w.admin.id, c, "not owed", null, NOW)).ok).toBe(true);
  });
});

describe("making the month's charges", () => {
  it("charges every student at the school who has a fee and had joined, skips the rest, and says how many", async () => {
    const w = await world();
    const result = await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" });
    expect(result).toEqual({ ok: true, created: 2, alreadyCharged: 0, noFeeSet: 1 }); // Amina, Bilal; Carim has no fee; Dina left; Eman joins in March
    const charges = await prisma.feeCharge.findMany({ orderBy: { studentId: "asc" } });
    expect(charges.map((c) => [c.studentId, c.amountCents, c.label])).toEqual([
      [w.amina.id, 150000, "Tuition February 2027"],
      [w.bilal.id, 100000, "Tuition February 2027"],
    ]);
    expect(charges.every((c) => c.periodStart?.toISOString() === "2027-02-01T00:00:00.000Z" && c.dueOn.toISOString() === "2027-02-10T00:00:00.000Z")).toBe(true);
    expect(await audit()).toEqual(["FEE_CHARGES_GENERATED"]);
  });

  it("changes nothing the second time, and a student who joined by the end of the month is charged", async () => {
    const w = await world();
    await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" });
    expect(await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" })).toEqual({ ok: true, created: 0, alreadyCharged: 2, noFeeSet: 1 });
    expect(await prisma.feeCharge.count()).toBe(2);
    expect(await generateMonthlyCharges(w.admin.id, { month: "2027-03", dueOn: "2027-03-10" })).toEqual({ ok: true, created: 3, alreadyCharged: 0, noFeeSet: 1 }); // Eman joins on 15 March
  });

  it("makes a new charge for a student whose charge for the month was cancelled", async () => {
    const w = await world();
    await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" });
    const first = await prisma.feeCharge.findFirstOrThrow({ where: { studentId: w.amina.id } });
    await cancelCharge(w.admin.id, first.id, "fee changed", null, NOW);
    expect(await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" })).toMatchObject({ ok: true, created: 1 });
  });

  it("refuses a month or a due date that is not valid", async () => {
    const w = await world();
    expect(await generateMonthlyCharges(w.admin.id, { month: "February", dueOn: "2027-02-10" })).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { month: expect.any(Array) } });
    expect(await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "" })).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { dueOn: expect.any(Array) } });
    expect(await prisma.feeCharge.count()).toBe(0);
  });
});

describe("recording a payment", () => {
  it("records a payment in full, with a receipt number, and the charge is paid", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const result = await pay(w, "1,500.00", [{ chargeId: c, amount: "1500" }], { reference: " MPESA QK12AB ", method: "MOBILE_MONEY" });
    expect(result).toMatchObject({ ok: true, receiptNo: expect.stringMatching(/^R-2027-\d{6,}$/) });
    expect(await prisma.payment.findFirstOrThrow()).toMatchObject({ amountCents: 150000, method: "MOBILE_MONEY", reference: "MPESA QK12AB", payerName: "Fatima Hassan", status: "RECORDED", createdById: w.admin.id });
    const fees = await getStudentFees(w.admin, w.amina.id, NOW);
    expect(fees.charges[0]).toMatchObject({ paidCents: 150000, balanceCents: 0, state: "PAID" });
  });

  it("allows partial payments, and the balance falls with each one", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id, { dueOn: "2027-03-10" }));
    await pay(w, "600.00", [{ chargeId: c, amount: "600.00" }]);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0]).toMatchObject({ paidCents: 60000, balanceCents: 90000, state: "PARTIAL" });
    await pay(w, "0.50", [{ chargeId: c, amount: "0.50" }]);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0]).toMatchObject({ paidCents: 60050, balanceCents: 89950 });
    await pay(w, "899.50", [{ chargeId: c, amount: "899.50" }]);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0]).toMatchObject({ paidCents: 150000, balanceCents: 0, state: "PAID" });
  });

  it("adds exactly: three payments of 0.10 pay a charge of 0.30, to the cent", async () => {
    const w = await world();
    const c = await chargeId(await createCharge(w.admin.id, w.amina.id, { kind: "OTHER", label: "Pens", amount: "0.30", dueOn: "2027-03-10" }));
    for (let i = 0; i < 3; i++) expect((await pay(w, "0.10", [{ chargeId: c, amount: "0.10" }])).ok).toBe(true);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0]).toMatchObject({ paidCents: 30, balanceCents: 0, state: "PAID" });
    expect(await pay(w, "0.01", [{ chargeId: c, amount: "0.01" }])).toMatchObject({ ok: false });
  });

  it("pays several charges at once, also for two children of one family", async () => {
    const w = await world();
    const a = await chargeId(await tuition(w, w.amina.id));
    const b = await chargeId(await tuition(w, w.bilal.id, { amount: "1000.00" }));
    const result = await pay(w, "2000.00", [{ chargeId: a, amount: "1000.00" }, { chargeId: b, amount: "1000.00" }]);
    expect(result.ok).toBe(true);
    expect(await prisma.paymentAllocation.count()).toBe(2);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0].balanceCents).toBe(50000);
    expect((await getStudentFees(w.admin, w.bilal.id, NOW)).charges[0].balanceCents).toBe(0);
  });

  it("refuses more than is owed, says how much is left, and saves nothing", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    await pay(w, "1400.00", [{ chargeId: c, amount: "1400.00" }]);
    const result = await pay(w, "200.00", [{ chargeId: c, amount: "200.00" }]);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { allocations: [expect.stringContaining("KES 100.00 left")] } });
    expect(await prisma.payment.count()).toBe(1);
  });

  it("refuses money that is not assigned in full, or assigned beyond the payment", async () => {
    const w = await world();
    const a = await chargeId(await tuition(w, w.amina.id));
    const b = await chargeId(await tuition(w, w.bilal.id));
    expect(await pay(w, "1000.00", [{ chargeId: a, amount: "600.00" }])).toMatchObject({ ok: false, fieldErrors: { allocations: [expect.stringContaining("not assigned")] } });
    expect(await pay(w, "1000.00", [{ chargeId: a, amount: "600.00" }, { chargeId: b, amount: "600.00" }])).toMatchObject({ ok: false, fieldErrors: { allocations: [expect.stringContaining("More is assigned")] } });
    expect(await pay(w, "1000.00", [])).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await prisma.payment.count()).toBe(0);
  });

  it("refuses a charge listed twice, a charge that does not exist and a cancelled charge", async () => {
    const w = await world();
    const a = await chargeId(await tuition(w, w.amina.id));
    const gone = await chargeId(await tuition(w, w.bilal.id));
    await cancelCharge(w.admin.id, gone, "not owed", null, NOW);
    expect(await pay(w, "100.00", [{ chargeId: a, amount: "50.00" }, { chargeId: a, amount: "50.00" }])).toMatchObject({ ok: false, fieldErrors: { allocations: [expect.stringContaining("only be listed once")] } });
    expect(await pay(w, "100.00", [{ chargeId: 999999, amount: "100.00" }])).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await pay(w, "100.00", [{ chargeId: gone, amount: "100.00" }])).toMatchObject({ ok: false, reason: "invalid_input", fieldErrors: { allocations: [expect.stringContaining("cancelled")] } });
    expect(await prisma.payment.count()).toBe(0);
  });

  it.each([
    ["no payer", { payerName: "" }, "payerName"],
    ["no amount", { amount: "" }, "amount"],
    ["a negative amount", { amount: "-5" }, "amount"],
    ["no date", { paidOn: "" }, "paidOn"],
    ["a date in the future", { paidOn: "2027-06-01" }, "paidOn"],
    ["no method", { method: "" }, "method"],
    ["a method that does not exist", { method: "BITCOIN" }, "method"],
    ["a reference that is too long", { reference: "x".repeat(101) }, "reference"],
  ])("refuses %s and saves nothing", async (_name, over, field) => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const result = await pay(w, "100.00", [{ chargeId: c, amount: "100.00" }], over);
    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    expect(await prisma.payment.count()).toBe(0);
  });

  it("can pay what a student who left still owes", async () => {
    const w = await world();
    const c = await prisma.feeCharge.create({ data: { studentId: w.left.id, kind: "TUITION", label: "Tuition November 2026", periodStart: day("2026-11-01"), amountCents: 100000, dueOn: day("2026-11-10"), createdById: w.admin.id } });
    expect((await pay(w, "1000.00", [{ chargeId: c.id, amount: "1000.00" }])).ok).toBe(true);
  });

  it("gives every payment its own receipt number, and records it without the payer's name or reference in the audit trail", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const one = await pay(w, "100.00", [{ chargeId: c, amount: "100.00" }], { reference: "SECRETREF9" });
    const two = await pay(w, "100.00", [{ chargeId: c, amount: "100.00" }]);
    if (!one.ok || !two.ok) throw new Error("payment refused");
    expect(one.receiptNo).not.toBe(two.receiptNo);
    const trail = JSON.stringify(await prisma.auditLog.findMany());
    expect(trail).toContain("PAYMENT_RECORDED");
    expect(trail).not.toContain("Fatima");
    expect(trail).not.toContain("SECRETREF9");
    expect(trail).not.toContain("Amina");
  });

  it("two payments for the same charge at the same moment: both fit, or the second is refused, never overpaid", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id)); // 1,500.00
    const results = await Promise.all([pay(w, "1000.00", [{ chargeId: c, amount: "1000.00" }]), pay(w, "1000.00", [{ chargeId: c, amount: "1000.00" }])]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0].paidCents).toBe(100000);
  });
});

describe("voiding a payment", () => {
  it("keeps the receipt, stops counting the money, and the charge owes it again", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id, { dueOn: "2027-03-10" }));
    const p = await pay(w, "1500.00", [{ chargeId: c, amount: "1500.00" }]);
    if (!p.ok) throw new Error("payment refused");
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0].state).toBe("PAID");

    expect((await voidPayment(w.admin.id, p.paymentId, "cheque bounced", null, NOW)).ok).toBe(true);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: p.paymentId } })).toMatchObject({ status: "VOIDED", voidReason: "cheque bounced", voidedById: w.admin.id, receiptNo: p.receiptNo, amountCents: 150000 });
    expect(await prisma.paymentAllocation.count()).toBe(1); // the history is kept
    expect((await getStudentFees(w.admin, w.amina.id, NOW)).charges[0]).toMatchObject({ paidCents: 0, balanceCents: 150000, state: "UNPAID" });
    expect((await pay(w, "1500.00", [{ chargeId: c, amount: "1500.00" }])).ok).toBe(true); // can be paid again
  });

  it("needs a reason, works only once, and refuses a payment that does not exist", async () => {
    const w = await world();
    const c = await chargeId(await tuition(w, w.amina.id));
    const p = await pay(w, "100.00", [{ chargeId: c, amount: "100.00" }]);
    if (!p.ok) throw new Error("payment refused");
    expect(await voidPayment(w.admin.id, p.paymentId, "  ", null, NOW)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(await voidPayment(w.admin.id, p.paymentId, "ab", null, NOW)).toMatchObject({ ok: false, reason: "invalid_input" });
    expect((await voidPayment(w.admin.id, p.paymentId, "entered twice", null, NOW)).ok).toBe(true);
    expect(await voidPayment(w.admin.id, p.paymentId, "entered twice", null, NOW)).toMatchObject({ ok: false, reason: "invalid_transition" });
    expect(await voidPayment(w.admin.id, 999999, "nothing", null, NOW)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await audit()).toEqual(["FEE_CHARGE_CREATED", "PAYMENT_RECORDED", "PAYMENT_VOIDED"]);
  });
});

describe("the reads", () => {
  async function month() {
    const w = await world();
    await setMonthlyFee(w.admin.id, w.carim.id, "500.00");
    await generateMonthlyCharges(w.admin.id, { month: "2027-02", dueOn: "2027-02-10" }); // due before today (15 Feb): overdue when not paid
    const fee = async (id: number) => (await prisma.feeCharge.findFirstOrThrow({ where: { studentId: id } })).id;
    return { w, amina: await fee(w.amina.id), bilal: await fee(w.bilal.id), carim: await fee(w.carim.id) };
  }

  it("shows the state of every student for the month", async () => {
    const { w, amina, bilal } = await month();
    await pay(w, "1500.00", [{ chargeId: amina, amount: "1500.00" }]); // Amina: paid in full
    await pay(w, "400.00", [{ chargeId: bilal, amount: "400.00" }]); // Bilal: part paid, past the due date, so overdue
    const list = await paymentStatusList(w.admin, "2027-02", NOW);
    const by = Object.fromEntries(list.map((row) => [row.fullName, row]));
    expect(by["Amina Yusuf"]).toMatchObject({ chargedCents: 150000, paidCents: 150000, balanceCents: 0, state: "PAID" });
    expect(by["Bilal Omar"]).toMatchObject({ chargedCents: 100000, paidCents: 40000, balanceCents: 60000, state: "OVERDUE" });
    expect(by["Carim Noor"]).toMatchObject({ chargedCents: 50000, paidCents: 0, state: "OVERDUE" });
    expect(list.map((row) => row.fullName)).toEqual(["Amina Yusuf", "Bilal Omar", "Carim Noor"]); // not Dina (left) or Eman (joins in March)
  });

  it("tells unpaid, partly paid and no charge apart when nothing is overdue yet, and a voided payment does not count", async () => {
    const { w, amina, bilal } = await month();
    const list = await paymentStatusList(w.admin, "2027-02", day("2027-02-01")); // before the due date
    expect(list.map((row) => row.state)).toEqual(["UNPAID", "UNPAID", "UNPAID"]);
    const p = await pay(w, "300.00", [{ chargeId: bilal, amount: "300.00" }], { paidOn: "2027-01-31" });
    expect((await paymentStatusList(w.admin, "2027-02", day("2027-02-01"))).find((r) => r.fullName === "Bilal Omar")?.state).toBe("PARTIAL");
    if (!p.ok) throw new Error("payment refused");
    await voidPayment(w.admin.id, p.paymentId, "wrong amount", null, NOW);
    expect((await paymentStatusList(w.admin, "2027-02", day("2027-02-01"))).find((r) => r.fullName === "Bilal Omar")?.state).toBe("UNPAID");
    expect((await paymentStatusList(w.admin, "2027-03", NOW)).every((row) => row.state === "NO_CHARGE")).toBe(true);
    void amina;
  });

  it("refuses a month that is not a month", async () => {
    const w = await world();
    await expect(paymentStatusList(w.admin, "February", NOW)).rejects.toThrow("month");
  });

  it("adds up what was collected, what is still owed and what is overdue", async () => {
    const { w, amina, bilal } = await month(); // charged: 1,500 + 1,000 + 500 = 3,000.00, all due 10 Feb; paid so far 1,500 + 400 + 100 = 2,000.00
    await pay(w, "1500.00", [{ chargeId: amina, amount: "1500.00" }], { paidOn: "2027-02-05" });
    const second = await pay(w, "400.00", [{ chargeId: bilal, amount: "400.00" }], { paidOn: "2027-02-12" });
    await pay(w, "100.00", [{ chargeId: bilal, amount: "100.00" }], { paidOn: "2027-01-20" }); // outside the range
    if (!second.ok) throw new Error("payment refused");
    expect(await feeTotals(w.admin, { from: day("2027-02-01"), to: day("2027-02-28") }, NOW)).toEqual({ collectedCents: 190000, outstandingCents: 100000, overdueCents: 100000 });

    await voidPayment(w.admin.id, second.paymentId, "entered twice", null, NOW);
    expect(await feeTotals(w.admin, { from: day("2027-02-01"), to: day("2027-02-28") }, NOW)).toEqual({ collectedCents: 150000, outstandingCents: 140000, overdueCents: 140000 });
  });

  it("does not count a cancelled charge as owed", async () => {
    const { w, carim } = await month();
    await cancelCharge(w.admin.id, carim, "fee was wrong", null, NOW);
    expect((await feeTotals(w.admin, { from: day("2027-02-01"), to: day("2027-02-28") }, NOW)).outstandingCents).toBe(250000);
  });

  it("gives a receipt with what the payment paid", async () => {
    const { w, amina, bilal } = await month();
    const p = await pay(w, "1100.00", [{ chargeId: amina, amount: "600.00" }, { chargeId: bilal, amount: "500.00" }], { reference: "BANK 77" });
    if (!p.ok) throw new Error("payment refused");
    const receipt = await getReceipt(w.admin, p.paymentId);
    expect(receipt).toMatchObject({ receiptNo: p.receiptNo, amountCents: 110000, payerName: "Fatima Hassan", reference: "BANK 77", status: "RECORDED", currency: "KES" });
    expect(receipt?.allocations.map((a) => [a.charge.student.fullName, a.amountCents])).toEqual([
      ["Amina Yusuf", 60000],
      ["Bilal Omar", 50000],
    ]);
    expect(await getReceipt(w.admin, 999999)).toBeNull();
  });
});
