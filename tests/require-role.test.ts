import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ForbiddenError, UnauthenticatedError, requireRole } from "@/lib/auth/require-role";
import { createSession, deleteSession, generateSessionToken } from "@/lib/auth/session";
import type { Role, UserStatus } from "@/generated/prisma/enums";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const T0 = new Date("2026-01-01T08:00:00.000Z");
const ROLES: Role[] = ["ADMIN", "TEACHER", "PARENT"];

beforeEach(resetDatabase);
afterAll(disconnect);

async function sessionFor(role: Role, options: { status?: UserStatus } = {}) {
  const user = await createTestUser({ role, ...options });
  const { token } = await createSession(user.id, T0);
  return { user, token };
}

describe("requireRole: each role passes its own check", () => {
  it.each(ROLES)("%s is allowed when %s is listed, and gets the user back", async (role) => {
    const { user, token } = await sessionFor(role);
    const result = await requireRole(token, [role], T0);
    expect(result).toEqual({ id: user.id, fullName: user.fullName, email: user.email, role });
  });
});

describe("requireRole: refusals (403) for every role that is not listed", () => {
  const cases = ROLES.flatMap((have) =>
    ROLES.filter((need) => need !== have).map((need) => [have, need] as const),
  );

  it.each(cases)("a %s is refused where only %s is allowed", async (have, need) => {
    const { token } = await sessionFor(have);
    const error = await requireRole(token, [need], T0).catch((e) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.status).toBe(403);
    expect(error.message).toBe("You do not have permission to do this.");
  });

  it("a PARENT is refused on an ADMIN-or-TEACHER route, but both of those pass", async () => {
    const parent = await sessionFor("PARENT");
    const teacher = await sessionFor("TEACHER");
    const admin = await sessionFor("ADMIN");

    await expect(requireRole(parent.token, ["ADMIN", "TEACHER"], T0)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await requireRole(teacher.token, ["ADMIN", "TEACHER"], T0)).role).toBe("TEACHER");
    expect((await requireRole(admin.token, ["ADMIN", "TEACHER"], T0)).role).toBe("ADMIN");
  });

  it("an ADMIN is not allowed everywhere by default: a TEACHER-only route refuses them", async () => {
    const admin = await sessionFor("ADMIN");
    await expect(requireRole(admin.token, ["TEACHER"], T0)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireRole(admin.token, ["PARENT"], T0)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a refusal does not end the person's session", async () => {
    const { token } = await sessionFor("PARENT");
    await expect(requireRole(token, ["ADMIN"], T0)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await requireRole(token, ["PARENT"], T0)).role).toBe("PARENT");
  });
});

describe("requireRole: not logged in (401)", () => {
  async function expectUnauthenticated(token: string | undefined, now: Date = T0) {
    const error = await requireRole(token, ["ADMIN", "TEACHER", "PARENT"], now).catch((e) => e);
    expect(error).toBeInstanceOf(UnauthenticatedError);
    expect(error.status).toBe(401);
    expect(error.message).toBe("You must be logged in.");
  }

  it("refuses a missing token even if every role is allowed", async () => {
    await expectUnauthenticated(undefined);
    await expectUnauthenticated("");
  });

  it("refuses malformed and unknown tokens", async () => {
    await expectUnauthenticated("not-a-token");
    await expectUnauthenticated(generateSessionToken());
  });

  it("refuses an expired session", async () => {
    const { token } = await sessionFor("ADMIN");
    await expectUnauthenticated(token, new Date(T0.getTime() + 8 * 60 * 60 * 1000));
  });

  it("refuses a logged-out session", async () => {
    const { token } = await sessionFor("TEACHER");
    await deleteSession(token);
    await expectUnauthenticated(token);
  });

  it("refuses a deactivated user, whatever their role", async () => {
    for (const role of ROLES) {
      const { user, token } = await sessionFor(role);
      await prisma.user.update({ where: { id: user.id }, data: { status: "SUSPENDED", statusReason: "test", statusChangedAt: new Date() } });
      await expectUnauthenticated(token);
    }
  });

  it("answers 401, not 403, when nobody is logged in (so the page can redirect to login)", async () => {
    const error = await requireRole(undefined, ["ADMIN"], T0).catch((e) => e);
    expect(error).toBeInstanceOf(UnauthenticatedError);
    expect(error).not.toBeInstanceOf(ForbiddenError);
  });
});

describe("requireRole: the role comes from the database every time", () => {
  it("a promotion takes effect on the next call", async () => {
    const { user, token } = await sessionFor("PARENT");
    await expect(requireRole(token, ["ADMIN"], T0)).rejects.toBeInstanceOf(ForbiddenError);

    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });

    expect((await requireRole(token, ["ADMIN"], T0)).role).toBe("ADMIN");
  });

  it("a demotion takes effect on the next call, with the same session", async () => {
    const { user, token } = await sessionFor("ADMIN");
    expect((await requireRole(token, ["ADMIN"], T0)).role).toBe("ADMIN");

    await prisma.user.update({ where: { id: user.id }, data: { role: "PARENT" } });

    await expect(requireRole(token, ["ADMIN"], T0)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await requireRole(token, ["PARENT"], T0)).role).toBe("PARENT");
  });

  it("one person's token never gives another person's role", async () => {
    const admin = await sessionFor("ADMIN");
    const parent = await sessionFor("PARENT");
    expect((await requireRole(parent.token, ["PARENT"], T0)).id).toBe(parent.user.id);
    await expect(requireRole(parent.token, ["ADMIN"], T0)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await requireRole(admin.token, ["ADMIN"], T0)).id).toBe(admin.user.id);
  });
});

describe("requireRole: mistakes by the programmer", () => {
  it("throws if no role is allowed, instead of silently refusing everyone", async () => {
    const { token } = await sessionFor("ADMIN");
    await expect(requireRole(token, [], T0)).rejects.toThrow("at least one allowed role");
  });
});
