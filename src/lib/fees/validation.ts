import { z } from "zod";
import { dateField, parseId } from "@/lib/school/validation";
import { nameSchema } from "@/lib/users/validation";
import { parseAmount } from "./money";

// Input rules for fees. Every rule runs on the server; the screens only show the messages.

export const amountField = z.unknown().transform((value, ctx) => {
  const parsed = parseAmount(value);
  if (!parsed.ok) {
    ctx.addIssue({ code: "custom", message: parsed.message });
    return z.NEVER;
  }
  return parsed.cents;
});

const DAY_MS = 24 * 60 * 60 * 1000;
const tidy = (value: string) => value.trim().replace(/\s+/g, " ");
const noControlCharacters = (value: string) => !/\p{Cc}/u.test(value);

// "2027-01" -> the first day of that month.
export const monthField = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month.")
  .transform((value) => new Date(`${value}-01T00:00:00.000Z`))
  .refine((date) => date.getUTCFullYear() >= 2000 && date.getUTCFullYear() <= 2100, "Choose a month.");

export const chargeKinds = ["TUITION", "OTHER"] as const;

export const chargeSchema = z
  .object({
    kind: z.enum(chargeKinds, { error: "Choose the kind of charge." }),
    // Tuition is made for a month and gets its label from it; another charge needs a label.
    label: z.string().transform(tidy).pipe(z.string().max(100, "The label is too long (100 characters at most).").refine(noControlCharacters, "The label contains characters that are not allowed.")),
    month: z.string(),
    amount: amountField,
    dueOn: dateField("Enter the due date."),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "OTHER" && value.label.length < 2) ctx.addIssue({ code: "custom", message: "Enter what the charge is for.", path: ["label"] });
    // A one-off charge may also belong to a month; when it does, the month must be valid.
    if ((value.kind === "TUITION" || value.month.trim() !== "") && !monthField.safeParse(value.month).success) {
      ctx.addIssue({ code: "custom", message: "Choose a month.", path: ["month"] });
    }
  });

export const paymentMethods = ["CASH", "BANK_TRANSFER", "MOBILE_MONEY", "OTHER"] as const;

const allocationSchema = z.object({
  chargeId: z
    .unknown()
    .transform((value) => parseId(value))
    .refine((value): value is number => value !== null, "Choose a charge."),
  amount: amountField,
});

export const MAX_ALLOCATIONS = 200;

export function paymentSchema(now: Date) {
  return z.object({
    payerName: nameSchema,
    amount: amountField,
    paidOn: dateField("Enter the date the money was received.").refine((date) => date.getTime() <= now.getTime() + DAY_MS, "The payment date can not be in the future."),
    method: z.enum(paymentMethods, { error: "Choose how it was paid." }),
    // A bank or mobile-money reference. Optional; empty means none.
    reference: z
      .string()
      .transform(tidy)
      .pipe(z.string().max(100, "The reference is too long (100 characters at most).").refine(noControlCharacters, "The reference contains characters that are not allowed."))
      .transform((value) => (value === "" ? null : value)),
    allocations: z.array(allocationSchema).min(1, "Choose at least one charge to pay.").max(MAX_ALLOCATIONS, `A payment can pay at most ${MAX_ALLOCATIONS} charges.`),
  });
}
