import { describe, expect, it } from "vitest";
import { chargeState } from "@/lib/fees/fees";
import { MAX_CENTS, centsToInput, formatMoney, parseAmount, splitOldestFirst } from "@/lib/fees/money";

// Money is whole cents. These tests check the typing, the display and the splitting for exactness.

const cents = (input: string) => {
  const parsed = parseAmount(input);
  if (!parsed.ok) throw new Error(`refused: ${parsed.message}`);
  return parsed.cents;
};

describe("typing an amount", () => {
  it.each([
    ["1500", 150000],
    ["1500.5", 150050],
    ["1500.50", 150050],
    ["0.05", 5],
    ["0.5", 50],
    ["  12.34  ", 1234],
    ["1,500", 150000],
    ["1,500.50", 150050],
    ["1,234,567.89", 123456789],
    ["007", 700],
    ["10000000", MAX_CENTS],
  ])("reads %s as %i cents", (input, expected) => {
    expect(cents(input)).toBe(expected);
  });

  it.each([
    ["an empty amount", ""],
    ["only spaces", "   "],
    ["zero", "0"],
    ["zero with decimals", "0.00"],
    ["a third decimal", "12.345"],
    ["a minus sign", "-5"],
    ["a plus sign", "+5"],
    ["a currency sign", "KES 500"],
    ["a dollar sign", "$5"],
    ["letters", "abc"],
    ["an exponent", "1e3"],
    ["a comma in the wrong place", "1,50"],
    ["a comma and no thousands", "12,34"],
    ["a decimal comma", "12,50"],
    ["two dots", "1.2.3"],
    ["a trailing dot", "12."],
    ["a leading dot", ".5"],
    ["more than the limit", "10000000.01"],
    ["a huge number", "99999999999999999999"],
    ["a 1000-digit number", "9".repeat(1000)],
  ])("refuses %s", (_name, input) => {
    expect(parseAmount(input)).toMatchObject({ ok: false });
  });

  it("refuses anything that is not text, so a floating-point number never gets in", () => {
    for (const value of [12.5, 0.1 + 0.2, null, undefined, {}, [], true]) expect(parseAmount(value)).toMatchObject({ ok: false });
  });

  it("adds exactly: 0.10 + 0.20 is 0.30, and a thousand times 0.10 is 100.00", () => {
    expect(cents("0.10") + cents("0.20")).toBe(cents("0.30"));
    let total = 0;
    for (let i = 0; i < 1000; i++) total += cents("0.10");
    expect(total).toBe(10000);
  });
});

describe("showing an amount", () => {
  it("writes the currency, the thousands and always 2 decimals", () => {
    expect(formatMoney(150000)).toBe("KES 1,500.00");
    expect(formatMoney(150050)).toBe("KES 1,500.50");
    expect(formatMoney(5)).toBe("KES 0.05");
    expect(formatMoney(0)).toBe("KES 0.00");
    expect(formatMoney(123456789)).toBe("KES 1,234,567.89");
    expect(formatMoney(MAX_CENTS)).toBe("KES 10,000,000.00");
    expect(formatMoney(150000, "USD")).toBe("USD 1,500.00");
    expect(formatMoney(-250)).toBe("KES -2.50");
  });

  it("gives back the same number when it is typed again", () => {
    for (const value of [1, 5, 99, 100, 150050, 123456789, MAX_CENTS]) expect(cents(centsToInput(value))).toBe(value);
    expect(centsToInput(150050)).toBe("1500.50");
  });
});

describe("sharing a payment over charges, oldest first", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const charges = [
    { id: 3, balanceCents: 100000, dueOn: day("2027-03-10") },
    { id: 1, balanceCents: 100000, dueOn: day("2027-01-10") },
    { id: 2, balanceCents: 50000, dueOn: day("2027-02-10") },
  ];

  it("pays the charge due first first, each up to what it owes", () => {
    expect(splitOldestFirst(120000, charges)).toEqual({
      allocations: [
        { chargeId: 1, amountCents: 100000 },
        { chargeId: 2, amountCents: 20000 },
      ],
      leftoverCents: 0,
    });
  });

  it("the pieces always add up to the payment, or the rest is reported as left over", () => {
    for (const amount of [1, 99999, 100000, 100001, 250000, 250001, 999999]) {
      const { allocations, leftoverCents } = splitOldestFirst(amount, charges);
      expect(allocations.reduce((sum, a) => sum + a.amountCents, 0) + leftoverCents).toBe(amount);
      expect(leftoverCents).toBe(Math.max(0, amount - 250000));
    }
  });

  it("skips charges that are already paid, and handles no charges at all", () => {
    expect(splitOldestFirst(500, [{ id: 1, balanceCents: 0, dueOn: day("2027-01-10") }])).toEqual({ allocations: [], leftoverCents: 500 });
    expect(splitOldestFirst(500, [])).toEqual({ allocations: [], leftoverCents: 500 });
  });
});

describe("the state of a charge", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const today = day("2027-02-15");
  const charge = (over: Partial<{ status: "ACTIVE" | "CANCELLED"; amountCents: number; dueOn: Date }> = {}) => ({ status: "ACTIVE" as const, amountCents: 100000, dueOn: day("2027-03-10"), ...over });

  it("is unpaid, partly paid or paid before the due date", () => {
    expect(chargeState(charge(), 0, today)).toBe("UNPAID");
    expect(chargeState(charge(), 1, today)).toBe("PARTIAL");
    expect(chargeState(charge(), 99999, today)).toBe("PARTIAL");
    expect(chargeState(charge(), 100000, today)).toBe("PAID");
  });

  it("is overdue when the due date has passed and it is not fully paid, even if part is paid", () => {
    expect(chargeState(charge({ dueOn: day("2027-02-14") }), 0, today)).toBe("OVERDUE");
    expect(chargeState(charge({ dueOn: day("2027-02-14") }), 50000, today)).toBe("OVERDUE");
    expect(chargeState(charge({ dueOn: day("2027-02-14") }), 100000, today)).toBe("PAID");
  });

  it("is not overdue on the due date itself", () => {
    expect(chargeState(charge({ dueOn: today }), 0, today)).toBe("UNPAID");
  });

  it("is cancelled whatever was paid", () => {
    expect(chargeState(charge({ status: "CANCELLED" }), 0, today)).toBe("CANCELLED");
    expect(chargeState(charge({ status: "CANCELLED", dueOn: day("2020-01-01") }), 0, today)).toBe("CANCELLED");
  });
});
