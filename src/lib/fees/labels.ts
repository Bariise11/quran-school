import type { ChargeState, MonthStatus } from "./fees";

// The words shown for the fixed choices of the fees pages.

export const PAYMENT_METHOD_LABELS = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", MOBILE_MONEY: "Mobile money", OTHER: "Other" } as const;

export const CHARGE_STATE_LABELS: Record<ChargeState | MonthStatus, string> = {
  UNPAID: "Unpaid",
  PARTIAL: "Partly paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  CANCELLED: "Cancelled",
  NO_CHARGE: "No charge",
};
