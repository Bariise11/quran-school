import { describe, expect, it } from "vitest";
import { assertTestDatabaseUrl } from "./helpers/test-database";

const PASSWORD = "s3cr3t-pass";
const url = (name: string, host = "localhost:5432") =>
  `postgresql://postgres:${PASSWORD}@${host}/${name}`;

describe("assertTestDatabaseUrl (the safety guard)", () => {
  it("accepts a database whose name ends in _test", () => {
    const testUrl = url("quran_school_test");
    expect(assertTestDatabaseUrl(testUrl, url("quran_school"))).toBe(testUrl);
  });

  it("accepts a name ending in _test even with a query string", () => {
    const testUrl = url("quran_school_test") + "?schema=public";
    expect(assertTestDatabaseUrl(testUrl)).toBe(testUrl);
  });

  it("refuses the development database name", () => {
    expect(() => assertTestDatabaseUrl(url("quran_school"))).toThrow(/must end in "_test"/);
  });

  it("refuses names that only contain or start with test", () => {
    for (const name of ["quran_school_test_backup", "test_quran_school", "quran_school_tests", "_test", "test"]) {
      expect(() => assertTestDatabaseUrl(url(name)), name).toThrow(/must end in "_test"/);
    }
  });

  it("refuses when TEST_DATABASE_URL is missing or empty", () => {
    expect(() => assertTestDatabaseUrl(undefined)).toThrow(/not set/);
    expect(() => assertTestDatabaseUrl("")).toThrow(/not set/);
  });

  it("refuses a URL with no database name", () => {
    expect(() => assertTestDatabaseUrl("postgresql://postgres:pw@localhost:5432")).toThrow(
      /must end in "_test"/,
    );
  });

  it("refuses text that is not a URL", () => {
    expect(() => assertTestDatabaseUrl("not a url")).toThrow(/not a valid URL/);
  });

  it("refuses when the test database is the same as the development database", () => {
    const same = url("quran_school_test");
    expect(() => assertTestDatabaseUrl(same, same)).toThrow(/same database/);
  });

  it("allows the same name on a different server", () => {
    const testUrl = url("quran_school_test", "localhost:5432");
    const devUrl = url("quran_school_test", "db.example.com:5432");
    expect(assertTestDatabaseUrl(testUrl, devUrl)).toBe(testUrl);
  });

  it("never puts the password in an error message", () => {
    const bad = [url("quran_school"), url("quran_school_test_backup"), url("x_test"), "postgresql://postgres:" + PASSWORD + "@bad host/x"];
    for (const value of bad) {
      let message = "";
      try {
        assertTestDatabaseUrl(value, value);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, value).not.toBe("");
      expect(message).not.toContain(PASSWORD);
    }
  });
});
