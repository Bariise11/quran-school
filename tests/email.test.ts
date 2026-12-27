import { describe, expect, it } from "vitest";
import { normalizeEmail } from "@/lib/auth/email";

describe("normalizeEmail", () => {
  it("lower-cases the email", () => {
    expect(normalizeEmail("Ali@School.COM")).toBe("ali@school.com");
  });

  it("trims spaces, tabs and new lines around the email", () => {
    expect(normalizeEmail("  ali@school.com  ")).toBe("ali@school.com");
    expect(normalizeEmail("\tali@school.com\n")).toBe("ali@school.com");
  });

  it("makes different spellings of the same email identical", () => {
    expect(normalizeEmail(" ALI@school.com ")).toBe(normalizeEmail("ali@SCHOOL.com"));
  });

  it("does not change an email that is already normal", () => {
    expect(normalizeEmail("ali@school.com")).toBe("ali@school.com");
  });

  it("returns an empty string for blank input", () => {
    expect(normalizeEmail("   ")).toBe("");
  });
});
