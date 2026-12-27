import { prisma } from "@/lib/prisma";
import type { Role } from "@/generated/prisma/enums";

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
    `TRUNCATE TABLE "agent_logs", "attendance", "mistakes", "lessons", "plans", "messages", "students", "classes", "sessions", "failed_logins", "users" RESTART IDENTITY CASCADE`,
  );
}

let counter = 0;

// A user for tests. Unless a real passwordHash is given, the hash is a
// placeholder that no password can match.
export async function createTestUser(
  options: {
    role?: Role;
    isActive?: boolean;
    email?: string;
    fullName?: string;
    passwordHash?: string;
  } = {},
) {
  counter += 1;
  return prisma.user.create({
    data: {
      fullName: options.fullName ?? `Test User ${counter}`,
      email: options.email ?? `user${counter}@example.invalid`,
      passwordHash: options.passwordHash ?? "not-a-real-hash",
      role: options.role ?? "TEACHER",
      isActive: options.isActive ?? true,
    },
  });
}

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}
