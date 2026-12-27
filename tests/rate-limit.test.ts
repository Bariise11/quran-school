import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  EMAIL_LIMIT,
  IP_LIMIT,
  WINDOW_MS,
  checkLoginAllowed,
  clearFailedLogins,
  deleteOldFailedLogins,
  recordFailedLogin,
} from "@/lib/auth/rate-limit";
import { disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const MIN = 60 * 1000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const rowCount = () => prisma.failedLogin.count();

// Inserts failures directly, with chosen times, for fast set-up.
async function seed(rows: { email: string; ip?: string | null; time: Date }[]) {
  await prisma.failedLogin.createMany({
    data: rows.map((r) => ({ email: r.email, ipAddress: r.ip ?? null, createdAt: r.time })),
  });
}

beforeEach(resetDatabase);
afterAll(disconnect);

describe("the limits", () => {
  it("are 5 per email, 30 per IP, within 15 minutes", () => {
    expect(EMAIL_LIMIT).toBe(5);
    expect(IP_LIMIT).toBe(30);
    expect(WINDOW_MS).toBe(15 * MIN);
  });
});

describe("the email limit blocks further attempts", () => {
  it("allows a first attempt and up to 4 failures", async () => {
    expect(await checkLoginAllowed({ email: "ali@school.com" }, T0)).toEqual({ allowed: true });
    for (let i = 0; i < EMAIL_LIMIT - 1; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN));
    }
    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(4 * MIN))).toEqual({ allowed: true });
  });

  it("blocks after the 5th failure and says how long to wait", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN)); // 08:00 ... 08:04
    }
    // Checked at 08:05. The first failure (08:00) leaves the window at 08:15.
    const result = await checkLoginAllowed({ email: "ali@school.com" }, at(5 * MIN));
    expect(result).toEqual({ allowed: false, retryAfterSeconds: 10 * 60 });
  });

  it("stays blocked until the moment the oldest failure leaves the window, then allows again", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN));
    }
    const justBefore = await checkLoginAllowed({ email: "ali@school.com" }, at(15 * MIN - 1));
    expect(justBefore).toEqual({ allowed: false, retryAfterSeconds: 1 });

    const exactly = await checkLoginAllowed({ email: "ali@school.com" }, at(15 * MIN));
    expect(exactly).toEqual({ allowed: true });
  });

  it("rounds the wait up to whole seconds, never to zero", async () => {
    await seed(Array.from({ length: 5 }, () => ({ email: "ali@school.com", time: T0 })));
    const result = await checkLoginAllowed({ email: "ali@school.com" }, at(15 * MIN - 500));
    expect(result).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it("does not block slow guessing spread over more than the window", async () => {
    for (let i = 0; i < 5; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * 4 * MIN)); // 0, 4, 8, 12, 16 minutes
    }
    // At minute 16 the failure from minute 0 has left the window: only 4 count.
    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(16 * MIN))).toEqual({ allowed: true });
  });

  it("counts different spellings of the same email together", async () => {
    const spellings = [" ALI@school.com ", "Ali@School.COM", "ali@school.com", "\tali@SCHOOL.com\n", "aLi@school.com"];
    for (const [i, email] of spellings.entries()) {
      await recordFailedLogin({ email }, at(i * MIN));
    }
    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(5 * MIN))).toMatchObject({ allowed: false });
    expect(await checkLoginAllowed({ email: "  ALI@SCHOOL.COM" }, at(5 * MIN))).toMatchObject({ allowed: false });
  });

  it("stores the email trimmed and lower-case", async () => {
    await recordFailedLogin({ email: "  Ali@School.COM " }, T0);
    const row = await prisma.failedLogin.findFirstOrThrow();
    expect(row.email).toBe("ali@school.com");
  });

  it("does not affect other emails", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN));
    }
    expect(await checkLoginAllowed({ email: "omar@school.com" }, at(5 * MIN))).toEqual({ allowed: true });
  });

  it("blocks an email that does not exist in the same way (nothing reveals which emails are real)", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "nobody-here@school.com" }, at(i * MIN));
    }
    expect(await checkLoginAllowed({ email: "nobody-here@school.com" }, at(5 * MIN))).toMatchObject({
      allowed: false,
    });
  });

  it("only reads: checking, even many times, never adds a failure or extends the block", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN));
    }
    for (let i = 0; i < 10; i++) {
      await checkLoginAllowed({ email: "ali@school.com" }, at(6 * MIN));
    }
    expect(await rowCount()).toBe(EMAIL_LIMIT);
    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(15 * MIN))).toEqual({ allowed: true });
  });
});

describe("the IP limit blocks further attempts", () => {
  const manyEmailsFromOneIp = (count: number, ip: string) =>
    Array.from({ length: count }, (_, i) => ({ email: `guess${i}@school.com`, ip, time: at(i * 1000) }));

  it("allows 29 failures from one IP, using different emails", async () => {
    await seed(manyEmailsFromOneIp(IP_LIMIT - 1, "203.0.113.7"));
    expect(await checkLoginAllowed({ email: "new@school.com", ip: "203.0.113.7" }, at(MIN))).toEqual({
      allowed: true,
    });
  });

  it("blocks that IP after the 30th failure, even for an email never tried before", async () => {
    await seed(manyEmailsFromOneIp(IP_LIMIT, "203.0.113.7"));
    const result = await checkLoginAllowed({ email: "brand-new@school.com", ip: "203.0.113.7" }, at(MIN));
    expect(result).toMatchObject({ allowed: false });
  });

  it("does not block a different IP", async () => {
    await seed(manyEmailsFromOneIp(IP_LIMIT, "203.0.113.7"));
    expect(await checkLoginAllowed({ email: "new@school.com", ip: "198.51.100.9" }, at(MIN))).toEqual({
      allowed: true,
    });
  });

  it("does not block people who give no IP address (only the email limit applies)", async () => {
    await seed(manyEmailsFromOneIp(IP_LIMIT, "203.0.113.7"));
    expect(await checkLoginAllowed({ email: "new@school.com" }, at(MIN))).toEqual({ allowed: true });
    expect(await checkLoginAllowed({ email: "new@school.com", ip: null }, at(MIN))).toEqual({ allowed: true });
    expect(await checkLoginAllowed({ email: "new@school.com", ip: "   " }, at(MIN))).toEqual({ allowed: true });
  });

  it("releases the IP after the window, like the email limit", async () => {
    await seed(Array.from({ length: IP_LIMIT }, (_, i) => ({ email: `g${i}@school.com`, ip: "203.0.113.7", time: T0 })));
    expect(await checkLoginAllowed({ email: "x@school.com", ip: "203.0.113.7" }, at(15 * MIN - 1))).toMatchObject({
      allowed: false,
    });
    expect(await checkLoginAllowed({ email: "x@school.com", ip: "203.0.113.7" }, at(15 * MIN))).toEqual({
      allowed: true,
    });
  });

  it("trims the IP, and treats an absurdly long IP as unknown", async () => {
    await recordFailedLogin({ email: "a@school.com", ip: "  203.0.113.7 " }, T0);
    await recordFailedLogin({ email: "b@school.com", ip: "9".repeat(200) }, T0);
    const rows = await prisma.failedLogin.findMany({ orderBy: { id: "asc" } });
    expect(rows[0].ipAddress).toBe("203.0.113.7");
    expect(rows[1].ipAddress).toBeNull();
  });

  it("uses the longer wait when both the email and the IP are blocked", async () => {
    // Email blocked until 08:15 (first of 5 failures at 08:00).
    await seed(Array.from({ length: EMAIL_LIMIT }, () => ({ email: "ali@school.com", ip: "203.0.113.7", time: T0 })));
    // IP blocked until 08:25 (30 failures, the 1st counted at 08:10).
    await seed(
      Array.from({ length: IP_LIMIT }, (_, i) => ({ email: `g${i}@school.com`, ip: "203.0.113.7", time: at(10 * MIN) })),
    );
    const result = await checkLoginAllowed({ email: "ali@school.com", ip: "203.0.113.7" }, at(11 * MIN));
    expect(result).toEqual({ allowed: false, retryAfterSeconds: 14 * 60 });
  });
});

describe("a successful login clears that person's failures", () => {
  it("lets them try again straight away", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await recordFailedLogin({ email: "ali@school.com" }, at(i * MIN));
    }
    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(5 * MIN))).toMatchObject({ allowed: false });

    await clearFailedLogins("  ALI@school.com ");

    expect(await checkLoginAllowed({ email: "ali@school.com" }, at(5 * MIN))).toEqual({ allowed: true });
  });

  it("does not clear other people's failures", async () => {
    await recordFailedLogin({ email: "ali@school.com" }, T0);
    await recordFailedLogin({ email: "omar@school.com" }, T0);
    await clearFailedLogins("ali@school.com");
    const left = await prisma.failedLogin.findMany();
    expect(left.map((r) => r.email)).toEqual(["omar@school.com"]);
  });
});

describe("housekeeping", () => {
  it("deleteOldFailedLogins removes only failures that can no longer block anyone", async () => {
    await seed([
      { email: "old@school.com", time: at(-20 * MIN) },
      { email: "edge@school.com", time: at(-15 * MIN) }, // exactly at the window edge: no longer counts
      { email: "recent@school.com", time: at(-14 * MIN) },
      { email: "now@school.com", time: T0 },
    ]);
    const removed = await deleteOldFailedLogins(T0);
    expect(removed).toBe(2);
    const left = (await prisma.failedLogin.findMany()).map((r) => r.email).sort();
    expect(left).toEqual(["now@school.com", "recent@school.com"]);
  });
});
