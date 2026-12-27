import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { login } from "@/lib/auth/login";
import { verifyPassword } from "@/lib/auth/password";
import { seedAdmin } from "@/lib/auth/seed-admin";
import { createTestUser, disconnect, resetDatabase } from "./helpers/db";

const VALID = { name: "School Admin", email: "admin@school.com", password: "a long enough password" };
const userCount = () => prisma.user.count();

beforeEach(resetDatabase);
afterAll(disconnect);

describe("it creates one admin", () => {
  it("creates exactly one active ADMIN account", async () => {
    const result = await seedAdmin(VALID);

    expect(result).toEqual({ status: "created", email: "admin@school.com" });
    expect(await userCount()).toBe(1);
    const admin = await prisma.user.findFirstOrThrow();
    expect(admin).toMatchObject({ fullName: "School Admin", email: "admin@school.com", role: "ADMIN", status: "ACTIVE" });
  });

  it("saves the email trimmed and lower-case, and the name trimmed", async () => {
    const result = await seedAdmin({ name: "  School Admin ", email: "  Admin@School.COM \n", password: VALID.password });
    expect(result).toEqual({ status: "created", email: "admin@school.com" });
    const admin = await prisma.user.findFirstOrThrow();
    expect(admin.email).toBe("admin@school.com");
    expect(admin.fullName).toBe("School Admin");
  });

  it("stores a bcrypt hash, never the password", async () => {
    await seedAdmin(VALID);
    const admin = await prisma.user.findFirstOrThrow();
    expect(admin.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(admin.passwordHash).not.toContain(VALID.password);
    expect(await verifyPassword(VALID.password, admin.passwordHash)).toBe(true);
    expect(await verifyPassword("another long password", admin.passwordHash)).toBe(false);
  });

  it("the new admin can log in with the email and password it was created with", async () => {
    await seedAdmin(VALID);
    const result = await login({ email: "ADMIN@school.com", password: VALID.password });
    expect(result.ok && result.user.role).toBe("ADMIN");
  });

  it("accepts an Arabic name and an Arabic password", async () => {
    const result = await seedAdmin({ name: "مدير المدرسة", email: "admin@school.com", password: "كلمة سر طويلة جدا" });
    expect(result.status).toBe("created");
    expect((await prisma.user.findFirstOrThrow()).fullName).toBe("مدير المدرسة");
  });
});

describe("running it again changes nothing", () => {
  it("a second run with the same values leaves the account exactly as it was", async () => {
    await seedAdmin(VALID);
    const before = await prisma.user.findFirstOrThrow();

    const again = await seedAdmin(VALID);

    expect(again).toEqual({ status: "already_exists" });
    expect(await userCount()).toBe(1);
    expect(await prisma.user.findFirstOrThrow()).toEqual(before); // every column, including the hash
  });

  it("running it three times still leaves one admin", async () => {
    await seedAdmin(VALID);
    await seedAdmin(VALID);
    await seedAdmin(VALID);
    expect(await prisma.user.count({ where: { role: "ADMIN" } })).toBe(1);
  });

  it("a second run with DIFFERENT values does not overwrite the password, name or email, or add a second admin", async () => {
    await seedAdmin(VALID);
    const before = await prisma.user.findFirstOrThrow();

    const again = await seedAdmin({ name: "Someone Else", email: "other@school.com", password: "a completely new password" });

    expect(again).toEqual({ status: "already_exists" });
    expect(await userCount()).toBe(1);
    expect(await prisma.user.findFirstOrThrow()).toEqual(before);
    expect((await login({ email: VALID.email, password: VALID.password })).ok).toBe(true);
    expect((await login({ email: VALID.email, password: "a completely new password" })).ok).toBe(false);
    expect(await prisma.user.count({ where: { email: "other@school.com" } })).toBe(0);
  });

  it("does nothing if an admin was created some other way, with a different email", async () => {
    await createTestUser({ role: "ADMIN", email: "existing-admin@school.com" });
    const result = await seedAdmin(VALID);
    expect(result).toEqual({ status: "already_exists" });
    expect(await userCount()).toBe(1);
  });

  it("does nothing if the only admin is deactivated (it does not create or reactivate)", async () => {
    await createTestUser({ role: "ADMIN", email: "old-admin@school.com", status: "REMOVED" });
    const result = await seedAdmin(VALID);
    expect(result).toEqual({ status: "already_exists" });
    expect(await userCount()).toBe(1);
    expect((await prisma.user.findFirstOrThrow()).status).toBe("REMOVED");
  });
});

describe("a short password is refused", () => {
  it("refuses 11 characters, says why, and creates nothing", async () => {
    const result = await seedAdmin({ ...VALID, password: "a".repeat(11) });

    expect(result).toEqual({
      status: "refused",
      problems: ["ADMIN_PASSWORD: Password must be at least 12 characters."],
    });
    expect(await userCount()).toBe(0);
  });

  it("accepts exactly 12 characters", async () => {
    const result = await seedAdmin({ ...VALID, password: "a".repeat(12) });
    expect(result.status).toBe("created");
  });

  it("never repeats the password in its messages", async () => {
    const result = await seedAdmin({ ...VALID, password: "short-pw-9" });
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result)).not.toContain("short-pw-9");
  });

  it("counts length after NFKC: 6 accented letters typed as 12 characters are too short", async () => {
    const result = await seedAdmin({ ...VALID, password: "é".repeat(6) });
    expect(result.status).toBe("refused");
    expect(await userCount()).toBe(0);
  });

  it("refuses a password over 72 bytes", async () => {
    const result = await seedAdmin({ ...VALID, password: "a".repeat(73) });
    expect(result).toMatchObject({ status: "refused" });
    expect(JSON.stringify(result)).toContain("72 bytes");
    expect(await userCount()).toBe(0);
  });
});

describe("other bad input is refused too", () => {
  it("refuses a missing or empty name", async () => {
    for (const name of [undefined, "", "   ", null, 42]) {
      const result = await seedAdmin({ ...VALID, name });
      expect(result.status, String(name)).toBe("refused");
    }
    expect(await userCount()).toBe(0);
  });

  it("refuses a bad or missing email", async () => {
    for (const email of [undefined, "", "not-an-email", "a@", null]) {
      const result = await seedAdmin({ ...VALID, email });
      expect(result.status, String(email)).toBe("refused");
    }
    expect(await userCount()).toBe(0);
  });

  it("refuses a missing password", async () => {
    for (const password of [undefined, "", null, 12345678901234]) {
      expect((await seedAdmin({ ...VALID, password })).status, String(password)).toBe("refused");
    }
    expect(await userCount()).toBe(0);
  });

  it("names the .env line to edit when a value is still the CHANGE_ME placeholder", async () => {
    const result = await seedAdmin({ name: "CHANGE_ME", email: "CHANGE_ME", password: "CHANGE_ME" });
    expect(result).toEqual({
      status: "refused",
      problems: [
        "ADMIN_NAME still has the CHANGE_ME placeholder. Edit it in .env.",
        "ADMIN_EMAIL still has the CHANGE_ME placeholder. Edit it in .env.",
        "ADMIN_PASSWORD still has the CHANGE_ME placeholder. Edit it in .env.",
      ],
    });
    expect(await userCount()).toBe(0);
  });

  it("catches the placeholder when only one value is unfilled, in any letter case", async () => {
    const result = await seedAdmin({ ...VALID, password: " change_me " });
    expect(result).toEqual({
      status: "refused",
      problems: ["ADMIN_PASSWORD still has the CHANGE_ME placeholder. Edit it in .env."],
    });
  });

  it("reports every problem at once", async () => {
    const result = await seedAdmin({ name: "", email: "bad", password: "short" });
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.problems.map((p) => p.split(":")[0]).sort()).toEqual(["ADMIN_EMAIL", "ADMIN_NAME", "ADMIN_PASSWORD"]);
    }
  });
});

describe("it never turns an existing non-admin into the admin", () => {
  it("refuses when a teacher already uses that email, and leaves the teacher untouched", async () => {
    const teacher = await createTestUser({ role: "TEACHER", email: "admin@school.com" });

    const result = await seedAdmin(VALID);

    expect(result.status).toBe("refused");
    expect(JSON.stringify(result)).toContain("already used by a non-admin account");
    expect(await userCount()).toBe(1);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: teacher.id } })).toEqual(teacher);
  });

  it("matches the email however it is spelled", async () => {
    await createTestUser({ role: "PARENT", email: "admin@school.com" });
    const result = await seedAdmin({ ...VALID, email: "  ADMIN@School.com " });
    expect(result.status).toBe("refused");
    expect(await prisma.user.count({ where: { role: "ADMIN" } })).toBe(0);
  });
});
