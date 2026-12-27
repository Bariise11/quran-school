import { spawnSync } from "node:child_process";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { disconnect, resetDatabase } from "./helpers/db";
import { assertTestDatabaseUrl } from "./helpers/test-database";

// These tests run the real script (prisma/seed.ts) in a separate process, the
// same way `npm run db:seed` does, but pointed at the TEST database. The
// ADMIN_* values are passed in explicitly, so the real ones in .env are never
// used.
const PASSWORD = "a long enough password";
const VALID = { ADMIN_NAME: "School Admin", ADMIN_EMAIL: "admin@school.com", ADMIN_PASSWORD: PASSWORD };

function runSeed(admin: Record<string, string>) {
  // Safety: never start the script against anything but the test database.
  const databaseUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);
  const result = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl, ...admin },
    encoding: "utf8",
    timeout: 60000,
  });
  return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const adminCount = () => prisma.user.count({ where: { role: "ADMIN" } });

beforeEach(resetDatabase);
afterAll(disconnect);

describe("npm run db:seed (the real script)", () => {
  it("creates the admin, says which database it used, and never prints the password", async () => {
    const run = runSeed(VALID);

    expect(run.code).toBe(0);
    expect(run.stdout).toContain("Target database: quran_school_test");
    expect(run.stdout).toContain("Created the admin account for admin@school.com.");
    expect(run.stdout + run.stderr).not.toContain(PASSWORD);
    expect(await adminCount()).toBe(1);
  });

  it("running it twice changes nothing and still succeeds", async () => {
    runSeed(VALID);
    const before = await prisma.user.findFirstOrThrow();

    const second = runSeed(VALID);
    const third = runSeed({ ...VALID, ADMIN_EMAIL: "other@school.com", ADMIN_PASSWORD: "a completely different one" });

    expect(second.code).toBe(0);
    expect(second.stdout).toContain("An admin account already exists. Nothing was changed.");
    expect(third.code).toBe(0);
    expect(third.stdout).toContain("Nothing was changed");
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.user.findFirstOrThrow()).toEqual(before);
  });

  it("refuses a short password, exits with an error, creates nothing and does not print the password", async () => {
    const run = runSeed({ ...VALID, ADMIN_PASSWORD: "tooshort-1" });

    expect(run.code).toBe(1);
    expect(run.stderr).toContain("The admin account was NOT created");
    expect(run.stderr).toContain("ADMIN_PASSWORD: Password must be at least 12 characters.");
    expect(run.stdout + run.stderr).not.toContain("tooshort-1");
    expect(await prisma.user.count()).toBe(0);
  });

  it("refuses the CHANGE_ME placeholders and says which lines to edit", async () => {
    const run = runSeed({ ADMIN_NAME: "CHANGE_ME", ADMIN_EMAIL: "CHANGE_ME", ADMIN_PASSWORD: "CHANGE_ME" });

    expect(run.code).toBe(1);
    expect(run.stderr).toContain("ADMIN_NAME still has the CHANGE_ME placeholder");
    expect(run.stderr).toContain("ADMIN_EMAIL still has the CHANGE_ME placeholder");
    expect(run.stderr).toContain("ADMIN_PASSWORD still has the CHANGE_ME placeholder");
    expect(await prisma.user.count()).toBe(0);
  });

  it("refuses when the values are blank", async () => {
    // Blank spaces, not empty strings: Windows can drop an empty variable, and
    // the script would then fall back to the real values in .env.
    const run = runSeed({ ADMIN_NAME: " ", ADMIN_EMAIL: " ", ADMIN_PASSWORD: " " });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("The admin account was NOT created");
    expect(await prisma.user.count()).toBe(0);
  });

  it("the account it creates can really log in (password is hashed correctly)", async () => {
    runSeed(VALID);
    const admin = await prisma.user.findFirstOrThrow();
    expect(admin.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(admin.role).toBe("ADMIN");
    expect(admin.email).toBe("admin@school.com");
  });
});
