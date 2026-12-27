import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect, notFound } from "next/navigation";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser, requireRole, requireUser } from "@/lib/dal";
import { createSession, getSessionUser, deleteSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

// Only the Next.js pieces are replaced. The database and the auth code are real.
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T,>(fn: T) => fn, // no memoizing between calls, so tests stay independent
}));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("next/cache", () => ({ io: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
// Wrap the real session check so the tests can see the time it was given.
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...actual, getSessionUser: vi.fn(actual.getSessionUser) };
});

const ROLES: Role[] = ["ADMIN", "TEACHER", "PARENT"];

function sendCookie(token: string | undefined) {
  vi.mocked(cookies).mockResolvedValue({
    get: (name: string) => (token && name === "session" ? { name, value: token } : undefined),
  } as never);
}

async function sessionFor(role: Role, options: { status?: UserStatus } = {}) {
  const user = await createTestUser({ role, ...options });
  const { token } = await createSession(user.id, new Date());
  return { user, token };
}

beforeEach(async () => {
  await resetDatabase();
  vi.clearAllMocks();
  vi.mocked(io).mockResolvedValue(undefined);
  sendCookie(undefined);
});
afterAll(disconnect);

describe("the clock is read at request time, after io()", () => {
  // io() takes 30 ms. If the code read the clock BEFORE awaiting io() (the bug
  // that made Next.js report "unstable value new Date()"), the time it passed
  // on would be older than the moment io() finished.
  let ioFinishedAt = 0;
  beforeEach(() => {
    ioFinishedAt = 0;
    vi.mocked(io).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      ioFinishedAt = Date.now();
    });
  });

  it("getCurrentUser: io() is awaited first, then the time is read and passed on", async () => {
    const { token } = await sessionFor("TEACHER");
    sendCookie(token);

    await getCurrentUser();

    expect(io).toHaveBeenCalledTimes(1);
    const passedNow = vi.mocked(getSessionUser).mock.calls[0][1];
    expect(passedNow).toBeInstanceOf(Date);
    expect(ioFinishedAt).toBeGreaterThan(0);
    expect(passedNow.getTime()).toBeGreaterThanOrEqual(ioFinishedAt);
  });

  it("requireRole: io() is awaited first, then the time is read and passed on", async () => {
    const { token } = await sessionFor("ADMIN");
    sendCookie(token);

    await requireRole("ADMIN");

    expect(io).toHaveBeenCalledTimes(1);
    const passedNow = vi.mocked(getSessionUser).mock.calls[0][1];
    expect(passedNow.getTime()).toBeGreaterThanOrEqual(ioFinishedAt);
  });

  it("the time is fresh on every call (nothing is cached)", async () => {
    const { token } = await sessionFor("TEACHER");
    sendCookie(token);

    await getCurrentUser();
    await new Promise((resolve) => setTimeout(resolve, 15));
    await getCurrentUser();

    const [first, second] = vi.mocked(getSessionUser).mock.calls.map((call) => call[1].getTime());
    expect(second).toBeGreaterThan(first);
    expect(io).toHaveBeenCalledTimes(2);
  });

  it("reads the cookie first and passes the real token to the session check", async () => {
    const { token } = await sessionFor("PARENT");
    sendCookie(token);
    await getCurrentUser();
    expect(vi.mocked(getSessionUser).mock.calls[0][0]).toBe(token);
  });
});

describe("getCurrentUser", () => {
  it("returns the logged-in user, without the password hash", async () => {
    const { user, token } = await sessionFor("TEACHER");
    sendCookie(token);
    expect(await getCurrentUser()).toEqual({
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: "TEACHER",
    });
  });

  it("returns null with no cookie, a garbage cookie, a logged-out session, an expired one, or a deactivated user", async () => {
    expect(await getCurrentUser()).toBeNull(); // no cookie

    sendCookie("garbage");
    expect(await getCurrentUser()).toBeNull();

    const { token } = await sessionFor("TEACHER");
    sendCookie(token);
    await deleteSession(token);
    expect(await getCurrentUser()).toBeNull(); // logged out

    const expired = await sessionFor("TEACHER");
    await prisma.session.updateMany({ where: { userId: expired.user.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    sendCookie(expired.token);
    expect(await getCurrentUser()).toBeNull();

    const gone = await sessionFor("PARENT", { status: "REMOVED" });
    sendCookie(gone.token);
    expect(await getCurrentUser()).toBeNull();
  });

  it("never redirects (the login page uses it for visitors too)", async () => {
    await getCurrentUser();
    expect(redirect).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
  });
});

describe("requireRole (the Next.js wrapper)", () => {
  it.each(ROLES)("lets a %s in when that role is allowed", async (role) => {
    const { user, token } = await sessionFor(role);
    sendCookie(token);
    expect((await requireRole(role)).id).toBe(user.id);
  });

  it.each(ROLES.flatMap((have) => ROLES.filter((need) => need !== have).map((need) => [have, need] as const)))(
    "shows 'not found' to a %s on a page that needs %s",
    async (have, need) => {
      const { token } = await sessionFor(have);
      sendCookie(token);
      await expect(requireRole(need)).rejects.toThrow("NEXT_NOT_FOUND");
      expect(redirect).not.toHaveBeenCalled();
    },
  );

  it("sends a visitor who is not logged in to /login", async () => {
    await expect(requireRole("ADMIN")).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(notFound).not.toHaveBeenCalled();
  });

  it("sends a stale or garbage cookie to /login", async () => {
    sendCookie("garbage");
    await expect(requireRole("TEACHER")).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("does not make ADMIN a universal pass: a TEACHER-only page refuses an ADMIN", async () => {
    const { token } = await sessionFor("ADMIN");
    sendCookie(token);
    await expect(requireRole("TEACHER")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("reads the role from the database every time (a demotion applies at once)", async () => {
    const { user, token } = await sessionFor("ADMIN");
    sendCookie(token);
    await expect(requireRole("ADMIN")).resolves.toMatchObject({ role: "ADMIN" });
    await prisma.user.update({ where: { id: user.id }, data: { role: "PARENT" } });
    await expect(requireRole("ADMIN")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("requireUser", () => {
  it.each(ROLES)("lets any logged-in %s in", async (role) => {
    const { token } = await sessionFor(role);
    sendCookie(token);
    expect((await requireUser()).role).toBe(role);
  });

  it("sends a visitor who is not logged in to /login", async () => {
    await expect(requireUser()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});
