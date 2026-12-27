import { z } from "zod";
import { emailSchema, newPasswordSchema } from "@/lib/auth/schemas";

// Input rules for sign-up and for the admin's user forms. Every rule runs on
// the server; the screens only show the messages.

// Arabic and other scripts are fine. Spaces are tidied; control characters are refused.
export const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "Enter the full name.")
      .max(100, "The name is too long (100 characters at most).")
      .refine((value) => !/\p{Cc}/u.test(value), "The name contains characters that are not allowed."),
  );

// Optional. Empty means "no phone number" and is saved as null.
const PHONE_FORMAT = /^\+?[0-9 ()-]{6,20}$/;
export const phoneSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z.union([
      z.literal("").transform(() => null),
      z.string().regex(PHONE_FORMAT, "Enter a phone number with digits only (you may use + ( ) - and spaces)."),
    ]),
  );

// Sign-up can only ask for these two. ADMIN is not on the list, so the server
// refuses it whatever the browser sends.
export const SIGNUP_ROLES = ["PARENT", "TEACHER"] as const;

const passwordsMatch = (value: { password: string; confirmPassword: string }) => value.password === value.confirmPassword;
const MISMATCH = { message: "The two passwords are not the same.", path: ["confirmPassword"] };

export const signupSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    role: z.enum(SIGNUP_ROLES, { error: "Choose Parent or Teacher." }),
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch, MISMATCH);

// The admin may also create another administrator.
export const ADMIN_CREATE_ROLES = ["ADMIN", "TEACHER", "PARENT"] as const;

export const adminCreateUserSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    role: z.enum(ADMIN_CREATE_ROLES, { error: "Choose a role." }),
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch, MISMATCH);

// Editing a person: the role is deliberately NOT editable (see admin-users.ts).
export const adminEditUserSchema = z.object({ name: nameSchema, email: emailSchema, phone: phoneSchema });

export const reasonSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().min(3, "Write a reason (at least 3 characters).").max(500, "The reason is too long (500 characters at most)."));

// FormData gives null for a missing field; the schemas expect text.
export const text = (value: unknown): string => (typeof value === "string" ? value : "");
