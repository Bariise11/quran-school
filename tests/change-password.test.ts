import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { changeOwnPassword } from "@/lib/auth/change-password";
import { login } from "@/lib/auth/login";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { EMAIL_LIMIT } from "@/lib/auth/rate-limit";
import { createSession, getSessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const OLD = "old password 123";
const NEW = "brand new password 456";

beforeEach(resetDatabase);
afterAll(disconnect);

async function personWithTwoDevices(overrides: Parameters<typeof createTestUser>[0] = {}) {
  const user = await createTestUser({ role: "PARENT", email: "parent@example.com", passwordHash: await hashPassword(OLD), ...overrides });
  const thisDevice = await createSession(user.id, T0);
  const otherDevice = await createSession(user.id, T0);
  return { user, thisDevice, otherDevice };
}

const change = (userId: number, token: string | undefined, over: Record<string, unknown> = {}, ip: string | null = null) =>
  changeOwnPassword(userId, token, { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW, ...over }, ip, T0);

const hashOf = async (id: number) => (await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash;

describe("a correct change", () => {
  it("saves the new password, keeps this device signed in and signs out the other devices", async () => {
    const { user, thisDevice, otherDevice } = await personWithTwoDevices();

    const result = await change(user.id, thisDevice.token);

    expect(result).toEqual({ ok: true, otherSessionsEnded: 1 });
    expect(await verifyPassword(NEW, await hashOf(user.id))).toBe(true);
    expect(await verifyPassword(OLD, await hashOf(user.id))).toBe(false);
    expect(await getSessionUser(thisDevice.token, T0)).not.toBeNull();
    expect(await getSessionUser(otherDevice.token, T0)).toBeNull();
  });

  it("works for every role", async () => {
    for (const role of ["ADMIN", "TEACHER", "PARENT"] as const) {
      const { user, thisDevice } = await personWithTwoDevices({ role, email: `${role.toLowerCase()}@example.com` });
      expect((await change(user.id, thisDevice.token)).ok).toBe(true);
    }
  });

  it("lets the person sign in with the new password and not the old one", async () => {
    const { user, thisDevice } = await personWithTwoDevices();
    await change(user.id, thisDevice.token);

    expect((await login({ email: "parent@example.com", password: NEW }, T0)).ok).toBe(true);
    expect((await login({ email: "parent@example.com", password: OLD }, T0)).ok).toBe(false);
  });

  it("does not touch the sessions or the password of anyone else", async () => {
    const { user, thisDevice } = await personWithTwoDevices();
    const other = await createTestUser({ role: "PARENT", email: "other@example.com", passwordHash: await hashPassword(OLD) });
    const otherSession = await createSession(other.id, T0);

    await change(user.id, thisDevice.token);

    expect(await getSessionUser(otherSession.token, T0)).not.toBeNull();
    expect(await verifyPassword(OLD, await hashOf(other.id))).toBe(true);
  });

  it("writes one audit entry that has no password in it", async () => {
    const { user, thisDevice } = await personWithTwoDevices();
    await change(user.id, thisDevice.token, {}, "203.0.113.5");

    const entries = await prisma.auditLog.findMany();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorId: user.id, action: "PASSWORD_CHANGED", entityType: "user", entityId: String(user.id), ipAddress: "203.0.113.5" });
    expect(entries[0].details).toEqual({ otherSessionsEnded: 1 });
    expect(JSON.stringify(entries[0])).not.toContain(NEW);
    expect(JSON.stringify(entries[0])).not.toContain(OLD);
  });

  it("signs out every session when it does not know which one is current", async () => {
    const { user, thisDevice, otherDevice } = await personWithTwoDevices();
    await change(user.id, undefined);
    expect(await getSessionUser(thisDevice.token, T0)).toBeNull();
    expect(await getSessionUser(otherDevice.token, T0)).toBeNull();
  });

  it("starts the person's failed-attempt count again from zero", async () => {
    const { user, thisDevice } = await personWithTwoDevices();
    await change(user.id, thisDevice.token, { currentPassword: "wrong wrong wrong" });
    expect(await prisma.failedLogin.count()).toBe(1);

    await change(user.id, thisDevice.token);
    expect(await prisma.failedLogin.count()).toBe(0);
  });
});

describe("a refused change changes nothing", () => {
  it("refuses a wrong current password and counts it like a failed login", async () => {
    const { user, thisDevice, otherDevice } = await personWithTwoDevices();
    const before = await hashOf(user.id);

    const result = await change(user.id, thisDevice.token, { currentPassword: "not my password" });

    expect(result).toMatchObject({ ok: false, reason: "wrong_password" });
    expect(await hashOf(user.id)).toBe(before);
    expect(await getSessionUser(otherDevice.token, T0)).not.toBeNull();
    expect(await prisma.failedLogin.count()).toBe(1);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("stops guessing: after too many wrong tries even the right password is refused", async () => {
    const { user, thisDevice } = await personWithTwoDevices();
    for (let i = 0; i < EMAIL_LIMIT; i++) await change(user.id, thisDevice.token, { currentPassword: `wrong guess ${i}` });

    const result = await change(user.id, thisDevice.token);

    expect(result).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await verifyPassword(OLD, await hashOf(user.id))).toBe(true);
  });

  it.each([
    ["the current password is empty", { currentPassword: "" }, "currentPassword"],
    ["the new password is too short", { newPassword: "short", confirmPassword: "short" }, "newPassword"],
    ["the new password is over 72 bytes", { newPassword: "ا".repeat(40), confirmPassword: "ا".repeat(40) }, "newPassword"],
    ["the two new passwords differ", { confirmPassword: "something else entirely" }, "confirmPassword"],
    ["the new password is the same as the current one", { newPassword: OLD, confirmPassword: OLD }, "newPassword"],
  ])("refuses when %s", async (_name, over, field) => {
    const { user, thisDevice, otherDevice } = await personWithTwoDevices();
    const before = await hashOf(user.id);

    const result = await change(user.id, thisDevice.token, over);

    expect(result.ok).toBe(false);
    if (!result.ok && result.reason === "invalid_input") expect(Object.keys(result.fieldErrors)).toContain(field);
    else throw new Error("expected invalid_input");
    expect(await hashOf(user.id)).toBe(before);
    expect(await getSessionUser(otherDevice.token, T0)).not.toBeNull();
    // Mistyped input is not a password guess, so it is not counted against the limit.
    expect(await prisma.failedLogin.count()).toBe(0);
  });

  it.each([["SUSPENDED"], ["REMOVED"], ["PENDING"]] as const)("refuses an account that is %s", async (status) => {
    const { user } = await personWithTwoDevices({ status });
    const before = await hashOf(user.id);

    expect(await change(user.id, undefined)).toMatchObject({ ok: false, reason: "try_again" });
    expect(await hashOf(user.id)).toBe(before);
  });

  it("refuses an account that does not exist", async () => {
    expect(await change(999999, undefined)).toMatchObject({ ok: false, reason: "try_again" });
  });

  it("lets only one of two changes made at the same moment succeed", async () => {
    const { user, thisDevice } = await personWithTwoDevices();

    const results = await Promise.all([change(user.id, thisDevice.token, { newPassword: "first new password 1", confirmPassword: "first new password 1" }), change(user.id, thisDevice.token, { newPassword: "second new password 2", confirmPassword: "second new password 2" })]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: "PASSWORD_CHANGED" } })).toBe(1);
  });
});
