import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ACCOUNT_NOT_ACTIVE_MESSAGES, INVALID_CREDENTIALS_MESSAGE, login } from "@/lib/auth/login";
import { hashPassword } from "@/lib/auth/password";
import { EMAIL_LIMIT, IP_LIMIT } from "@/lib/auth/rate-limit";
import { SESSION_DURATION_MS, getSessionUser } from "@/lib/auth/session";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const MIN = 60 * 1000;
const at = (ms: number) => new Date(T0.getTime() + ms);

const PASSWORD = "correct horse battery";
const WRONG = "wrong horse battery!";
let passwordHash: string;

const failureCount = () => prisma.failedLogin.count();
const sessionCount = () => prisma.session.count();

// The one result every credential failure must produce.
const INVALID_CREDENTIALS = {
  ok: false,
  reason: "invalid_credentials",
  message: INVALID_CREDENTIALS_MESSAGE,
};

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});
beforeEach(resetDatabase);
afterAll(disconnect);

describe("a successful login", () => {
  it("creates a session that works, lasting 8 hours", async () => {
    const user = await createTestUser({ role: "PARENT", email: "ali@school.com", passwordHash });

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expiresAt.getTime()).toBe(T0.getTime() + SESSION_DURATION_MS);
    expect(result.user).toEqual({
      id: user.id,
      fullName: user.fullName,
      email: "ali@school.com",
      role: "PARENT",
    });
    expect(await getSessionUser(result.token, T0)).toEqual(result.user);
  });

  it("never returns the password hash", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);
    expect(JSON.stringify(result)).not.toContain(passwordHash);
    expect(result).not.toHaveProperty("user.passwordHash");
  });

  it("accepts the email in any case and with spaces around it", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    const result = await login({ email: "  ALI@School.COM \n", password: PASSWORD }, T0);
    expect(result.ok).toBe(true);
  });

  it("works for each role: ADMIN, TEACHER and PARENT", async () => {
    for (const role of ["ADMIN", "TEACHER", "PARENT"] as const) {
      await createTestUser({ role, email: `${role.toLowerCase()}@school.com`, passwordHash });
      const result = await login({ email: `${role.toLowerCase()}@school.com`, password: PASSWORD }, T0);
      expect(result.ok && result.user.role).toBe(role);
    }
  });

  it("gives each login its own session", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    const first = await login({ email: "ali@school.com", password: PASSWORD }, T0);
    const second = await login({ email: "ali@school.com", password: PASSWORD }, T0);
    expect(first.ok && second.ok && first.token !== second.token).toBe(true);
    expect(await sessionCount()).toBe(2);
  });

  it("clears that person's earlier failures", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    await login({ email: "ali@school.com", password: WRONG }, at(0));
    await login({ email: "ali@school.com", password: WRONG }, at(MIN));
    expect(await failureCount()).toBe(2);

    await login({ email: "ali@school.com", password: PASSWORD }, at(2 * MIN));
    expect(await failureCount()).toBe(0);
  });
});

describe("unknown email and wrong password give exactly the same answer", () => {
  it("returns exactly the same result for an unknown email and a wrong password, for any account state", async () => {
    await createTestUser({ email: "real@school.com", passwordHash });
    await createTestUser({ email: "gone@school.com", passwordHash, status: "REMOVED" });
    await createTestUser({ email: "new@school.com", passwordHash, status: "PENDING" });

    const unknownEmail = await login({ email: "nobody@school.com", password: PASSWORD }, T0);
    const wrongPassword = await login({ email: "real@school.com", password: WRONG }, T0);
    // A wrong password gives the same answer even when the account is not active:
    // the account's state is only revealed to someone who knows the password.
    const removedWrongPassword = await login({ email: "gone@school.com", password: WRONG }, T0);
    const pendingWrongPassword = await login({ email: "new@school.com", password: WRONG }, T0);

    for (const result of [unknownEmail, wrongPassword, removedWrongPassword, pendingWrongPassword]) {
      expect(result).toEqual(INVALID_CREDENTIALS);
    }
    expect(INVALID_CREDENTIALS_MESSAGE).toBe("Invalid email or password.");
  });

  it("creates no session for any of them", async () => {
    await createTestUser({ email: "real@school.com", passwordHash });
    await login({ email: "nobody@school.com", password: PASSWORD }, T0);
    await login({ email: "real@school.com", password: WRONG }, T0);
    expect(await sessionCount()).toBe(0);
  });

  it("counts each of them as a failed login (normalized email, with the IP)", async () => {
    await createTestUser({ email: "real@school.com", passwordHash });

    await login({ email: "  Nobody@School.com", password: PASSWORD, ip: "203.0.113.7" }, T0);
    await login({ email: "real@school.com", password: WRONG, ip: "203.0.113.7" }, T0);

    const rows = await prisma.failedLogin.findMany({ orderBy: { id: "asc" } });
    expect(rows.map((r) => r.email)).toEqual(["nobody@school.com", "real@school.com"]);
    expect(rows.every((r) => r.ipAddress === "203.0.113.7")).toBe(true);
  });
});

describe("an account that is not active, with the right password", () => {
  it.each([
    ["PENDING", ACCOUNT_NOT_ACTIVE_MESSAGES.PENDING],
    ["SUSPENDED", ACCOUNT_NOT_ACTIVE_MESSAGES.SUSPENDED],
    ["REMOVED", ACCOUNT_NOT_ACTIVE_MESSAGES.REMOVED],
  ] as const)("a %s account is told clearly why, and gets no session", async (status, message) => {
    await createTestUser({ email: "blocked@school.com", role: "PARENT", passwordHash, status });

    const result = await login({ email: "blocked@school.com", password: PASSWORD }, T0);

    expect(result).toEqual({ ok: false, reason: "account_not_active", message });
    expect(await sessionCount()).toBe(0);
  });

  it("the messages never say what the admin wrote as the reason", async () => {
    const user = await createTestUser({ email: "blocked@school.com", passwordHash, status: "SUSPENDED" });
    await prisma.user.update({ where: { id: user.id }, data: { statusReason: "SECRET-NOTE-FROM-ADMIN" } });

    const result = await login({ email: "blocked@school.com", password: PASSWORD }, T0);

    expect(JSON.stringify(result)).not.toContain("SECRET-NOTE-FROM-ADMIN");
  });

  it("is not a failed login: it does not count towards the limit", async () => {
    await createTestUser({ email: "new@school.com", passwordHash, status: "PENDING" });
    for (let i = 0; i < EMAIL_LIMIT + 2; i++) {
      await login({ email: "new@school.com", password: PASSWORD }, at(i * 1000));
    }
    expect(await failureCount()).toBe(0);
  });

  it("with a WRONG password the account state is not revealed", async () => {
    await createTestUser({ email: "new@school.com", passwordHash, status: "PENDING" });
    expect(await login({ email: "new@school.com", password: WRONG }, T0)).toEqual(INVALID_CREDENTIALS);
  });

  it("keeps a suspended user out, and the session they had before stops working", async () => {
    const user = await createTestUser({ email: "ali@school.com", passwordHash });
    const ok = await login({ email: "ali@school.com", password: PASSWORD }, T0);
    expect(ok.ok).toBe(true);

    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    const again = await login({ email: "ali@school.com", password: PASSWORD }, at(MIN));
    expect(again).toMatchObject({ ok: false, reason: "account_not_active" });
    expect(ok.ok && (await getSessionUser(ok.token, at(MIN)))).toBeNull();
  });
});

describe("the rate limit is checked first and blocks even the correct password", () => {
  it("blocks the 6th attempt after 5 failures, even with the right password", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      const wrong = await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
      expect(wrong).toEqual(INVALID_CREDENTIALS);
    }

    const blocked = await login({ email: "ali@school.com", password: PASSWORD }, at(5 * MIN));

    expect(blocked).toEqual({
      ok: false,
      reason: "rate_limited",
      retryAfterSeconds: 10 * 60,
      message: "Too many failed attempts. Try again in 10 minutes.",
    });
    expect(await sessionCount()).toBe(0);
  });

  it("does not count blocked attempts, so the block cannot be extended", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
    }
    for (let i = 0; i < 5; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(6 * MIN));
    }
    expect(await failureCount()).toBe(EMAIL_LIMIT);

    const later = await login({ email: "ali@school.com", password: PASSWORD }, at(15 * MIN));
    expect(later.ok).toBe(true);
  });

  it("lets the person in again once the window has passed", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
    }
    expect((await login({ email: "ali@school.com", password: PASSWORD }, at(15 * MIN - 1))).ok).toBe(false);
    expect((await login({ email: "ali@school.com", password: PASSWORD }, at(15 * MIN))).ok).toBe(true);
  });

  it("blocks before validating: a blocked email gets the block message, not a validation error", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
    }
    const result = await login({ email: "ali@school.com", password: "" }, at(5 * MIN));
    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("blocks by email spelling variants too", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: i % 2 ? "ALI@school.com" : " ali@school.com ", password: WRONG }, at(i * MIN));
    }
    const result = await login({ email: "Ali@School.Com", password: PASSWORD }, at(5 * MIN));
    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("does not block a different email", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    await createTestUser({ email: "omar@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
    }
    const result = await login({ email: "omar@school.com", password: PASSWORD }, at(5 * MIN));
    expect(result.ok).toBe(true);
  });

  it("blocks a whole IP after 30 failures, even for a correct password, but not other IPs", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    await prisma.failedLogin.createMany({
      data: Array.from({ length: IP_LIMIT }, (_, i) => ({
        email: `guess${i}@school.com`,
        ipAddress: "203.0.113.7",
        createdAt: at(i * 1000),
      })),
    });

    const blocked = await login({ email: "ali@school.com", password: PASSWORD, ip: "203.0.113.7" }, at(MIN));
    expect(blocked).toMatchObject({ ok: false, reason: "rate_limited" });

    const otherIp = await login({ email: "ali@school.com", password: PASSWORD, ip: "198.51.100.9" }, at(MIN));
    expect(otherIp.ok).toBe(true);
  });

  it("applies to unknown emails too, so it does not reveal which emails exist", async () => {
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "nobody@school.com", password: PASSWORD }, at(i * MIN));
    }
    const result = await login({ email: "nobody@school.com", password: PASSWORD }, at(5 * MIN));
    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("input validation", () => {
  it("returns clear messages for bad input and does not count it as a failed login", async () => {
    const badEmail = await login({ email: "not-an-email", password: PASSWORD }, T0);
    expect(badEmail).toEqual({
      ok: false,
      reason: "invalid_input",
      fieldErrors: { email: ["Enter a valid email address."] },
    });

    const empty = await login({ email: "", password: "" }, T0);
    expect(empty).toMatchObject({
      ok: false,
      reason: "invalid_input",
      fieldErrors: { email: ["Enter your email address."], password: ["Enter your password."] },
    });

    const tooLong = await login({ email: "ali@school.com", password: "a".repeat(73) }, T0);
    expect(tooLong).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(JSON.stringify(tooLong)).toContain("72 bytes");

    expect(await failureCount()).toBe(0);
    expect(await sessionCount()).toBe(0);
  });

  it("does not crash on missing or non-text values", async () => {
    for (const input of [
      { email: undefined, password: undefined },
      { email: null, password: null },
      { email: 42, password: ["x"] },
      { email: {}, password: {} },
    ]) {
      const result = await login(input, T0);
      expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    }
  });
});

describe("an unknown email takes about as long as a wrong password (dummy hash)", () => {
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

  it("is within the same range, for unknown email, wrong password and deactivated user", async () => {
    const SAMPLES = 5;
    for (let i = 0; i < SAMPLES; i++) {
      await createTestUser({ email: `real${i}@school.com`, passwordHash });
      await createTestUser({ email: `gone${i}@school.com`, passwordHash, status: "REMOVED" });
    }
    // Warm up, so the one-off start-up cost is not counted.
    await login({ email: "warmup@school.com", password: PASSWORD }, T0);

    const unknown: number[] = [];
    const wrong: number[] = [];
    const inactive: number[] = [];
    const time = async (email: string, password: string) => {
      const start = performance.now();
      await login({ email, password }, T0);
      return performance.now() - start;
    };
    // Interleave, so any slow patch on the machine hits all three equally.
    for (let i = 0; i < SAMPLES; i++) {
      unknown.push(await time(`nobody${i}@school.com`, PASSWORD));
      wrong.push(await time(`real${i}@school.com`, WRONG));
      inactive.push(await time(`gone${i}@school.com`, PASSWORD));
    }

    const mUnknown = median(unknown);
    const mWrong = median(wrong);
    const mInactive = median(inactive);

    // A bcrypt check at cost 12 takes hundreds of milliseconds; skipping it
    // would take a few. These are wide limits that only catch that big gap.
    expect(mWrong).toBeGreaterThan(50);
    expect(mUnknown / mWrong).toBeGreaterThan(0.6);
    expect(mUnknown / mWrong).toBeLessThan(1.7);
    expect(mInactive / mWrong).toBeGreaterThan(0.6);
    expect(mInactive / mWrong).toBeLessThan(1.7);
  });
});
