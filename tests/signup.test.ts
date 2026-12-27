import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { login } from "@/lib/auth/login";
import {
  SIGNUP_EMAIL_LIMIT,
  SIGNUP_IP_LIMIT,
  SIGNUP_TOTAL_LIMIT,
  SIGNUP_WINDOW_MS,
  requestSignup,
} from "@/lib/auth/signup";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Count how often a password is hashed, but still do the real work.
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return { ...actual, hashPassword: vi.fn(actual.hashPassword) };
});

const T0 = new Date("2026-01-01T08:00:00.000Z");
const MIN = 60 * 1000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const PASSWORD = "correct horse battery";

const form = (overrides: Record<string, unknown> = {}) => ({
  name: "Amina Yusuf",
  email: "amina@example.com",
  phone: "",
  role: "PARENT",
  password: PASSWORD,
  confirmPassword: PASSWORD,
  ip: "203.0.113.7",
  ...overrides,
});

const userCount = () => prisma.user.count();
const attemptCount = () => prisma.signupAttempt.count();

beforeEach(async () => {
  await resetDatabase();
  vi.mocked(hashPassword).mockClear();
});
afterAll(disconnect);

describe("a valid sign-up", () => {
  it("creates a PENDING account with the chosen role and a hashed password", async () => {
    const result = await requestSignup(form({ role: "TEACHER", email: "  Amina@Example.COM ", phone: " +254 700 000000 " }), T0);

    expect(result).toEqual({ ok: true });
    const user = await prisma.user.findFirstOrThrow();
    expect(user).toMatchObject({
      fullName: "Amina Yusuf",
      email: "amina@example.com", // trimmed and lower-cased, like at login
      phone: "+254 700 000000",
      role: "TEACHER",
      status: "PENDING",
    });
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(await verifyPassword(PASSWORD, user.passwordHash)).toBe(true);
  });

  it("gives no access: no session is created and the person can not sign in yet", async () => {
    await requestSignup(form(), T0);

    expect(await prisma.session.count()).toBe(0);
    const attempt = await login({ email: "amina@example.com", password: PASSWORD }, T0);
    expect(attempt).toMatchObject({ ok: false, reason: "account_not_active" });
    expect(await prisma.session.count()).toBe(0);
  });

  it("writes an audit entry with no personal data", async () => {
    await requestSignup(form({ name: "Unique Person Name", email: "unique.person@example.com" }), T0);

    const user = await prisma.user.findFirstOrThrow();
    const entries = await prisma.auditLog.findMany();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorId: null, action: "SIGNUP_REQUESTED", entityType: "user", entityId: String(user.id), ipAddress: "203.0.113.7" });
    const text = JSON.stringify(entries);
    for (const secret of ["Unique Person Name", "unique.person@example.com", PASSWORD]) expect(text).not.toContain(secret);
  });

  it("accepts Arabic names", async () => {
    expect(await requestSignup(form({ name: "أمينة يوسف" }), T0)).toEqual({ ok: true });
    expect((await prisma.user.findFirstOrThrow()).fullName).toBe("أمينة يوسف");
  });
});

describe("only Parent or Teacher can be requested", () => {
  it.each(["ADMIN", "admin", "Admin ", "SUPERUSER", "", "PARENT,ADMIN", "TEACHER\u0000ADMIN"])("refuses the role %j and creates nothing", async (role) => {
    const result = await requestSignup(form({ role }), T0);

    expect(result).toMatchObject({ ok: false, reason: "invalid_input" });
    expect(result.ok === false && result.reason === "invalid_input" && result.fieldErrors.role).toBeTruthy();
    expect(await userCount()).toBe(0);
  });

  it("ignores any extra field that tries to set the status or the role", async () => {
    await requestSignup({ ...form({ role: "PARENT" }), status: "ACTIVE", isAdmin: true } as never, T0);

    expect(await prisma.user.findFirstOrThrow()).toMatchObject({ role: "PARENT", status: "PENDING" });
  });
});

describe("invalid input is reported and nothing is saved or counted", () => {
  it.each([
    ["a name that is empty", { name: "  " }, "name"],
    ["a name with a control character", { name: "Ali\u0000" }, "name"],
    ["an email that is not an email", { email: "not-an-email" }, "email"],
    ["a phone number with letters", { phone: "call me" }, "phone"],
    ["a password under 12 characters", { password: "short", confirmPassword: "short" }, "password"],
    ["a password over 72 bytes", { password: "x".repeat(73), confirmPassword: "x".repeat(73) }, "password"],
    ["two passwords that differ", { confirmPassword: "something else entirely" }, "confirmPassword"],
  ])("refuses %s", async (_name, overrides, field) => {
    const result = await requestSignup(form(overrides), T0);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason === "invalid_input" && result.fieldErrors[field]).toBeTruthy();
    expect(await userCount()).toBe(0);
    expect(await attemptCount()).toBe(0);
    expect(hashPassword).not.toHaveBeenCalled();
  });
});

describe("it never reveals whether an email is already registered", () => {
  it("gives the same answer for a new email and a registered one, and changes nothing about the registered account", async () => {
    const admin = await createTestUser({ role: "ADMIN", email: "boss@example.com", passwordHash: await hashPassword("the real admin password") });
    vi.mocked(hashPassword).mockClear();
    const before = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });

    const fresh = await requestSignup(form({ email: "new.person@example.com" }), T0);
    const taken = await requestSignup(form({ email: "boss@example.com", role: "PARENT", password: "attacker chosen password", confirmPassword: "attacker chosen password" }), T0);

    expect(taken).toEqual(fresh);
    expect(taken).toEqual({ ok: true });
    // The registered account is exactly as it was: same password, role and status.
    expect(await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).toEqual(before);
    expect(await userCount()).toBe(2); // the admin and the one new person
  });

  it("does the same password work in both cases (so the answer takes the same time)", async () => {
    await createTestUser({ email: "boss@example.com" });
    vi.mocked(hashPassword).mockClear();

    await requestSignup(form({ email: "new.person@example.com" }), T0);
    await requestSignup(form({ email: "boss@example.com" }), T0);

    expect(hashPassword).toHaveBeenCalledTimes(2);
  });

  it("treats different spellings of the same email as the same account", async () => {
    await requestSignup(form({ email: "amina@example.com" }), T0);
    await requestSignup(form({ email: "  AMINA@Example.com " }), T0);
    expect(await userCount()).toBe(1);
  });

  it("a registered email in any state (even removed) gets the same answer and no new account", async () => {
    await createTestUser({ email: "gone@example.com", status: "REMOVED" });
    expect(await requestSignup(form({ email: "gone@example.com" }), T0)).toEqual({ ok: true });
    expect(await userCount()).toBe(1);
  });

  it("two sign-ups with the same email at the same moment make one account and both get the normal answer", async () => {
    const results = await Promise.all([requestSignup(form(), T0), requestSignup(form(), T0)]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(await userCount()).toBe(1);
  });

  it("records an ignored duplicate only in the audit trail", async () => {
    await createTestUser({ email: "boss@example.com" });
    await requestSignup(form({ email: "boss@example.com" }), T0);
    expect((await prisma.auditLog.findMany()).map((e) => e.action)).toEqual(["SIGNUP_IGNORED"]);
  });

  it("the rate-limit answer is the same for a registered and an unregistered email", async () => {
    await createTestUser({ email: "boss@example.com" });
    for (const email of ["boss@example.com", "nobody@example.com"]) {
      for (let i = 0; i < SIGNUP_EMAIL_LIMIT; i++) await requestSignup(form({ email, ip: `198.51.100.${i}` }), at(i));
    }
    const taken = await requestSignup(form({ email: "boss@example.com", ip: "192.0.2.1" }), at(10));
    const fresh = await requestSignup(form({ email: "nobody@example.com", ip: "192.0.2.2" }), at(10));
    expect(taken).toEqual(fresh);
    expect(taken).toMatchObject({ ok: false, reason: "rate_limited" });
  });
});

describe("the trap field for bots", () => {
  it("looks like a success but creates nothing", async () => {
    const result = await requestSignup(form({ trap: "http://spam.example" }), T0);

    expect(result).toEqual({ ok: true });
    expect(await userCount()).toBe(0);
  });

  it("still counts against the IP, so a bot can not retry forever", async () => {
    for (let i = 0; i < SIGNUP_IP_LIMIT; i++) await requestSignup(form({ trap: "x", email: `bot${i}@example.com` }), at(i));
    const blocked = await requestSignup(form({ email: "real@example.com" }), at(100));
    expect(blocked).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("an empty or blank trap is a normal sign-up", async () => {
    expect(await requestSignup(form({ trap: "   " }), T0)).toEqual({ ok: true });
    expect(await userCount()).toBe(1);
  });
});

describe("repeated sign-ups are limited", () => {
  it(`allows ${SIGNUP_EMAIL_LIMIT} attempts for one email in an hour, then blocks the next one`, async () => {
    for (let i = 0; i < SIGNUP_EMAIL_LIMIT; i++) {
      expect(await requestSignup(form({ ip: `198.51.100.${i}` }), at(i * MIN))).toEqual({ ok: true });
    }
    const blocked = await requestSignup(form({ ip: "192.0.2.50" }), at(10 * MIN));

    expect(blocked).toMatchObject({ ok: false, reason: "rate_limited" });
    if (blocked.ok === false && blocked.reason === "rate_limited") {
      expect(blocked.message).toMatch(/Too many sign-up attempts\. Try again in \d+ minutes?\./);
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(SIGNUP_WINDOW_MS / 1000);
    }
  });

  it("a blocked attempt is not counted, so it can not extend its own block", async () => {
    for (let i = 0; i < SIGNUP_EMAIL_LIMIT; i++) await requestSignup(form({ ip: `198.51.100.${i}` }), at(0));
    const before = await attemptCount();
    for (let i = 0; i < 5; i++) await requestSignup(form(), at(5 * MIN));
    expect(await attemptCount()).toBe(before);
    // ...so once the first attempts are an hour old, it works again
    expect(await requestSignup(form(), at(SIGNUP_WINDOW_MS + MIN))).toEqual({ ok: true });
  });

  it("does not block a different email", async () => {
    for (let i = 0; i < SIGNUP_EMAIL_LIMIT; i++) await requestSignup(form({ ip: `198.51.100.${i}` }), at(0));
    expect(await requestSignup(form({ email: "someone.else@example.com", ip: "192.0.2.9" }), at(MIN))).toEqual({ ok: true });
  });

  it(`limits ${SIGNUP_IP_LIMIT} sign-ups from one IP address, whatever emails they use`, async () => {
    for (let i = 0; i < SIGNUP_IP_LIMIT; i++) {
      expect(await requestSignup(form({ email: `person${i}@example.com` }), at(i))).toEqual({ ok: true });
    }
    expect(await requestSignup(form({ email: "one.more@example.com" }), at(100))).toMatchObject({ ok: false, reason: "rate_limited" });
    // another address is fine
    expect(await requestSignup(form({ email: "one.more@example.com", ip: "192.0.2.77" }), at(100))).toEqual({ ok: true });
  });

  it("with no IP known (not behind a trusted proxy) the email limit and the total limit still apply", async () => {
    for (let i = 0; i < SIGNUP_IP_LIMIT + 3; i++) {
      expect(await requestSignup(form({ email: `person${i}@example.com`, ip: null }), at(i))).toEqual({ ok: true });
    }
    for (let i = 0; i < SIGNUP_EMAIL_LIMIT; i++) await requestSignup(form({ email: "same@example.com", ip: null }), at(200 + i));
    expect(await requestSignup(form({ email: "same@example.com", ip: null }), at(300))).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it(`stops all sign-ups together at ${SIGNUP_TOTAL_LIMIT} an hour, so a flood can not fill the approval queue`, async () => {
    await prisma.signupAttempt.createMany({
      data: Array.from({ length: SIGNUP_TOTAL_LIMIT }, (_, i) => ({ email: `flood${i}@example.com`, ipAddress: `10.0.${i}.1`, createdAt: at(i) })),
    });
    expect(await requestSignup(form({ email: "honest@example.com", ip: "192.0.2.123" }), at(MIN))).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await userCount()).toBe(0);
  });

  it("forgets attempts older than the window, and deletes them", async () => {
    await prisma.signupAttempt.create({ data: { email: "old@example.com", ipAddress: "192.0.2.1", createdAt: at(0) } });
    await requestSignup(form({ email: "new@example.com", ip: "192.0.2.2" }), at(SIGNUP_WINDOW_MS + MIN));
    expect(await prisma.signupAttempt.count({ where: { email: "old@example.com" } })).toBe(0);
  });
});
