import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE_NAME,
  clearedSessionCookieOptions,
  sessionCookieOptions,
} from "@/lib/session-cookie";

const EXPIRES = new Date("2026-01-01T16:00:00.000Z");

describe("the session cookie", () => {
  it("is called session", () => {
    expect(SESSION_COOKIE_NAME).toBe("session");
  });

  it("is HttpOnly, SameSite=Lax, for the whole site, and expires with the session", () => {
    expect(sessionCookieOptions(EXPIRES, true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      expires: EXPIRES,
    });
  });

  it("is Secure (HTTPS only) in production", () => {
    expect(sessionCookieOptions(EXPIRES, true).secure).toBe(true);
  });

  it("is not Secure in development, where http://localhost is not HTTPS", () => {
    expect(sessionCookieOptions(EXPIRES, false).secure).toBe(false);
  });

  it("is HttpOnly and SameSite=Lax in development too", () => {
    const options = sessionCookieOptions(EXPIRES, false);
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
  });

  it("is removed with the same attributes, an old date and a zero lifetime", () => {
    for (const isProduction of [true, false]) {
      const cleared = clearedSessionCookieOptions(isProduction);
      expect(cleared).toMatchObject({
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
      expect(cleared.expires.getTime()).toBe(0);
    }
  });
});
