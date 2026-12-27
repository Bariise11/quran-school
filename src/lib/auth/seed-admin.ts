import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "./password";
import { emailSchema, newPasswordSchema } from "./schemas";

// The value the placeholders in .env.example start with. If it is still there,
// the person forgot to fill the value in.
const PLACEHOLDER = "CHANGE_ME";

const seedAdminSchema = z.object({
  name: z.string().trim().min(1, "Enter the admin's name.").max(100, "The name is too long."),
  email: emailSchema,
  password: newPasswordSchema,
});

export type SeedAdminInput = { name: unknown; email: unknown; password: unknown };

export type SeedAdminResult =
  | { status: "created"; email: string }
  // An admin is already there, so nothing was changed.
  | { status: "already_exists" }
  // The input was refused; nothing was changed. Messages never contain the password.
  | { status: "refused"; problems: string[] };

const VARIABLE_NAMES = { name: "ADMIN_NAME", email: "ADMIN_EMAIL", password: "ADMIN_PASSWORD" } as const;

// Creates the very first admin account. It is safe to run again: it only ever
// creates an account when there is no admin at all, and it never changes an
// existing account (so a leftover .env cannot reset a password).
export async function seedAdmin(input: SeedAdminInput): Promise<SeedAdminResult> {
  // 1. Placeholders: tell the person exactly which line to edit.
  const unfilled = (Object.keys(VARIABLE_NAMES) as (keyof typeof VARIABLE_NAMES)[]).flatMap((key) => {
    const value = input[key];
    return typeof value === "string" && value.trim().toUpperCase() === PLACEHOLDER
      ? [`${VARIABLE_NAMES[key]} still has the ${PLACEHOLDER} placeholder. Edit it in .env.`]
      : [];
  });
  if (unfilled.length > 0) {
    return { status: "refused", problems: unfilled };
  }

  // 2. Validate. The messages come from the shared rules, e.g. "Password must
  //    be at least 12 characters." and never include the value itself.
  const parsed = seedAdminSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors;
    const problems = (Object.keys(VARIABLE_NAMES) as (keyof typeof VARIABLE_NAMES)[]).flatMap((key) =>
      (fieldErrors[key] ?? []).map((message) => `${VARIABLE_NAMES[key]}: ${message}`),
    );
    return { status: "refused", problems };
  }
  const { name, email, password } = parsed.data;

  // 3. If any admin exists, do nothing at all.
  if ((await prisma.user.count({ where: { role: "ADMIN" } })) > 0) {
    return { status: "already_exists" };
  }

  // 4. Never turn an existing teacher or parent into the admin by accident.
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    return {
      status: "refused",
      problems: [`ADMIN_EMAIL is already used by a non-admin account. Choose a different email.`],
    };
  }

  await prisma.user.create({
    data: { fullName: name, email, passwordHash: await hashPassword(password), role: "ADMIN", status: "ACTIVE" },
  });
  return { status: "created", email };
}
