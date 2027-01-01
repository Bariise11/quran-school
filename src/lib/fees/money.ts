// Money helpers. An amount is a whole number of CENTS (100 cents to the shilling), never a
// decimal number: 0.10 + 0.20 must be exactly 0.30, and a floating-point number can not promise that.
// Nothing here divides money. An amount typed as text is turned into cents by reading its digits.

export const MAX_CENTS = 1_000_000_000; // KES 10,000,000.00: also the database limit, and far below the INTEGER limit

export type ParsedAmount = { ok: true; cents: number } | { ok: false; message: string };

// "1500", "1500.5", "1,500.50" are fine. Not fine: a currency sign, a minus, a third decimal, letters, "1,50".
const PLAIN = /^\d+(\.\d{1,2})?$/;
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/;

export function parseAmount(input: unknown): ParsedAmount {
  const value = typeof input === "string" ? input.trim() : "";
  if (value === "") return { ok: false, message: "Enter an amount." };
  if (!PLAIN.test(value) && !GROUPED.test(value)) {
    return { ok: false, message: "Enter an amount like 1500 or 1,500.50: digits only, with at most 2 decimals." };
  }
  const [whole, fraction = ""] = value.replaceAll(",", "").split(".");
  // Check the length before turning the digits into a number, so a very long number is refused, not rounded.
  if (whole.replace(/^0+/, "").length > 10) return { ok: false, message: "This amount is too large." };
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (cents === 0) return { ok: false, message: "Enter an amount above 0." };
  if (cents > MAX_CENTS) return { ok: false, message: "This amount is too large." };
  return { ok: true, cents };
}

// 150000 -> "KES 1,500.00". A negative amount keeps its sign (it never is one in the database).
export function formatMoney(cents: number, currency = "KES"): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${currency} ${sign}${Math.trunc(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

// The same amount for a form field: no currency and no grouping, so it can be typed back in. 150000 -> "1500.00".
export function centsToInput(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

export type OpenCharge = { id: number; balanceCents: number; dueOn: Date };

// Shares a payment over the charges, the one due first first, each up to what it still owes.
// This is only a suggestion for the form (the administrator can change it): whatever is left over
// is returned, and a payment with money left over can not be recorded.
export function splitOldestFirst(amountCents: number, charges: OpenCharge[]): { allocations: { chargeId: number; amountCents: number }[]; leftoverCents: number } {
  const ordered = [...charges].sort((a, b) => a.dueOn.getTime() - b.dueOn.getTime() || a.id - b.id);
  const allocations: { chargeId: number; amountCents: number }[] = [];
  let left = amountCents;
  for (const charge of ordered) {
    if (left <= 0) break;
    const piece = Math.min(left, charge.balanceCents);
    if (piece <= 0) continue;
    allocations.push({ chargeId: charge.id, amountCents: piece });
    left -= piece;
  }
  return { allocations, leftoverCents: left };
}
