import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { splitName } from "@/lib/school/validation";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// These tests try to break the money rules of the migration "fees" on purpose.
// Each one expects the DATABASE itself to refuse, not our code.

beforeEach(resetDatabase);
afterAll(disconnect);

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

async function world() {
  const admin = await createTestUser({ role: "ADMIN" });
  const klass = await prisma.class.create({ data: { name: "Hifz A" } });
  const student = await prisma.student.create({ data: { fullName: "Amina Yusuf", ...splitName("Amina Yusuf"), joinedOn: day("2026-09-01"), classId: klass.id } });
  const charge = (over: Record<string, unknown> = {}) =>
    prisma.feeCharge.create({
      data: { studentId: student.id, kind: "TUITION", label: "Tuition January 2027", periodStart: day("2027-01-01"), amountCents: 100000, dueOn: day("2027-01-10"), createdById: admin.id, ...over },
    });
  // A payment and its pieces are saved together (the database checks them when the transaction ends).
  const pay = (amountCents: number, pieces: { chargeId: number; amountCents: number }[], over: Record<string, unknown> = {}) =>
    prisma.payment.create({
      data: { amountCents, paidOn: day("2027-01-05"), method: "CASH", payerName: "Fatima Hassan", createdById: admin.id, allocations: { create: pieces }, ...over },
    });
  return { admin, klass, student, charge, pay };
}

describe("the monthly fee of a student", () => {
  it("is empty, or between 1 cent and KES 10,000,000.00", async () => {
    const w = await world();
    expect(w.student).toMatchObject({ monthlyFeeCents: null });
    await prisma.student.update({ where: { id: w.student.id }, data: { monthlyFeeCents: 150000 } });
    for (const bad of [0, -1, 1_000_000_001]) {
      await expect(prisma.student.update({ where: { id: w.student.id }, data: { monthlyFeeCents: bad } })).rejects.toThrow(/students_monthly_fee_range/);
    }
  });
});

describe("charges", () => {
  it.each([
    ["an amount of 0", { amountCents: 0 }, /fee_charges_amount_range/],
    ["a negative amount", { amountCents: -500 }, /fee_charges_amount_range/],
    ["an amount above the limit", { amountCents: 1_000_000_001 }, /fee_charges_amount_range/],
    ["a blank label", { label: "   " }, /fee_charges_label_not_blank/],
    ["a tuition charge with no month", { periodStart: null }, /fee_charges_tuition_period/],
    ["a tuition charge whose month does not start on the 1st", { periodStart: day("2027-01-15") }, /fee_charges_tuition_period/],
  ])("refuses %s", async (_name, over, message) => {
    const w = await world();
    await expect(w.charge(over)).rejects.toThrow(message);
  });

  it("accepts a one-off charge with no month, and several of them", async () => {
    const w = await world();
    await w.charge({ kind: "OTHER", label: "Books", periodStart: null });
    await w.charge({ kind: "OTHER", label: "Uniform", periodStart: null });
    expect(await prisma.feeCharge.count()).toBe(2);
  });

  it("allows one tuition charge per student per month; a cancelled one frees the month", async () => {
    const w = await world();
    const first = await w.charge();
    await expect(w.charge()).rejects.toThrow(/fee_charges_one_tuition_per_month/);
    await w.charge({ periodStart: day("2027-02-01"), label: "Tuition February 2027" }); // another month is fine
    await prisma.feeCharge.update({ where: { id: first.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "made by mistake" } });
    await w.charge(); // the month is free again
    expect(await prisma.feeCharge.count({ where: { status: "ACTIVE" } })).toBe(2);
  });

  it("can not be edited or deleted, only cancelled", async () => {
    const w = await world();
    const c = await w.charge();
    for (const data of [{ amountCents: 1 }, { label: "Other" }, { dueOn: day("2027-05-05") }, { periodStart: day("2027-02-01") }, { studentId: w.student.id + 1 }]) {
      await expect(prisma.feeCharge.update({ where: { id: c.id }, data })).rejects.toThrow(/fee_charges_immutable/);
    }
    await expect(prisma.feeCharge.delete({ where: { id: c.id } })).rejects.toThrow(/fee_charges_immutable/);
    expect(await prisma.feeCharge.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ amountCents: 100000, label: "Tuition January 2027", status: "ACTIVE" });
  });

  it("is cancelled with a reason, who and when, and then can not come back or change", async () => {
    const w = await world();
    const c = await w.charge();
    await expect(prisma.feeCharge.update({ where: { id: c.id }, data: { status: "CANCELLED" } })).rejects.toThrow(/fee_charges_cancel_consistent/);
    await expect(prisma.feeCharge.update({ where: { id: c.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "  " } })).rejects.toThrow(/fee_charges_cancel_consistent/);
    await prisma.feeCharge.update({ where: { id: c.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "wrong student" } });
    await expect(prisma.feeCharge.update({ where: { id: c.id }, data: { status: "ACTIVE", cancelledAt: null, cancelledById: null, cancelReason: null } })).rejects.toThrow(/fee_charges_immutable/);
  });

  it("can not be cancelled while recorded money is on it, but can be once that payment is voided", async () => {
    const w = await world();
    const c = await w.charge();
    const p = await w.pay(40000, [{ chargeId: c.id, amountCents: 40000 }]);
    const cancel = { status: "CANCELLED" as const, cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "not owed" };
    await expect(prisma.feeCharge.update({ where: { id: c.id }, data: cancel })).rejects.toThrow(/fee_charges_paid/);
    await prisma.payment.update({ where: { id: p.id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: w.admin.id, voidReason: "bounced" } });
    await prisma.feeCharge.update({ where: { id: c.id }, data: cancel });
    expect((await prisma.feeCharge.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("CANCELLED");
  });

  it("does not allow a student who has charges to be hard-deleted", async () => {
    const w = await world();
    await w.charge();
    await expect(prisma.student.delete({ where: { id: w.student.id } })).rejects.toThrow();
  });
});

describe("payments", () => {
  it.each([
    ["an amount of 0", { amountCents: 0 }, /payments_amount_range/],
    ["a negative amount", { amountCents: -100 }, /payments_amount_range/],
    ["an amount above the limit", { amountCents: 1_000_000_001 }, /payments_amount_range/],
    ["a blank payer", { payerName: "  " }, /payments_payer_not_blank/],
    ["a blank reference", { reference: " " }, /payments_reference_not_blank/],
    ["a date before 2000", { paidOn: day("1999-12-31") }, /payments_paid_on_sane/],
  ])("refuses %s", async (_name, over, message) => {
    const w = await world();
    const c = await w.charge();
    await expect(w.pay(5000, [{ chargeId: c.id, amountCents: 5000 }], over)).rejects.toThrow(message);
  });

  it("gets a receipt number like R-2027-000123, and two payments never share one, even at the same moment", async () => {
    const w = await world();
    const charges = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((i) => w.charge({ kind: "OTHER", label: `Item ${i}`, periodStart: null })));
    const made = await Promise.all(charges.map((c) => w.pay(1000, [{ chargeId: c.id, amountCents: 1000 }])));
    expect(made.every((p) => /^R-\d{4}-\d{6,}$/.test(p.receiptNo))).toBe(true);
    expect(new Set(made.map((p) => p.receiptNo)).size).toBe(8);
  });

  it("takes the prefix from the settings, and never cuts a long number", async () => {
    const w = await world();
    const c = await w.charge({ kind: "OTHER", label: "Books", periodStart: null, amountCents: 5000 });
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { receiptPrefix: "RCPT" } });
    await prisma.$executeRawUnsafe(`SELECT setval('receipt_no_seq', 1234566)`);
    const p = await w.pay(1000, [{ chargeId: c.id, amountCents: 1000 }]);
    expect(p.receiptNo).toMatch(/^RCPT-\d{4}-1234567$/);
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { receiptPrefix: "R" } });
  });

  it("can not be edited or deleted", async () => {
    const w = await world();
    const c = await w.charge();
    const p = await w.pay(40000, [{ chargeId: c.id, amountCents: 40000 }]);
    for (const data of [{ amountCents: 1 }, { payerName: "Someone Else" }, { paidOn: day("2027-01-06") }, { method: "BANK_TRANSFER" as const }, { reference: "X1" }, { receiptNo: "R-2027-999999" }]) {
      await expect(prisma.payment.update({ where: { id: p.id }, data })).rejects.toThrow(/payments_immutable/);
    }
    await expect(prisma.payment.delete({ where: { id: p.id } })).rejects.toThrow(/payments_immutable/);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ amountCents: 40000, payerName: "Fatima Hassan", status: "RECORDED" });
  });

  it("can only be voided, with a reason, who and when; a voided payment stays voided and can not be changed", async () => {
    const w = await world();
    const c = await w.charge();
    const p = await w.pay(40000, [{ chargeId: c.id, amountCents: 40000 }]);
    await expect(prisma.payment.update({ where: { id: p.id }, data: { status: "VOIDED" } })).rejects.toThrow(/payments_void_consistent/);
    await expect(prisma.payment.update({ where: { id: p.id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: w.admin.id, voidReason: " " } })).rejects.toThrow(/payments_void_consistent/);
    await prisma.payment.update({ where: { id: p.id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: w.admin.id, voidReason: "bounced cheque" } });
    await expect(prisma.payment.update({ where: { id: p.id }, data: { status: "RECORDED", voidedAt: null, voidedById: null, voidReason: null } })).rejects.toThrow(/payments_immutable/);
    await expect(prisma.payment.update({ where: { id: p.id }, data: { voidReason: "other reason" } })).rejects.toThrow(/payments_immutable/);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ status: "VOIDED", voidReason: "bounced cheque" });
  });
});

describe("allocations", () => {
  it("add up to exactly the payment", async () => {
    const w = await world();
    const a = await w.charge();
    const b = await w.charge({ periodStart: day("2027-02-01"), label: "Tuition February 2027" });
    await expect(w.pay(50000, [{ chargeId: a.id, amountCents: 30000 }])).rejects.toThrow(/payment_allocations_total/); // too little
    await expect(w.pay(50000, [{ chargeId: a.id, amountCents: 30000 }, { chargeId: b.id, amountCents: 30000 }])).rejects.toThrow(/payment_allocations_total/); // too much
    await expect(w.pay(50000, [])).rejects.toThrow(/payment_allocations_total/); // none at all
    expect(await prisma.payment.count()).toBe(0);
    await w.pay(50000, [{ chargeId: a.id, amountCents: 30000 }, { chargeId: b.id, amountCents: 20000 }]);
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.paymentAllocation.count()).toBe(2);
  });

  it("must be above 0, and one payment lists a charge only once", async () => {
    const w = await world();
    const a = await w.charge();
    await expect(w.pay(1000, [{ chargeId: a.id, amountCents: 1000 }, { chargeId: a.id, amountCents: 0 }])).rejects.toThrow();
    await expect(w.pay(1000, [{ chargeId: a.id, amountCents: 500 }, { chargeId: a.id, amountCents: 500 }])).rejects.toThrow(/payment_allocations_pkey|Unique constraint/);
    expect(await prisma.payment.count()).toBe(0);
  });

  it("never put more on a charge than it is, counting every recorded payment", async () => {
    const w = await world();
    const c = await w.charge({ amountCents: 100000 });
    await w.pay(60000, [{ chargeId: c.id, amountCents: 60000 }]);
    await expect(w.pay(60000, [{ chargeId: c.id, amountCents: 60000 }])).rejects.toThrow(/payment_allocations_charge_total/);
    await w.pay(40000, [{ chargeId: c.id, amountCents: 40000 }]); // exactly what is left
    await expect(w.pay(1, [{ chargeId: c.id, amountCents: 1 }])).rejects.toThrow(/payment_allocations_charge_total/);
    expect(await prisma.payment.count()).toBe(2);
  });

  it("count again after the payment that used them is voided", async () => {
    const w = await world();
    const c = await w.charge({ amountCents: 100000 });
    const first = await w.pay(100000, [{ chargeId: c.id, amountCents: 100000 }]);
    await expect(w.pay(1, [{ chargeId: c.id, amountCents: 1 }])).rejects.toThrow(/payment_allocations_charge_total/);
    await prisma.payment.update({ where: { id: first.id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: w.admin.id, voidReason: "wrong amount" } });
    await w.pay(100000, [{ chargeId: c.id, amountCents: 100000 }]);
    expect(await prisma.payment.count({ where: { status: "RECORDED" } })).toBe(1);
  });

  it("are refused for a cancelled charge", async () => {
    const w = await world();
    const c = await w.charge();
    await prisma.feeCharge.update({ where: { id: c.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "not owed" } });
    await expect(w.pay(1000, [{ chargeId: c.id, amountCents: 1000 }])).rejects.toThrow(/payment_allocations_charge_cancelled/);
  });

  it("can not be edited or deleted", async () => {
    const w = await world();
    const c = await w.charge();
    const p = await w.pay(40000, [{ chargeId: c.id, amountCents: 40000 }]);
    const key = { paymentId_chargeId: { paymentId: p.id, chargeId: c.id } };
    await expect(prisma.paymentAllocation.update({ where: key, data: { amountCents: 1 } })).rejects.toThrow(/payment_allocations_immutable/);
    await expect(prisma.paymentAllocation.delete({ where: key })).rejects.toThrow(/payment_allocations_immutable/);
    expect(await prisma.paymentAllocation.findUniqueOrThrow({ where: key })).toMatchObject({ amountCents: 40000 });
  });

  it("two payments for the same charge at the same moment can not both fit: one is refused", async () => {
    const w = await world();
    const c = await w.charge({ amountCents: 100000 });
    const results = await Promise.allSettled([1, 2].map(() => w.pay(60000, [{ chargeId: c.id, amountCents: 60000 }])).flat());
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await prisma.payment.count()).toBe(1);
  });
});
