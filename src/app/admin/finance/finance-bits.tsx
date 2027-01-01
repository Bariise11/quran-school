import type { ChargeState, MonthStatus } from "@/lib/fees/fees";
import { CHARGE_STATE_LABELS } from "@/lib/fees/labels";
import { Badge } from "../../_components/page-bits";

// Small pieces shared by the Finance pages.

// Shown on the next page after a successful change (the ?done= part of the address).
export const FINANCE_DONE = {
  chargeAdded: "The charge was added.",
  chargeCancelled: "The charge was cancelled.",
  feeSet: "The monthly fee was saved.",
  paymentRecorded: "The payment was recorded. Here is the receipt.",
  paymentVoided: "The payment was voided. It stays on record, and the charges it paid are owed again.",
} as const;
export type FinanceDoneKey = keyof typeof FINANCE_DONE;
export const isFinanceDoneKey = (value: unknown): value is FinanceDoneKey => typeof value === "string" && Object.hasOwn(FINANCE_DONE, value);

const TONES: Record<ChargeState | MonthStatus, "plain" | "green" | "grey" | "red"> = {
  PAID: "green",
  OVERDUE: "red",
  PARTIAL: "plain",
  UNPAID: "grey",
  CANCELLED: "grey",
  NO_CHARGE: "grey",
};

export function StateBadge({ state }: { state: ChargeState | MonthStatus }) {
  return <Badge tone={TONES[state]}>{CHARGE_STATE_LABELS[state]}</Badge>;
}

// "2027-02" -> "February 2027", and the months before and after it.
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthLabel = (month: string) => monthName.format(new Date(`${month}-01T00:00:00.000Z`));
export const shiftMonth = (month: string, by: number) => {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, m - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
