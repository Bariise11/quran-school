import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  SESSION_DURATION_MS,
  createSession,
  deleteExpiredSessions,
  deleteSession,
  generateSessionToken,
  getSessionUser,
  hashSessionToken,
  revokeUserSessions,
} from "@/lib/auth/session";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const EIGHT_HOURS = 8 * 60 * 60 * 1000;
const sessionCount = () => prisma.session.count();

beforeEach(resetDatabase);
afterAll(disconnect);

describe("createSession", () => {
  it("lasts exactly 8 hours", async () => {
    expect(SESSION_DURATION_MS).toBe(EIGHT_HOURS);
    const user = await createTestUser();
    const { expiresAt } = await createSession(user.id, T0);
    expect(expiresAt.getTime()).toBe(T0.getTime() + EIGHT_HOURS);
  });

  it("returns a 43-character URL-safe token", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("stores only a hash of the token, never the token itself", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);

    expect(await prisma.session.count({ where: { tokenHash: token } })).toBe(0);
    const row = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.tokenHash).toBe(hashSessionToken(token));
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.tokenHash).not.toContain(token);
  });

  it("gives every session a different token", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateSessionToken()));
    expect(tokens.size).toBe(200);
  });
});

describe("getSessionUser", () => {
  it("returns the logged-in user, without the password hash", async () => {
    const user = await createTestUser({ role: "PARENT", fullName: "Amina Parent", email: "amina@example.invalid" });
    const { token } = await createSession(user.id, T0);

    const found = await getSessionUser(token, T0);
    expect(found).toEqual({
      id: user.id,
      fullName: "Amina Parent",
      email: "amina@example.invalid",
      role: "PARENT",
    });
    expect(found).not.toHaveProperty("passwordHash");
    expect(found).not.toHaveProperty("status");
  });

  it("returns null for a well-formed token that was never issued", async () => {
    expect(await getSessionUser(generateSessionToken(), T0)).toBeNull();
  });

  it("returns null for missing or malformed tokens", async () => {
    const user = await createTestUser();
    await createSession(user.id, T0);
    for (const bad of [undefined, "", "short", "a".repeat(44), "a".repeat(42) + "!", " ".repeat(43)]) {
      expect(await getSessionUser(bad, T0), JSON.stringify(bad)).toBeNull();
    }
  });

  it("does not accept the stored hash in place of the token", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    expect(await getSessionUser(hashSessionToken(token), T0)).toBeNull();
  });

  it("tells two logged-in users apart", async () => {
    const a = await createTestUser({ role: "ADMIN" });
    const b = await createTestUser({ role: "PARENT" });
    const sa = await createSession(a.id, T0);
    const sb = await createSession(b.id, T0);

    expect((await getSessionUser(sa.token, T0))?.id).toBe(a.id);
    expect((await getSessionUser(sb.token, T0))?.id).toBe(b.id);
  });

  it("shows a changed role on the very next request", async () => {
    const user = await createTestUser({ role: "TEACHER" });
    const { token } = await createSession(user.id, T0);
    expect((await getSessionUser(token, T0))?.role).toBe("TEACHER");

    await prisma.user.update({ where: { id: user.id }, data: { role: "PARENT" } });
    expect((await getSessionUser(token, T0))?.role).toBe("PARENT");
  });
});

describe("expired sessions are rejected", () => {
  it("accepts a session 1 ms before it expires", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    const almost = new Date(T0.getTime() + EIGHT_HOURS - 1);
    expect(await getSessionUser(token, almost)).not.toBeNull();
  });

  it("rejects it at the exact moment it expires", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    const exactly = new Date(T0.getTime() + EIGHT_HOURS);
    expect(await getSessionUser(token, exactly)).toBeNull();
  });

  it("rejects it long after it expired", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    const nextWeek = new Date(T0.getTime() + 7 * 24 * 60 * 60 * 1000);
    expect(await getSessionUser(token, nextWeek)).toBeNull();
  });

  it("deletes the expired session row when it is found", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    expect(await sessionCount()).toBe(1);
    await getSessionUser(token, new Date(T0.getTime() + EIGHT_HOURS + 1));
    expect(await sessionCount()).toBe(0);
  });

  it("does not extend a session just because it is used", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    const sevenHours = new Date(T0.getTime() + 7 * 60 * 60 * 1000);
    expect(await getSessionUser(token, sevenHours)).not.toBeNull();
    const eightHoursOne = new Date(T0.getTime() + EIGHT_HOURS + 1);
    expect(await getSessionUser(token, eightHoursOne)).toBeNull();
  });

  it("deleteExpiredSessions removes only the expired ones", async () => {
    const user = await createTestUser();
    const old = await createSession(user.id, new Date(T0.getTime() - 9 * 60 * 60 * 1000)); // expired
    const fresh = await createSession(user.id, T0);

    const removed = await deleteExpiredSessions(T0);
    expect(removed).toBe(1);
    expect(await getSessionUser(old.token, T0)).toBeNull();
    expect(await getSessionUser(fresh.token, T0)).not.toBeNull();
  });
});

describe("logout deletes the session", () => {
  it("removes the row and the token stops working", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    expect(await getSessionUser(token, T0)).not.toBeNull();

    await deleteSession(token);

    expect(await sessionCount()).toBe(0);
    expect(await getSessionUser(token, T0)).toBeNull();
  });

  it("ends only that session, not the person's other sessions", async () => {
    const user = await createTestUser();
    const laptop = await createSession(user.id, T0);
    const phone = await createSession(user.id, T0);

    await deleteSession(laptop.token);

    expect(await getSessionUser(laptop.token, T0)).toBeNull();
    expect(await getSessionUser(phone.token, T0)).not.toBeNull();
  });

  it("does not touch other users' sessions", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const sa = await createSession(a.id, T0);
    const sb = await createSession(b.id, T0);

    await deleteSession(sa.token);
    expect(await getSessionUser(sb.token, T0)).not.toBeNull();
  });

  it("is safe to call twice, or with an unknown, empty or malformed token", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    const other = await createSession(user.id, T0);

    await deleteSession(token);
    await deleteSession(token);
    await deleteSession(generateSessionToken());
    await deleteSession(undefined);
    await deleteSession("");
    await deleteSession("not-a-token");

    expect(await getSessionUser(other.token, T0)).not.toBeNull();
    expect(await sessionCount()).toBe(1);
  });
});

describe("deactivated users lose access", () => {
  it("rejects a session whose user was deactivated", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    expect(await getSessionUser(token, T0)).not.toBeNull();

    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });

    expect(await getSessionUser(token, T0)).toBeNull();
  });

  it("removes all of that user's sessions when it notices", async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    const laptop = await createSession(user.id, T0);
    await createSession(user.id, T0);
    const otherSession = await createSession(other.id, T0);
    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });

    await getSessionUser(laptop.token, T0);

    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await getSessionUser(otherSession.token, T0)).not.toBeNull();
  });

  it("does not bring old sessions back if the user is reactivated", async () => {
    const user = await createTestUser();
    const { token } = await createSession(user.id, T0);
    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    expect(await getSessionUser(token, T0)).toBeNull();

    await prisma.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
    expect(await getSessionUser(token, T0)).toBeNull();
  });

  it("revokeUserSessions ends every session of one user and no one else's", async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    const s1 = await createSession(user.id, T0);
    const s2 = await createSession(user.id, T0);
    const so = await createSession(other.id, T0);

    await revokeUserSessions(user.id);

    expect(await getSessionUser(s1.token, T0)).toBeNull();
    expect(await getSessionUser(s2.token, T0)).toBeNull();
    expect(await getSessionUser(so.token, T0)).not.toBeNull();
  });
});
