import { cookies, headers } from "next/headers";
import { io } from "next/cache";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserAction, statusAction, updateUserAction } from "@/app/admin/users/actions";
import { createSession } from "@/lib/auth/session";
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

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const PASSWORD = "correct horse battery";
const newUserFields = { name: "Bilal Hassan", email: "bilal@example.com", phone: "", role: "TEACHER", password: PASSWORD, confirmPassword: PASSWORD };

function sendCookie(token: string | undefined) {
  vi.mocked(cookies).mockResolvedValue({ get: (name: string) => (token && name === "session" ? { name, value: token } : undefined) } as never);
}
async function signInAs(role: Role) {
  const user = await createTestUser({ role, email: `${role.toLowerCase()}@example.com` });
  sendCookie((await createSession(user.id, new Date())).token);
  return user;
}

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  delete process.env.TRUST_PROXY_HEADERS;
  sendCookie(undefined);
});
afterAll(disconnect);

describe("every action checks for an administrator itself, before doing anything", () => {
  async function everyAction() {
    const target = await createTestUser({ role: "PARENT", status: "PENDING", email: "target@example.com" });
    return [
      () => createUserAction({}, form(newUserFields)),
      () => updateUserAction({}, form({ userId: String(target.id), name: "Changed Name", email: "changed@example.com", phone: "" })),
      () => statusAction({}, form({ userId: String(target.id), action: "approve" })),
      () => statusAction({}, form({ userId: String(target.id), action: "reject", reason: "not a parent" })),
    ];
  }
  const nothingChanged = async () => {
    expect(await prisma.user.count()).toBe(1); // only the target
    expect(await prisma.user.findFirstOrThrow()).toMatchObject({ status: "PENDING", fullName: expect.not.stringContaining("Changed") });
    expect(await prisma.auditLog.count()).toBe(0);
  };

  it("sends someone who is not signed in to the login page", async () => {
    for (const run of await everyAction()) await expect(run()).rejects.toThrow("NEXT_REDIRECT:/login");
    await nothingChanged();
  });

  it.each(["TEACHER", "PARENT"] as const)("shows a %s 'not found', as if the page did not exist", async (role) => {
    const actor = await signInAs(role);
    const actions = await everyAction();
    for (const run of actions) await expect(run()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await prisma.user.count()).toBe(2); // the actor and the target
    expect(await prisma.user.findUniqueOrThrow({ where: { email: "target@example.com" } })).toMatchObject({ status: "PENDING", fullName: expect.not.stringContaining("Changed") });
    expect(await prisma.auditLog.count()).toBe(0);
    expect(actor.role).toBe(role);
  });

  it("treats a suspended administrator as signed out", async () => {
    const admin = await signInAs("ADMIN");
    await prisma.user.update({ where: { id: admin.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
    await expect(statusAction({}, form({ userId: "1", action: "approve" }))).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});

describe("what an administrator can do through the actions", () => {
  it("approves a sign-up and goes to the user's page", async () => {
    const admin = await signInAs("ADMIN");
    const target = await createTestUser({ role: "TEACHER", status: "PENDING", email: "pending@example.com" });

    await expect(statusAction({}, form({ userId: String(target.id), action: "approve" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/users/${target.id}?done=approved`);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ status: "ACTIVE", statusChangedById: admin.id });
    expect((await prisma.auditLog.findMany()).map((e) => [e.action, e.actorId])).toEqual([["USER_APPROVED", admin.id]]);
  });

  it("approving from the queue goes back to the queue", async () => {
    await signInAs("ADMIN");
    const target = await createTestUser({ role: "TEACHER", status: "PENDING", email: "pending@example.com" });
    await expect(statusAction({}, form({ userId: String(target.id), action: "approve", returnTo: "queue" }))).rejects.toThrow("NEXT_REDIRECT:/admin/users?status=pending&done=approved");
  });

  it("only the allowed return places work (no open redirect)", async () => {
    await signInAs("ADMIN");
    const target = await createTestUser({ role: "TEACHER", status: "PENDING", email: "pending@example.com" });
    await expect(statusAction({}, form({ userId: String(target.id), action: "approve", returnTo: "https://evil.example" }))).rejects.toThrow(`NEXT_REDIRECT:/admin/users/${target.id}?done=approved`);
  });

  it("suspending needs a reason; with one it suspends and ends the person's sessions", async () => {
    await signInAs("ADMIN");
    const target = await createTestUser({ role: "TEACHER", email: "teacher@example.com" });
    await createSession(target.id, new Date());

    const withoutReason = await statusAction({}, form({ userId: String(target.id), action: "suspend", reason: " " }));
    expect(withoutReason.fieldErrors?.reason).toBeTruthy();
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(1);

    await expect(statusAction({}, form({ userId: String(target.id), action: "suspend", reason: "on leave" }))).rejects.toThrow("done=suspended");
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("SUSPENDED");
  });

  it("an admin can not suspend or remove themselves through the action either", async () => {
    const admin = await signInAs("ADMIN");
    for (const action of ["suspend", "remove"]) {
      const result = await statusAction({}, form({ userId: String(admin.id), action, reason: "trying it" }));
      expect(result.message).toMatch(/own account/);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).status).toBe("ACTIVE");
  });

  it("creates a user, then goes to that person's page", async () => {
    await signInAs("ADMIN");
    await expect(createUserAction({}, form(newUserFields))).rejects.toThrow(/NEXT_REDIRECT:\/admin\/users\/\d+\?done=created/);
    expect(await prisma.user.findUniqueOrThrow({ where: { email: "bilal@example.com" } })).toMatchObject({ role: "TEACHER", status: "ACTIVE" });
  });

  it("a failed create keeps what was typed, but never the passwords", async () => {
    await signInAs("ADMIN");
    const state = await createUserAction({}, form({ ...newUserFields, password: "short", confirmPassword: "short" }));

    expect(state.fieldErrors?.password).toBeTruthy();
    expect(state.values).toEqual({ name: "Bilal Hassan", email: "bilal@example.com", phone: "", role: "TEACHER" });
    expect(JSON.stringify(state)).not.toContain("short");
  });

  it("an email that is taken is reported to the admin as a message", async () => {
    await signInAs("ADMIN");
    const state = await createUserAction({}, form({ ...newUserFields, email: "admin@example.com" }));
    expect(state.message).toMatch(/already uses this email/);
  });

  it("edits details and goes back to the page", async () => {
    await signInAs("ADMIN");
    const target = await createTestUser({ email: "old@example.com" });
    await expect(updateUserAction({}, form({ userId: String(target.id), name: "Fresh Name", email: "old@example.com", phone: "" }))).rejects.toThrow("done=updated");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).fullName).toBe("Fresh Name");
  });

  it.each(["", "abc", "0", "-1", "1.5", "1e3", " 1", "12345678901", "[object Object]"])("refuses the user id %j without touching anything", async (userId) => {
    await signInAs("ADMIN");
    const state = await statusAction({}, form({ userId, action: "approve" }));
    expect(state.message).toBe("This request is not valid.");
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it.each(["", "delete", "promote", "__proto__", "constructor", "toString", "APPROVE"])("refuses the action %j", async (action) => {
    const admin = await signInAs("ADMIN");
    const target = await createTestUser({ status: "PENDING", email: "p@example.com" });
    const state = await statusAction({}, form({ userId: String(target.id), action }));
    expect(state.message).toBe("This request is not valid.");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("PENDING");
    expect(admin.id).toBeGreaterThan(0);
  });

  it("an account that does not exist is a message, not a crash", async () => {
    await signInAs("ADMIN");
    expect((await statusAction({}, form({ userId: "99999", action: "approve" }))).message).toMatch(/does not exist/);
  });
});

describe("the IP address in the audit trail", () => {
  async function approveOne() {
    await signInAs("ADMIN");
    const target = await createTestUser({ status: "PENDING", email: "p@example.com" });
    vi.mocked(headers).mockResolvedValue(new Headers({ "x-real-ip": "203.0.113.50" }) as never);
    await expect(statusAction({}, form({ userId: String(target.id), action: "approve" }))).rejects.toThrow("NEXT_REDIRECT");
    return (await prisma.auditLog.findFirstOrThrow()).ipAddress;
  }

  it("is NOT taken from a header unless the hosting is trusted to set it", async () => {
    expect(await approveOne()).toBeNull();
  });

  it("is recorded when TRUST_PROXY_HEADERS is on", async () => {
    process.env.TRUST_PROXY_HEADERS = "true";
    expect(await approveOne()).toBe("203.0.113.50");
  });
});
