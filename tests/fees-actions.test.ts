import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addChargeAction, cancelChargeAction, generateChargesAction, recordPaymentAction, setMonthlyFeeAction, voidPaymentAction } from "@/app/admin/finance/actions";
import { createSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { splitName } from "@/lib/school/validation";
import type { Role } from "@/generated/prisma/enums";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The Finance forms go through these actions. Only the Next.js pieces are replaced; the database and all our code are real.
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("next/cache", () => ({ io: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

function sendCookie(token: string | undefined) {
  vi.mocked(cookies).mockResolvedValue({ get: (name: string) => (token && name === "session" ? { name, value: token } : undefined) } as never);
}
async function signInAs(role: Role) {
  const user = await createTestUser({ role, email: `${role.toLowerCase()}@example.com` });
  sendCookie((await createSession(user.id, new Date())).token);
  return user;
}

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

async function world() {
  const klass = await prisma.class.create({ data: { name: "Hifz A" } });
  const student = (fullName: string, over: Record<string, unknown> = {}) => prisma.student.create({ data: { fullName, ...splitName(fullName), joinedOn: day("2026-09-01"), classId: klass.id, ...over } });
  const amina = await student("Amina Yusuf", { monthlyFeeCents: 150000 });
  const bilal = await student("Bilal Yusuf", { monthlyFeeCents: 100000 });
  const creator = await createTestUser({ role: "ADMIN", email: "creator@example.com" });
  const charge = (studentId: number, over: Record<string, unknown> = {}) =>
    prisma.feeCharge.create({ data: { studentId, kind: "OTHER", label: "Books", amountCents: 100000, dueOn: day("2027-03-01"), createdById: creator.id, ...over } });
  return { amina, bilal, charge };
}

// The actions use the real date, so a payment is dated today (a date in the future is refused).
const today = new Date().toISOString().slice(0, 10);
const payFields = { payerName: "Fatima Hassan", paidOn: today, method: "CASH", reference: "" };

describe("who may use the Finance actions", () => {
  it("refuses a teacher, a parent and someone not signed in, and changes nothing", async () => {
    const w = await world();
    const charge = await w.charge(w.amina.id);
    const calls = [
      () => generateChargesAction({}, form({ month: "2027-03", dueOn: "2027-03-10" })),
      () => recordPaymentAction({}, form({ ...payFields, [`amount_${charge.id}`]: "100" })),
      () => voidPaymentAction({}, form({ paymentId: "1", reason: "mistake" })),
      () => addChargeAction({}, form({ studentId: String(w.amina.id), kind: "OTHER", label: "Trip", amount: "50", dueOn: "2027-03-01" })),
      () => cancelChargeAction({}, form({ studentId: String(w.amina.id), chargeId: String(charge.id), reason: "mistake" })),
      () => setMonthlyFeeAction({}, form({ studentId: String(w.amina.id), amount: "999" })),
    ];
    for (const role of ["TEACHER", "PARENT"] as const) {
      await signInAs(role);
      for (const call of calls) await expect(call()).rejects.toThrow(/NEXT_NOT_FOUND|NEXT_REDIRECT/);
    }
    sendCookie(undefined);
    for (const call of calls) await expect(call()).rejects.toThrow(/NEXT_REDIRECT:\/login|NEXT_NOT_FOUND/);
    expect(await prisma.feeCharge.count()).toBe(1);
    expect(await prisma.payment.count()).toBe(0);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.amina.id } })).monthlyFeeCents).toBe(150000);
  });
});

describe("making the month's charges", () => {
  it("makes them and goes back to the Finance page with the counts", async () => {
    await signInAs("ADMIN");
    await world();
    await expect(generateChargesAction({}, form({ month: "2027-03", dueOn: "2027-03-10" }))).rejects.toThrow("NEXT_REDIRECT:/admin/finance?month=2027-03&done=chargesMade&made=2&skipped=0&nofee=0");
    expect(await prisma.feeCharge.count()).toBe(2);
    await expect(generateChargesAction({}, form({ month: "2027-03", dueOn: "2027-03-10" }))).rejects.toThrow("made=0&skipped=2");
    expect(await prisma.feeCharge.count()).toBe(2);
  });

  it("shows a mistake under the field and keeps what was typed", async () => {
    await signInAs("ADMIN");
    await world();
    const state = await generateChargesAction({}, form({ month: "", dueOn: "2027-03-10" }));
    expect(state.fieldErrors?.month).toBeTruthy();
    expect(state.values).toEqual({ month: "", dueOn: "2027-03-10" });
  });
});

describe("recording a payment from the form", () => {
  it("works out the total from the amounts typed next to each charge, and opens the receipt", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id);
    const b = await w.charge(w.bilal.id);
    await expect(recordPaymentAction({}, form({ ...payFields, method: "MOBILE_MONEY", reference: "QK12AB", [`amount_${a.id}`]: "600.50", [`amount_${b.id}`]: "1,000" }))).rejects.toThrow(/NEXT_REDIRECT:\/admin\/finance\/payments\/\d+\?done=paymentRecorded/);
    const payment = await prisma.payment.findFirstOrThrow({ include: { allocations: { orderBy: { chargeId: "asc" } } } });
    expect(payment).toMatchObject({ amountCents: 160050, method: "MOBILE_MONEY", reference: "QK12AB", payerName: "Fatima Hassan" });
    expect(payment.allocations.map((x) => x.amountCents)).toEqual([60050, 100000]);
  });

  it("ignores an empty box, and says which box has a mistake, keeping everything typed", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id);
    const b = await w.charge(w.bilal.id);
    const typed = { ...payFields, [`amount_${a.id}`]: "12.345", [`amount_${b.id}`]: "" };
    const state = await recordPaymentAction({}, form(typed));
    expect(state.fieldErrors?.[`amount_${a.id}`]).toBeTruthy();
    expect(state.fieldErrors?.[`amount_${b.id}`]).toBeUndefined();
    expect(state.values).toMatchObject(typed);
    expect(await prisma.payment.count()).toBe(0);
  });

  it("asks for at least one amount", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id);
    const state = await recordPaymentAction({}, form({ ...payFields, [`amount_${a.id}`]: "  " }));
    expect(state.fieldErrors?.allocations?.[0]).toMatch(/at least one charge/);
  });

  it("refuses more than is owed with a message about the list of charges, and saves nothing", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id, { amountCents: 50000 });
    const state = await recordPaymentAction({}, form({ ...payFields, [`amount_${a.id}`]: "900" }));
    expect(state.fieldErrors?.allocations?.[0]).toContain("KES 500.00 left");
    expect(await prisma.payment.count()).toBe(0);
  });

  it("shows a mistake in the payer or the date under its own field", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id);
    const state = await recordPaymentAction({}, form({ ...payFields, payerName: "", paidOn: "2030-01-01", [`amount_${a.id}`]: "100" }));
    expect(state.fieldErrors?.payerName).toBeTruthy();
    expect(state.fieldErrors?.paidOn).toBeTruthy();
  });

  it("does not trust the charge numbers in the form: a charge that does not exist is refused", async () => {
    await signInAs("ADMIN");
    await world();
    const state = await recordPaymentAction({}, form({ ...payFields, amount_999999: "100", amount_abc: "100", "amount_": "100" }));
    expect(state.fieldErrors?.allocations).toBeTruthy();
    expect(await prisma.payment.count()).toBe(0);
  });
});

describe("voiding a payment from the form", () => {
  it("needs a reason, then voids and goes back to the receipt", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const a = await w.charge(w.amina.id);
    await expect(recordPaymentAction({}, form({ ...payFields, [`amount_${a.id}`]: "100" }))).rejects.toThrow("NEXT_REDIRECT");
    const payment = await prisma.payment.findFirstOrThrow();
    const missing = await voidPaymentAction({}, form({ paymentId: String(payment.id), reason: "" }));
    expect(missing.fieldErrors?.reason).toBeTruthy();
    await expect(voidPaymentAction({}, form({ paymentId: String(payment.id), reason: "entered twice" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/finance/payments/${payment.id}?done=paymentVoided`);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("VOIDED");
    expect((await voidPaymentAction({}, form({ paymentId: String(payment.id), reason: "again" }))).message).toMatch(/already voided/);
  });
});

describe("charges and the monthly fee from the student's fees page", () => {
  it("adds a charge, with its mistakes shown under the fields", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const bad = await addChargeAction({}, form({ studentId: String(w.amina.id), kind: "OTHER", label: "", month: "", amount: "abc", dueOn: "" }));
    expect(Object.keys(bad.fieldErrors ?? {}).sort()).toEqual(["amount", "dueOn", "label"]);
    await expect(addChargeAction({}, form({ studentId: String(w.amina.id), kind: "TUITION", label: "", month: "2027-04", amount: "1,500", dueOn: "2027-04-10" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/students/${w.amina.id}/fees?done=chargeAdded`);
    expect(await prisma.feeCharge.findFirstOrThrow()).toMatchObject({ label: "Tuition April 2027", amountCents: 150000 });
    const again = await addChargeAction({}, form({ studentId: String(w.amina.id), kind: "TUITION", label: "", month: "2027-04", amount: "1,500", dueOn: "2027-04-10" }));
    expect(again.fieldErrors?.month?.[0]).toMatch(/already has a tuition charge/);
  });

  it("cancels a charge with a reason, and sets or clears the monthly fee", async () => {
    await signInAs("ADMIN");
    const w = await world();
    const c = await w.charge(w.amina.id);
    expect((await cancelChargeAction({}, form({ studentId: String(w.amina.id), chargeId: String(c.id), reason: " " }))).fieldErrors?.reason).toBeTruthy();
    await expect(cancelChargeAction({}, form({ studentId: String(w.amina.id), chargeId: String(c.id), reason: "wrong student" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/students/${w.amina.id}/fees?done=chargeCancelled`);
    expect((await prisma.feeCharge.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("CANCELLED");

    expect((await setMonthlyFeeAction({}, form({ studentId: String(w.amina.id), amount: "12.345" }))).fieldErrors?.amount).toBeTruthy();
    await expect(setMonthlyFeeAction({}, form({ studentId: String(w.amina.id), amount: "2,000.50" }))).rejects.toThrow("done=feeSet");
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.amina.id } })).monthlyFeeCents).toBe(200050);
    await expect(setMonthlyFeeAction({}, form({ studentId: String(w.amina.id), amount: "" }))).rejects.toThrow("done=feeSet");
    expect((await prisma.student.findUniqueOrThrow({ where: { id: w.amina.id } })).monthlyFeeCents).toBeNull();
  });

  it("refuses a request with no student", async () => {
    await signInAs("ADMIN");
    expect((await addChargeAction({}, form({ kind: "OTHER", label: "x", amount: "1", dueOn: "2027-03-01" }))).message).toMatch(/not valid/);
    expect((await setMonthlyFeeAction({}, form({ amount: "1" }))).message).toMatch(/not valid/);
    expect((await cancelChargeAction({}, form({ reason: "x" }))).message).toMatch(/not valid/);
  });
});
