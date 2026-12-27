import { describe, expect, it } from "vitest";
import { initialLoginState, toLoginFormState } from "@/app/login/login-state";

describe("toLoginFormState (what the login form shows)", () => {
  it("starts empty", () => {
    expect(initialLoginState).toEqual({ email: "" });
  });

  it("shows the one shared message for wrong credentials, and keeps the email", () => {
    const state = toLoginFormState(
      { ok: false, reason: "invalid_credentials", message: "Invalid email or password." },
      "ali@school.com",
    );
    expect(state).toEqual({ email: "ali@school.com", message: "Invalid email or password." });
  });

  it("shows the wait message when rate limited, and keeps the email", () => {
    const state = toLoginFormState(
      {
        ok: false,
        reason: "rate_limited",
        retryAfterSeconds: 600,
        message: "Too many failed attempts. Try again in 10 minutes.",
      },
      "ali@school.com",
    );
    expect(state).toEqual({
      email: "ali@school.com",
      message: "Too many failed attempts. Try again in 10 minutes.",
    });
  });

  it("shows the messages next to the fields for bad input", () => {
    const state = toLoginFormState(
      {
        ok: false,
        reason: "invalid_input",
        fieldErrors: { email: ["Enter a valid email address."], password: ["Enter your password."] },
      },
      "not-an-email",
    );
    expect(state).toEqual({
      email: "not-an-email",
      fieldErrors: { email: ["Enter a valid email address."], password: ["Enter your password."] },
    });
    expect(state.message).toBeUndefined();
  });

  it("never contains a password", () => {
    const state = toLoginFormState(
      { ok: false, reason: "invalid_credentials", message: "Invalid email or password." },
      "ali@school.com",
    );
    expect(JSON.stringify(state)).not.toMatch(/password"\s*:\s*"/i);
    expect(Object.keys(state)).not.toContain("password");
  });
});
