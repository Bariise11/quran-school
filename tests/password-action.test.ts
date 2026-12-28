import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { changePasswordAction } from "@/app/account/password/actions";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSession, getSessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import type { Role } from "@/generated/prisma/enums";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Only the Next.js pieces are replaced. The database and all our code are real.
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
vi.mock("next/cache", () => ({ io: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

const OLD = "old password 123";
const NEW = "brand new password 456";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const good = { currentPassword: OLD, newPassword: NEW, confirmPassword: NEW };

function sendCookie(token: string | undefined) {
  vi.mocked(cookies).mockResolvedValue({ get: (name: string) => (token && name === "session" ? { name, value: token } : undefined) } as never);
}
async function signInAs(role: Role, email = `${role.toLowerCase()}@example.com`) {
  const user = await createTestUser({ role, email, passwordHash: await hashPassword(OLD) });
  const session = await createSession(user.id, new Date());
  sendCookie(session.token);
  return { user, token: session.token };
}
const hashOf = async (id: number) => (await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash;

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

describe("the change-password action", () => {
  it("sends someone who is not signed in to the login page", async () => {
    await expect(changePasswordAction({}, form(good))).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it.each(["ADMIN", "TEACHER", "PARENT"] as const)("works for a %s: new password saved, this browser stays signed in, others are signed out", async (role) => {
    const { user, token } = await signInAs(role);
    const other = await createSession(user.id, new Date());

    const state = await changePasswordAction({}, form(good));

    expect(state).toEqual({ done: true, otherSessionsEnded: 1 });
    expect(await verifyPassword(NEW, await hashOf(user.id))).toBe(true);
    expect(await getSessionUser(token, new Date())).not.toBeNull();
    expect(await getSessionUser(other.token, new Date())).toBeNull();
  });

  it("only ever changes the password of the person who is signed in, whatever the form says", async () => {
    const victim = await createTestUser({ role: "PARENT", email: "victim@example.com", passwordHash: await hashPassword(OLD) });
    const before = await hashOf(victim.id);
    const { user } = await signInAs("TEACHER");

    await changePasswordAction({}, form({ ...good, userId: String(victim.id), id: String(victim.id), email: "victim@example.com" }));

    expect(await hashOf(victim.id)).toBe(before);
    expect(await verifyPassword(NEW, await hashOf(user.id))).toBe(true);
  });

  it("shows a wrong current password as a message, without saying anything about the new one", async () => {
    const { user } = await signInAs("PARENT");
    const before = await hashOf(user.id);

    const state = await changePasswordAction({}, form({ ...good, currentPassword: "not my password" }));

    expect(state).toEqual({ message: "The current password is not correct." });
    expect(await hashOf(user.id)).toBe(before);
  });

  it("shows field errors for a bad new password, and the state never holds a password", async () => {
    await signInAs("PARENT");
    const state = await changePasswordAction({}, form({ currentPassword: OLD, newPassword: "short", confirmPassword: "short" }));

    expect(state.fieldErrors?.newPassword).toBeTruthy();
    expect(JSON.stringify(state)).not.toContain("short");
    expect(JSON.stringify(state)).not.toContain(OLD);
  });

  it("treats a suspended person as signed out", async () => {
    const { user } = await signInAs("PARENT");
    await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    await expect(changePasswordAction({}, form(good))).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});
