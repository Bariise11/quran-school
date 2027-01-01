import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createCharge, getOpenCharges, getReceipt, getStudentPayments, listPayments, mainGuardianName, recordPayment, voidPayment, PAYMENT_PAGE_SIZE } from "@/lib/fees/fees";
import { prisma } from "@/lib/prisma";
import { splitName } from "@/lib/school/validation";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The reads the Finance pages use: the payments list, what a payment can be assigned to, and the receipt.

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const NOW = new Date("2027-02-15T10:00:00.000Z");

beforeEach(resetDatabase);
afterAll(disconnect);

async function world() {
  const admin = await createTestUser({ role: "ADMIN", email: "admin@example.invalid" });
  const teacher = await createTestUser({ role: "TEACHER", email: "teacher@example.invalid" });
  const klass = await prisma.class.create({ data: { name: "Hifz A" } });
  const student = (fullName: string, over: Record<string, unknown> = {}) => prisma.student.create({ data: { fullName, ...splitName(fullName), joinedOn: day("2026-09-01"), classId: klass.id, ...over } });
  const amina = await student("Amina Yusuf");
  const bilal = await student("Bilal Yusuf");
  const left = await student("Dina Left", { isActive: false, leftOn: day("2026-12-01") });
  const charge = async (studentId: number, over: Record<string, unknown> = {}) => {
    const result = await createCharge(admin.id, studentId, { kind: "OTHER", label: "Books", amount: "1000", dueOn: "2027-03-01", ...over });
    if (!result.ok) throw new Error("charge refused");
    return result.chargeId;
  };
  const pay = async (pieces: { chargeId: number; amount: string }[], amount: string, over: Record<string, unknown> = {}) => {
    const result = await recordPayment(admin.id, { payerName: "Fatima Hassan", amount, paidOn: "2027-02-12", method: "CASH", allocations: pieces, ...over }, null, NOW);
    if (!result.ok) throw new Error("payment refused: " + JSON.stringify(result));
    return result;
  };
  return { admin, teacher, klass, amina, bilal, left, charge, pay };
}

describe("the payments list", () => {
  it("lists payments newest first, with the students each one paid for", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id);
    const b = await w.charge(w.bilal.id);
    const first = await w.pay([{ chargeId: a, amount: "400" }], "400", { payerName: "Fatima Hassan" });
    const second = await w.pay([{ chargeId: a, amount: "100" }, { chargeId: b, amount: "200" }], "300", { payerName: "Yusuf Ali", method: "MOBILE_MONEY" });
    const list = await listPayments(w.admin);
    expect(list.rows.map((r) => r.id)).toEqual([second.paymentId, first.paymentId]);
    expect(list.rows[0]).toMatchObject({ payerName: "Yusuf Ali", amountCents: 30000, method: "MOBILE_MONEY", status: "RECORDED" });
    expect(list.rows[0].for.sort()).toEqual(["Amina Yusuf", "Bilal Yusuf"]);
    expect(list.rows[1].for).toEqual(["Amina Yusuf"]);
    expect(list).toMatchObject({ total: 2, page: 1, pages: 1, from: 1, to: 2 });
  });

  it("searches by receipt number or by who paid, ignoring capitals, and treats SQL as plain text", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id);
    const one = await w.pay([{ chargeId: a, amount: "100" }], "100", { payerName: "Fatima Hassan" });
    await w.pay([{ chargeId: a, amount: "100" }], "100", { payerName: "Yusuf Ali" });
    expect((await listPayments(w.admin, { search: "fatima" })).rows.map((r) => r.id)).toEqual([one.paymentId]);
    expect((await listPayments(w.admin, { search: one.receiptNo.toLowerCase() })).rows.map((r) => r.id)).toEqual([one.paymentId]);
    expect((await listPayments(w.admin, { search: "R-" })).total).toBe(2);
    expect((await listPayments(w.admin, { search: "x'; DROP TABLE payments; --" })).total).toBe(0);
    expect(await prisma.payment.count()).toBe(2);
  });

  it("filters by recorded and voided", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id);
    const keep = await w.pay([{ chargeId: a, amount: "100" }], "100");
    const bad = await w.pay([{ chargeId: a, amount: "100" }], "100");
    await voidPayment(w.admin.id, bad.paymentId, "entered twice", null, NOW);
    expect((await listPayments(w.admin, { status: "recorded" })).rows.map((r) => r.id)).toEqual([keep.paymentId]);
    expect((await listPayments(w.admin, { status: "voided" })).rows.map((r) => r.id)).toEqual([bad.paymentId]);
    expect((await listPayments(w.admin, { status: "all" })).total).toBe(2);
  });

  it("pages, and a page number that is too big or not a number shows a real page", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id, { amount: "100000" });
    for (let i = 0; i < PAYMENT_PAGE_SIZE + 3; i++) await w.pay([{ chargeId: a, amount: "1" }], "1");
    expect(await listPayments(w.admin, { page: 1 })).toMatchObject({ total: PAYMENT_PAGE_SIZE + 3, pages: 2, from: 1, to: PAYMENT_PAGE_SIZE });
    expect(await listPayments(w.admin, { page: 2 })).toMatchObject({ page: 2, from: PAYMENT_PAGE_SIZE + 1, to: PAYMENT_PAGE_SIZE + 3 });
    expect((await listPayments(w.admin, { page: 99 })).page).toBe(2);
    expect((await listPayments(w.admin, { page: Number.NaN })).page).toBe(1);
    expect(await listPayments(w.admin, { search: "zzz" })).toMatchObject({ total: 0, from: 0, to: 0, rows: [] });
  });

  it("is for an administrator only", async () => {
    const w = await world();
    await expect(listPayments(w.teacher)).rejects.toThrow("Only an administrator");
  });
});

describe("what a payment can be assigned to", () => {
  it("lists the charges that still have money to pay, the one due first first, in the order the students were asked for", async () => {
    const w = await world();
    const late = await w.charge(w.amina.id, { label: "Books", dueOn: "2027-03-20" });
    const early = await w.charge(w.amina.id, { label: "Uniform", dueOn: "2027-02-20" });
    const bilal = await w.charge(w.bilal.id, { label: "Trip" });
    const groups = await getOpenCharges(w.admin, [w.bilal.id, w.amina.id], NOW);
    expect(groups.map((g) => g.student.fullName)).toEqual(["Bilal Yusuf", "Amina Yusuf"]);
    expect(groups[1].charges.map((c) => c.id)).toEqual([early, late]);
    expect(groups[0].charges[0]).toMatchObject({ id: bilal, amountCents: 100000, paidCents: 0, balanceCents: 100000, state: "UNPAID" });
  });

  it("leaves out a charge that is paid in full or cancelled, shows the balance of a part-paid one, and marks overdue", async () => {
    const w = await world();
    const paid = await w.charge(w.amina.id, { label: "Paid one" });
    const part = await w.charge(w.amina.id, { label: "Part paid", dueOn: "2027-02-01" });
    const cancelled = await w.charge(w.amina.id, { label: "Cancelled one" });
    await w.pay([{ chargeId: paid, amount: "1000" }, { chargeId: part, amount: "250.50" }], "1250.50");
    await prisma.feeCharge.update({ where: { id: cancelled }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: w.admin.id, cancelReason: "not owed" } });
    const [group] = await getOpenCharges(w.admin, [w.amina.id], NOW);
    expect(group.charges).toHaveLength(1);
    expect(group.charges[0]).toMatchObject({ label: "Part paid", paidCents: 25050, balanceCents: 74950, state: "OVERDUE" });
  });

  it("includes a student who has left and still owes, and skips an unknown student or a repeat", async () => {
    const w = await world();
    await prisma.feeCharge.create({ data: { studentId: w.left.id, kind: "OTHER", label: "Old fee", amountCents: 50000, dueOn: day("2026-11-10"), createdById: w.admin.id } });
    const groups = await getOpenCharges(w.admin, [w.left.id, 999999, w.left.id], NOW);
    expect(groups.map((g) => g.student.fullName)).toEqual(["Dina Left"]);
    expect(groups[0].charges[0]).toMatchObject({ label: "Old fee", balanceCents: 50000 });
  });

  it("looks at ten students at most, and only for an administrator", async () => {
    const w = await world();
    const many = await Promise.all(Array.from({ length: 12 }, (_, i) => prisma.student.create({ data: { fullName: `Kid ${i}`, ...splitName(`Kid ${i}`), joinedOn: day("2026-09-01"), classId: w.klass.id } })));
    expect(await getOpenCharges(w.admin, many.map((s) => s.id), NOW)).toHaveLength(10);
    await expect(getOpenCharges(w.teacher, [w.amina.id], NOW)).rejects.toThrow("Only an administrator");
  });
});

describe("a student's payments", () => {
  it("lists what went to this student, with voided ones marked, and nothing of another student's", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id, { label: "Books" });
    const b = await w.charge(w.bilal.id, { label: "Trip" });
    const shared = await w.pay([{ chargeId: a, amount: "300" }, { chargeId: b, amount: "200" }], "500");
    const voided = await w.pay([{ chargeId: a, amount: "100" }], "100");
    await voidPayment(w.admin.id, voided.paymentId, "entered twice", null, NOW);
    const mine = await getStudentPayments(w.admin, w.amina.id);
    expect(mine.map((p) => [p.paymentId, p.amountCents, p.status, p.chargeLabel])).toEqual([
      [voided.paymentId, 10000, "VOIDED", "Books"],
      [shared.paymentId, 30000, "RECORDED", "Books"],
    ]);
    expect((await getStudentPayments(w.admin, w.bilal.id)).map((p) => p.amountCents)).toEqual([20000]);
    await expect(getStudentPayments(w.teacher, w.amina.id)).rejects.toThrow("Only an administrator");
  });
});

describe("the payer to suggest", () => {
  it("is the main guardian, an account or a contact, and nothing when there is none", async () => {
    const w = await world();
    expect(await mainGuardianName(w.admin, w.amina.id)).toBeNull();
    const parent = await createTestUser({ role: "PARENT", email: "p@example.invalid", fullName: "Parent Account" });
    await prisma.studentGuardian.create({ data: { studentId: w.amina.id, parentId: parent.id, relationship: "MOTHER", isPrimary: true } });
    expect(await mainGuardianName(w.admin, w.amina.id)).toBe("Parent Account");
    await prisma.guardianContact.create({ data: { studentId: w.bilal.id, fullName: "Contact Person", phone: "+252 61 555 0100", relationship: "FATHER", isPrimary: true } });
    expect(await mainGuardianName(w.admin, w.bilal.id)).toBe("Contact Person");
    // a contact who is the main guardian wins over an account that is not
    await prisma.guardianContact.create({ data: { studentId: w.amina.id, fullName: "Main Contact", phone: "+252 61 555 0101", relationship: "FATHER", isPrimary: false } });
    await prisma.studentGuardian.update({ where: { studentId_parentId: { studentId: w.amina.id, parentId: parent.id } }, data: { isPrimary: false } });
    await prisma.guardianContact.updateMany({ where: { studentId: w.amina.id }, data: { isPrimary: true } });
    expect(await mainGuardianName(w.admin, w.amina.id)).toBe("Main Contact");
    await expect(mainGuardianName(w.teacher, w.amina.id)).rejects.toThrow("Only an administrator");
  });
});

describe("the currency", () => {
  it("is read from the settings in the message about an amount that is too big, and the receipt says it", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id, { amount: "500" });
    await prisma.schoolSettings.update({ where: { id: 1 }, data: { currency: "USD", schoolName: "Noor Academy" } });
    const refused = await recordPayment(w.admin.id, { payerName: "Fatima Hassan", amount: "900", paidOn: "2027-02-12", method: "CASH", allocations: [{ chargeId: a, amount: "900" }] }, null, NOW);
    expect(refused).toMatchObject({ ok: false, fieldErrors: { allocations: [expect.stringContaining("USD 500.00 left")] } });
    expect(JSON.stringify(refused)).not.toContain("KES");
    const paid = await w.pay([{ chargeId: a, amount: "500" }], "500");
    expect(await getReceipt(w.admin, paid.paymentId)).toMatchObject({ currency: "USD", schoolName: "Noor Academy", createdBy: { fullName: expect.any(String) } });
  });

  it("says KES by default", async () => {
    const w = await world();
    const a = await w.charge(w.amina.id, { amount: "500" });
    const refused = await recordPayment(w.admin.id, { payerName: "Fatima Hassan", amount: "900", paidOn: "2027-02-12", method: "CASH", allocations: [{ chargeId: a, amount: "900" }] }, null, NOW);
    expect(refused).toMatchObject({ ok: false, fieldErrors: { allocations: [expect.stringContaining("KES 500.00 left")] } });
  });
});
