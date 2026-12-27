import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createSession, getSessionUser } from "@/lib/auth/session";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// The Prisma adapter assumes every database connection runs in UTC. If a
// connection used the server's own time zone instead, every time we write
// would be stored hours off, and times written by the database itself (now())
// would be read back hours off. These tests would catch that.

beforeEach(resetDatabase);
afterAll(disconnect);

// A separate, plain connection that does not go through Prisma, so it can
// check what is really stored. extract(epoch ...) does not depend on any time
// zone setting.
async function storedEpochMs(sql: string, params: unknown[] = []): Promise<number> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query(sql, params);
    return Number(result.rows[0].ms);
  } finally {
    await client.end();
  }
}

describe("times are stored as the true moment, whatever the server's time zone", () => {
  it("the app's connection runs in UTC", async () => {
    const rows = await prisma.$queryRaw<{ timezone: string }[]>`SELECT current_setting('timezone') AS timezone`;
    expect(rows[0].timezone).toBe("UTC");
  });

  it("a time written through Prisma is the same moment in the database", async () => {
    const user = await createTestUser();
    const expiresAt = new Date("2030-06-15T12:34:56.789Z");
    const { token } = await createSession(user.id, new Date(expiresAt.getTime() - 8 * 60 * 60 * 1000));

    const ms = await storedEpochMs(
      "SELECT (extract(epoch from expires_at) * 1000)::bigint AS ms FROM sessions WHERE user_id = $1",
      [user.id],
    );
    expect(ms).toBe(expiresAt.getTime());
    expect(token).toBeTruthy();
  });

  it("a time the database sets itself (now()) is read back as the true moment", async () => {
    const user = await createTestUser(); // created_at comes from the database default
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(Math.abs(stored.createdAt.getTime() - Date.now())).toBeLessThan(10_000);
  });

  it("raw SQL and the app agree on whether a session has expired", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id);

    // Make it expire one minute ago using the DATABASE's own clock.
    await prisma.$executeRaw`UPDATE sessions SET expires_at = now() - interval '1 minute'`;

    const [row] = await prisma.$queryRaw<{ expired: boolean }[]>`SELECT expires_at < now() AS expired FROM sessions`;
    expect(row.expired).toBe(true);
    expect(await getSessionUser(token, new Date())).toBeNull(); // the app agrees: expired

    // And one minute from now using the database clock: valid.
    const second = await createSession(user.id);
    await prisma.$executeRaw`UPDATE sessions SET expires_at = now() + interval '1 minute' WHERE token_hash <> ''`;
    expect(await getSessionUser(second.token, new Date())).not.toBeNull();
  });
});
