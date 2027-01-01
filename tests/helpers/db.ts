import { prisma } from "@/lib/prisma";
import type { Role, UserStatus } from "@/generated/prisma/enums";

// Second safety layer (the first is tests/setup.ts). Before anything is
// deleted, ask the database itself which database we are really connected to.
export async function assertConnectedToTestDatabase(): Promise<void> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  const name = rows[0]?.name ?? "";
  if (!/^.+_test$/.test(name)) {
    throw new Error(`Refusing to touch the database "${name}": its name must end in _test.`);
  }
}

// Empties every table and restarts the ID counters, so each test starts clean.
export async function resetDatabase(): Promise<void> {
  await assertConnectedToTestDatabase();
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "payment_allocations", "payments", "fee_charges", "agent_logs", "student_evaluations", "student_flags", "plan_items", "attendance", "mistakes", "lessons", "plans", "messages", "student_guardians", "class_teachers", "students", "classes", "sessions", "failed_logins", "signup_attempts", "audit_logs", "quran_ayahs", "surahs", "reference_sources", "users" RESTART IDENTITY CASCADE`,
  );
  // The settings row is not emptied (it must always exist), so put its values back to the defaults a test may have changed.
  await prisma.schoolSettings.update({ where: { id: 1 }, data: { schoolName: null, currency: "KES", timezone: "Africa/Nairobi", revisionOverdueDays: 14 } });
}

let counter = 0;

// A user for tests. Unless a real passwordHash is given, the hash is a
// placeholder that no password can match.
export async function createTestUser(
  options: {
    role?: Role;
    status?: UserStatus;
    email?: string;
    fullName?: string;
    passwordHash?: string;
  } = {},
) {
  counter += 1;
  const status = options.status ?? "ACTIVE";
  // The database requires a reason and a time for SUSPENDED and REMOVED.
  const needsReason = status === "SUSPENDED" || status === "REMOVED";
  return prisma.user.create({
    data: {
      fullName: options.fullName ?? `Test User ${counter}`,
      email: options.email ?? `user${counter}@example.invalid`,
      passwordHash: options.passwordHash ?? "not-a-real-hash",
      role: options.role ?? "TEACHER",
      status,
      ...(needsReason ? { statusReason: "test", statusChangedAt: new Date() } : {}),
    },
  });
}

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}
