import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { INVALID_CREDENTIALS_MESSAGE, login } from "@/lib/auth/login";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { EMAIL_LIMIT, clearFailedLogins, deleteOldFailedLogins } from "@/lib/auth/rate-limit";
import { createSession, deleteExpiredSessions } from "@/lib/auth/session";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Wrap the real functions in spies. They still do their real work; the spies
// only let the tests see how they were called, and make one fail on purpose.
vi.mock("@/lib/auth/password", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/password")>();
  return { ...actual, verifyPassword: vi.fn(actual.verifyPassword) };
});
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...actual,
    createSession: vi.fn(actual.createSession),
    deleteExpiredSessions: vi.fn(actual.deleteExpiredSessions),
  };
});
vi.mock("@/lib/auth/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/rate-limit")>();
  return {
    ...actual,
    clearFailedLogins: vi.fn(actual.clearFailedLogins),
    deleteOldFailedLogins: vi.fn(actual.deleteOldFailedLogins),
  };
});

const T0 = new Date("2026-01-01T08:00:00.000Z");
const MIN = 60 * 1000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const PASSWORD = "correct horse battery";
const WRONG = "wrong horse battery!";
let passwordHash: string;

let consoleError: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
});
afterAll(disconnect);

describe("what login does, and does not do, behind the scenes", () => {
  it("a blocked request never checks the password, never creates a session, never cleans up", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    for (let i = 0; i < EMAIL_LIMIT; i++) {
      await login({ email: "ali@school.com", password: WRONG }, at(i * MIN));
    }
    vi.clearAllMocks();

    const result = await login({ email: "ali@school.com", password: PASSWORD }, at(5 * MIN));

    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(deleteExpiredSessions).not.toHaveBeenCalled();
    expect(deleteOldFailedLogins).not.toHaveBeenCalled();
  });

  it("an unknown email is still checked against a real bcrypt hash (the dummy hash)", async () => {
    const result = await login({ email: "nobody@school.com", password: PASSWORD }, T0);

    expect(result).toEqual({ ok: false, reason: "invalid_credentials", message: INVALID_CREDENTIALS_MESSAGE });
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    const [typedPassword, hashUsed] = vi.mocked(verifyPassword).mock.calls[0];
    expect(typedPassword).toBe(PASSWORD);
    expect(hashUsed).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/); // same cost (12) as real hashes
    expect(createSession).not.toHaveBeenCalled();
  });

  it("the same dummy hash is reused, not recomputed on every request", async () => {
    await login({ email: "nobody1@school.com", password: PASSWORD }, T0);
    await login({ email: "nobody2@school.com", password: PASSWORD }, T0);
    const hashes = vi.mocked(verifyPassword).mock.calls.map((call) => call[1]);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashes[1]);
  });

  it("an inactive user's password is still checked (same work), but no session is created", async () => {
    await createTestUser({ email: "gone@school.com", passwordHash, status: "REMOVED" });

    const result = await login({ email: "gone@school.com", password: PASSWORD }, T0);

    expect(result).toEqual({ ok: false, reason: "invalid_credentials", message: INVALID_CREDENTIALS_MESSAGE });
    expect(verifyPassword).toHaveBeenCalledTimes(1);
    expect(vi.mocked(verifyPassword).mock.calls[0][1]).toBe(passwordHash);
    expect(createSession).not.toHaveBeenCalled();
    expect(await prisma.session.count()).toBe(0);
  });

  it("invalid input stops before any password work or session", async () => {
    await login({ email: "not-an-email", password: PASSWORD }, T0);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe("cleanup of old sessions and failed logins", () => {
  async function seedOldData(userId: number) {
    // An expired session and a failed login older than the 15 minute window.
    await prisma.session.create({
      data: { userId, tokenHash: "old-expired-session-hash", createdAt: at(-10 * 60 * MIN), expiresAt: at(-2 * 60 * MIN) },
    });
    await prisma.failedLogin.create({ data: { email: "someone@school.com", createdAt: at(-60 * MIN) } });
    // And data that must survive: a valid session and a recent failure.
    await prisma.session.create({
      data: { userId, tokenHash: "valid-session-hash", createdAt: at(-MIN), expiresAt: at(60 * MIN) },
    });
    await prisma.failedLogin.create({ data: { email: "recent@school.com", createdAt: at(-MIN) } });
  }

  it("a successful login removes old sessions and old failures, and keeps recent ones", async () => {
    const user = await createTestUser({ email: "ali@school.com", passwordHash });
    await seedOldData(user.id);

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    const hashes = (await prisma.session.findMany()).map((s) => s.tokenHash);
    expect(hashes).not.toContain("old-expired-session-hash");
    expect(hashes).toContain("valid-session-hash");
    expect(hashes).toHaveLength(2); // the valid old one + the new one
    const emails = (await prisma.failedLogin.findMany()).map((f) => f.email);
    expect(emails).toEqual(["recent@school.com"]);
  });

  it("a failed login cleans up too, so failures cannot pile up unnoticed", async () => {
    const user = await createTestUser({ email: "ali@school.com", passwordHash });
    await seedOldData(user.id);

    const result = await login({ email: "ali@school.com", password: WRONG }, T0);

    expect(result).toMatchObject({ ok: false, reason: "invalid_credentials" });
    expect(await prisma.session.count({ where: { tokenHash: "old-expired-session-hash" } })).toBe(0);
    expect(await prisma.failedLogin.count({ where: { email: "someone@school.com" } })).toBe(0);
    expect(await prisma.failedLogin.count({ where: { email: "ali@school.com" } })).toBe(1); // this attempt
  });

  it("login still succeeds if the session cleanup fails, and the other cleanup still runs", async () => {
    const user = await createTestUser({ email: "ali@school.com", passwordHash });
    await seedOldData(user.id);
    vi.mocked(deleteExpiredSessions).mockRejectedValueOnce(new Error("session cleanup broke"));

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    expect(result.ok && result.token).toBeTruthy();
    // The failed-login cleanup was not skipped by the other one failing.
    expect(await prisma.failedLogin.count({ where: { email: "someone@school.com" } })).toBe(0);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("login still succeeds if the failed-login cleanup fails", async () => {
    const user = await createTestUser({ email: "ali@school.com", passwordHash });
    await seedOldData(user.id);
    vi.mocked(deleteOldFailedLogins).mockRejectedValueOnce(new Error("failed login cleanup broke"));

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    expect(await prisma.session.count({ where: { tokenHash: "old-expired-session-hash" } })).toBe(0);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("login still succeeds if resetting the failure counter fails", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    vi.mocked(clearFailedLogins).mockRejectedValueOnce(new Error("counter reset broke"));

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    expect(await getUserSessionCount("ali@school.com")).toBe(1);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("login still succeeds if both cleanups fail", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    vi.mocked(deleteExpiredSessions).mockRejectedValueOnce(new Error("one"));
    vi.mocked(deleteOldFailedLogins).mockRejectedValueOnce(new Error("two"));

    const result = await login({ email: "ali@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    expect(consoleError).toHaveBeenCalledTimes(2);
  });

  it("a wrong password still gives the normal failure answer if cleanup fails", async () => {
    await createTestUser({ email: "ali@school.com", passwordHash });
    vi.mocked(deleteExpiredSessions).mockRejectedValueOnce(new Error("session cleanup broke"));
    vi.mocked(deleteOldFailedLogins).mockRejectedValueOnce(new Error("failure cleanup broke"));

    const result = await login({ email: "ali@school.com", password: WRONG }, T0);

    expect(result).toEqual({ ok: false, reason: "invalid_credentials", message: INVALID_CREDENTIALS_MESSAGE });
  });

  it("logs a cleanup failure without the email, the password, or any token", async () => {
    await createTestUser({ email: "secret.person@school.com", passwordHash });
    vi.mocked(deleteExpiredSessions).mockRejectedValueOnce(new Error("disk full"));

    const result = await login({ email: "secret.person@school.com", password: PASSWORD }, T0);

    expect(result.ok).toBe(true);
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("Login cleanup failed");
    expect(logged).toContain("disk full");
    expect(logged).not.toContain("secret.person");
    expect(logged).not.toContain(PASSWORD);
    expect(logged).not.toContain(passwordHash);
    if (result.ok) expect(logged).not.toContain(result.token);
  });
});

async function getUserSessionCount(email: string) {
  return prisma.session.count({ where: { user: { email } } });
}
