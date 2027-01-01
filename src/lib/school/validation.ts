import { z } from "zod";
import { emailSchema, newPasswordSchema } from "@/lib/auth/schemas";
import { nameSchema, phoneSchema, text } from "@/lib/users/validation";

// Input rules for classes, students and the links between people. Every rule
// runs on the server; the screens only show the messages.

export const classNameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "Enter the class name.")
      .max(60, "The class name is too long (60 characters at most).")
      .refine((value) => !/\p{Cc}/u.test(value), "The name contains characters that are not allowed."),
  );

export const TEACHER_ROLES = ["MAIN", "ASSISTANT"] as const;
export const GUARDIAN_RELATIONSHIPS = ["MOTHER", "FATHER", "GUARDIAN", "OTHER"] as const;

// A date typed as 2014-03-09 (what a date field sends). It must be a real
// calendar day: 2014-02-30 is refused, not moved to March.
export const dateField = (emptyMessage: string) =>
  z
    .string()
    .trim()
    .min(1, emptyMessage)
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
    .refine((value) => {
      const [y, m, d] = value.split("-").map(Number);
      const date = new Date(Date.UTC(y, m - 1, d));
      return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
    }, "This date does not exist.")
    .transform((value) => new Date(`${value}T00:00:00.000Z`));

const EARLIEST_BIRTH = new Date("1900-01-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

// "Not in the future" is judged with one day of slack, because the school day
// can start before the server day (UTC) does.
const latestAllowed = (now: Date) => new Date(now.getTime() + DAY_MS);

export const GENDERS = ["MALE", "FEMALE"] as const;
export const PROGRAMS = ["QAIDA", "NAZRAH", "HIFZ", "TAJWEED", "MURAJAAH"] as const;

// One part of a name (first or last). Arabic and other scripts are fine.
const namePart = (label: string) =>
  z
    .string()
    .transform((value) => value.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(2, `Enter the ${label}.`)
        .max(50, `The ${label} is too long (50 characters at most).`)
        .refine((value) => !/\p{Cc}/u.test(value), "The name contains characters that are not allowed."),
    );

// Empty means "not given" and is saved as null.
const optionalDate = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .pipe(z.union([z.null(), dateField("")]));

export function studentDetailsSchema(now: Date) {
  return z
    .object({
      firstName: namePart("first name"),
      lastName: namePart("last name"),
      gender: z.enum(GENDERS, { error: "Choose Male or Female." }),
      program: z.enum(PROGRAMS, { error: "Choose a program." }),
      dateOfBirth: optionalDate,
      joinedOn: dateField("Enter the date the student enrolled."),
    })
    .superRefine((value, ctx) => {
      const problem = (path: string, message: string) => ctx.addIssue({ code: "custom", message, path: [path] });
      if (value.dateOfBirth) {
        if (value.dateOfBirth < EARLIEST_BIRTH) problem("dateOfBirth", "Check the date of birth.");
        else if (value.dateOfBirth > latestAllowed(now)) problem("dateOfBirth", "The date of birth can not be in the future.");
      }
      if (value.joinedOn > latestAllowed(now)) problem("joinedOn", "The enrolment date can not be in the future.");
      else if (value.dateOfBirth && value.joinedOn < value.dateOfBirth) problem("joinedOn", "The enrolment date can not be before the date of birth.");
    });
}

// The leaving date may be left empty: it then means today.
export function leavingSchema(now: Date) {
  return z.object({
    reason: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().min(3, "Write a reason (at least 3 characters).").max(500, "The reason is too long (500 characters at most).")),
    leftOn: z.union([z.literal("").transform(() => null), dateField("")]).superRefine((value, ctx) => {
      if (value && value > latestAllowed(now)) ctx.addIssue({ code: "custom", message: "The leaving date can not be in the future." });
    }),
  });
}

export const guardianSchema = z.object({
  relationship: z.enum(GUARDIAN_RELATIONSHIPS, { error: "Choose how this person is related." }),
});

// The first word is the first name and the rest is the last name (a one-word
// name has an empty last name). Used to fill the name columns of test records
// and of old records; the forms ask for the two parts separately.
export function splitName(fullName: string): { firstName: string; lastName: string } {
  const [firstName = "", ...rest] = fullName.trim().split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

// A parent typed in while adding a student. The field names start with "parent"
// so they never clash with the student's own fields. The phone is required. An
// email makes a sign-in account (then a password is required too); without an
// email the parent is only a contact record.
export const newParentSchema = z
  .object({
    parentName: nameSchema,
    parentPhone: phoneSchema.refine((value) => value !== null, "Enter the parent's phone number."),
    parentEmail: z
      .string()
      .trim()
      .pipe(z.union([z.literal("").transform(() => null), emailSchema])),
    relationship: guardianSchema.shape.relationship,
    parentPassword: z.string(),
    parentConfirmPassword: z.string(),
  })
  .superRefine((value, ctx) => {
    if (!value.parentEmail) return;
    const password = newPasswordSchema.safeParse(value.parentPassword);
    if (!password.success) for (const issue of password.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: ["parentPassword"] });
    else if (value.parentPassword !== value.parentConfirmPassword) ctx.addIssue({ code: "custom", message: "The two passwords are not the same.", path: ["parentConfirmPassword"] });
  });

export const teacherRoleSchema =z.enum(TEACHER_ROLES, { error: "Choose Main teacher or Assistant." });

// A record number from a form field or an address (text), or from code (a
// number): digits only, above zero.
export const parseId = (value: unknown): number | null => {
  const raw = typeof value === "number" ? String(value) : text(value);
  return /^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
};
