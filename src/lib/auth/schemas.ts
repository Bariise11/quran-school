import { z } from "zod";
import { normalizeEmail } from "./email";
import {
  MAX_PASSWORD_BYTES,
  MIN_PASSWORD_LENGTH,
  isPasswordTooLong,
  passwordLength,
} from "./password";

const TOO_LONG_MESSAGE = `Password is too long. The limit is ${MAX_PASSWORD_BYTES} bytes, and some characters (such as Arabic letters or emoji) use more than one byte.`;

// Trim and lower-case first, then check the shape. The same normalizeEmail()
// is used everywhere, so the saved email and the login email always match.
export const emailSchema = z
  .string()
  .min(1, "Enter your email address.")
  .max(320, "Email address is too long.")
  .transform(normalizeEmail)
  .pipe(z.email("Enter a valid email address."));

// Login: the person types a password we already have a hash for. We do not
// check the minimum length here, so older passwords keep working if the rule
// changes, but we do refuse anything over 72 bytes (see verifyPassword).
export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, "Enter your password.")
    .refine((password) => !isPasswordTooLong(password), TOO_LONG_MESSAGE),
});

// Setting a new password (the seed script now, user creation later).
// Length is counted after NFKC normalization, the same form that gets hashed.
export const newPasswordSchema = z
  .string()
  .refine(
    (password) => passwordLength(password) >= MIN_PASSWORD_LENGTH,
    `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
  )
  .refine((password) => !isPasswordTooLong(password), TOO_LONG_MESSAGE);

export type LoginInput = z.infer<typeof loginSchema>;
