import { describe, expect, it } from "vitest";
import { loginSchema, newPasswordSchema } from "@/lib/auth/schemas";

// Returns the error messages of a failed parse, or [] if it passed.
function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.success ? [] : (result.error?.issues.map((i) => i.message) ?? []);
}

describe("loginSchema", () => {
  it("accepts a valid email and password", () => {
    const result = loginSchema.safeParse({ email: "ali@school.com", password: "secret" });
    expect(result.success).toBe(true);
  });

  it("trims and lower-cases the email", () => {
    const result = loginSchema.parse({ email: "  Ali@School.COM \n", password: "secret" });
    expect(result.email).toBe("ali@school.com");
  });

  it("keeps the password exactly as typed (spaces count)", () => {
    const result = loginSchema.parse({ email: "ali@school.com", password: "  secret  " });
    expect(result.password).toBe("  secret  ");
  });

  it("rejects bad emails with a clear message", () => {
    for (const email of ["not-an-email", "a@", "@school.com", "ali@school", "   "]) {
      const result = loginSchema.safeParse({ email, password: "secret" });
      expect(result.success, `"${email}" should be rejected`).toBe(false);
      expect(messages(result)).toContain("Enter a valid email address.");
    }
  });

  it("asks for the email and the password when they are empty", () => {
    const result = loginSchema.safeParse({ email: "", password: "" });
    expect(messages(result)).toEqual(
      expect.arrayContaining(["Enter your email address.", "Enter your password."]),
    );
  });

  it("rejects missing or non-text fields", () => {
    expect(loginSchema.safeParse({}).success).toBe(false);
    expect(loginSchema.safeParse({ email: 42, password: ["x"] }).success).toBe(false);
  });

  it("rejects an email that is far too long", () => {
    const result = loginSchema.safeParse({
      email: "a".repeat(400) + "@school.com",
      password: "secret",
    });
    expect(messages(result)).toContain("Email address is too long.");
  });

  it("measures the password in bytes: 72 passes, 73 fails", () => {
    const ok = loginSchema.safeParse({ email: "ali@school.com", password: "a".repeat(72) });
    expect(ok.success).toBe(true);

    const tooLong = loginSchema.safeParse({ email: "ali@school.com", password: "a".repeat(73) });
    expect(tooLong.success).toBe(false);
    expect(messages(tooLong).join(" ")).toContain("72 bytes");
  });

  it("rejects a 37-letter Arabic password (74 bytes) even though it is under 72 characters", () => {
    const result = loginSchema.safeParse({ email: "ali@school.com", password: "ب".repeat(37) });
    expect(result.success).toBe(false);
  });

  it("measures the byte limit after NFKC: 3 x ligature is 9 bytes typed but 99 normalized", () => {
    const tooLong = loginSchema.safeParse({ email: "ali@school.com", password: "ﷺ".repeat(3) });
    expect(tooLong.success).toBe(false);
    expect(messages(tooLong).join(" ")).toContain("72 bytes");

    const fine = loginSchema.safeParse({ email: "ali@school.com", password: "ﬁ".repeat(25) });
    expect(fine.success).toBe(true);
  });

  it("does not change the password it returns (normalizing happens when hashing)", () => {
    const typed = "café au lait";
    const result = loginSchema.parse({ email: "ali@school.com", password: typed });
    expect(result.password).toBe(typed);
  });
});

describe("newPasswordSchema", () => {
  it("accepts 12 characters", () => {
    expect(newPasswordSchema.safeParse("a".repeat(12)).success).toBe(true);
  });

  it("rejects 11 characters with a clear message", () => {
    const result = newPasswordSchema.safeParse("a".repeat(11));
    expect(result.success).toBe(false);
    expect(messages(result)).toContain("Password must be at least 12 characters.");
  });

  it("accepts a 12-letter Arabic password (24 bytes)", () => {
    expect(newPasswordSchema.safeParse("ب".repeat(12)).success).toBe(true);
  });

  it("rejects more than 72 bytes", () => {
    expect(newPasswordSchema.safeParse("a".repeat(72)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(73)).success).toBe(false);
    expect(newPasswordSchema.safeParse("ب".repeat(37)).success).toBe(false);
  });

  it("counts the minimum length after NFKC: 6 accented letters typed as 12 characters are only 6", () => {
    const decomposed = "é".repeat(6); // 12 characters typed, 6 after NFKC
    expect(decomposed.length).toBe(12);
    const result = newPasswordSchema.safeParse(decomposed);
    expect(result.success).toBe(false);
    expect(messages(result)).toContain("Password must be at least 12 characters.");
  });

  it("applies the byte limit after NFKC", () => {
    expect(newPasswordSchema.safeParse("ﷺ".repeat(3)).success).toBe(false); // 99 bytes
    expect(newPasswordSchema.safeParse("ﷺ".repeat(2)).success).toBe(true); // 36 chars, 66 bytes
  });
});
