import { compare, truncates } from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BCRYPT_COST,
  MAX_PASSWORD_BYTES,
  hashPassword,
  isPasswordTooLong,
  normalizePassword,
  passwordByteLength,
  verifyPassword,
} from "@/lib/auth/password";

const PASSWORD = "correct horse battery";

describe("byte length (bcrypt limit is bytes, not characters)", () => {
  it("counts bytes: 1 for English, 2 for Arabic, 4 for emoji", () => {
    expect(passwordByteLength("a")).toBe(1);
    expect(passwordByteLength("ب")).toBe(2);
    expect(passwordByteLength("😀")).toBe(4);
  });

  it("accepts exactly 72 bytes and rejects 73", () => {
    expect(isPasswordTooLong("a".repeat(72))).toBe(false);
    expect(isPasswordTooLong("a".repeat(73))).toBe(true);
  });

  it("rejects an Arabic password that is under 72 characters but over 72 bytes", () => {
    expect(isPasswordTooLong("ب".repeat(36))).toBe(false); // 36 chars = 72 bytes
    const thirtySevenChars = "ب".repeat(37); // 37 chars = 74 bytes
    expect(thirtySevenChars.length).toBeLessThan(MAX_PASSWORD_BYTES);
    expect(isPasswordTooLong(thirtySevenChars)).toBe(true);
  });

  it("rejects an emoji password that is 19 characters but 76 bytes", () => {
    expect(isPasswordTooLong("😀".repeat(18))).toBe(false); // 72 bytes
    expect(isPasswordTooLong("😀".repeat(19))).toBe(true); // 76 bytes
  });

  it("agrees with the bcryptjs library's own truncates() check on the normalized password", () => {
    const samples = [
      "",
      "a".repeat(72),
      "a".repeat(73),
      "ب".repeat(36),
      "ب".repeat(37),
      "😀".repeat(18),
      "😀".repeat(19),
      "ﷺ".repeat(2),
      "ﷺ".repeat(3),
      "ﬁ".repeat(25),
    ];
    for (const sample of samples) {
      expect(isPasswordTooLong(sample), JSON.stringify(sample)).toBe(
        truncates(normalizePassword(sample)),
      );
    }
  });
});

describe("NFKC normalization", () => {
  it("makes different spellings of the same visible password identical", () => {
    // "é" as one character, and as "e" plus a combining accent
    expect(normalizePassword("café")).toBe(normalizePassword("café"));
    // full-width letters typed on some keyboards
    expect(normalizePassword("ＡＢＣ")).toBe("ABC");
    // Arabic: fatha and shadda typed in either order
    expect(normalizePassword("بَّ")).toBe(normalizePassword("بَّ"));
    // Arabic: the lam-alef ligature becomes lam + alef
    expect(normalizePassword("ﻻ")).toBe("لا");
  });

  it("leaves ordinary English and Arabic text unchanged", () => {
    expect(normalizePassword("correct horse battery")).toBe("correct horse battery");
    expect(normalizePassword("بسم الله الرحمن")).toBe("بسم الله الرحمن");
  });

  it("applies the 72-byte limit to the normalized value, not the typed value", () => {
    // 3 x "ﷺ" is only 9 bytes as typed, but 99 bytes after NFKC: too long.
    const typed = "ﷺ".repeat(3);
    expect(new TextEncoder().encode(typed).length).toBe(9);
    expect(passwordByteLength(typed)).toBe(99);
    expect(isPasswordTooLong(typed)).toBe(true);
    // 2 x "ﷺ" is 66 bytes normalized: allowed.
    expect(isPasswordTooLong("ﷺ".repeat(2))).toBe(false);
    // 25 x "ﬁ" is 75 bytes as typed (over 72) but only 50 normalized: allowed.
    const ligatures = "ﬁ".repeat(25);
    expect(new TextEncoder().encode(ligatures).length).toBe(75);
    expect(isPasswordTooLong(ligatures)).toBe(false);
  });

  it("refuses to hash a password that is too long only after normalizing", async () => {
    await expect(hashPassword("ﷺ".repeat(3))).rejects.toThrow(/72 bytes/);
  });

  it("verifies a password typed in a different but equivalent form", async () => {
    const hashOfComposed = await hashPassword("café au lait 2026");
    expect(await verifyPassword("café au lait 2026", hashOfComposed)).toBe(true);
    expect(await verifyPassword("café au lait 2026", hashOfComposed)).toBe(true);
    expect(await verifyPassword("cafe au lait 2026", hashOfComposed)).toBe(false);

    const hashOfFullWidth = await hashPassword("ＡＢＣ-password-12");
    expect(await verifyPassword("ABC-password-12", hashOfFullWidth)).toBe(true);
  });

  it("verifies an Arabic password typed with marks in a different order", async () => {
    const hashA = await hashPassword("بَّسم الله الرحمن");
    expect(await verifyPassword("بَّسم الله الرحمن", hashA)).toBe(true);
    expect(await verifyPassword("بَسم الله الرحمن", hashA)).toBe(false);
  });

  it("stores the hash of the normalized password (bcrypt sees the standard form)", async () => {
    const hashOfDecomposed = await hashPassword("café au lait 2026");
    // The raw library, given the composed form, matches: that is what was hashed.
    expect(await compare("café au lait 2026", hashOfDecomposed)).toBe(true);
  });
});

describe("hashPassword and verifyPassword", () => {
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hashPassword(PASSWORD);
  });

  it("does not store the password itself", () => {
    expect(passwordHash).not.toContain(PASSWORD);
  });

  it("makes a bcrypt hash with our cost factor", () => {
    expect(passwordHash).toMatch(new RegExp(`^\\$2[aby]\\$${BCRYPT_COST}\\$`));
  });

  it("makes a different hash every time (random salt)", async () => {
    const second = await hashPassword(PASSWORD);
    expect(second).not.toBe(passwordHash);
  });

  it("accepts the right password", async () => {
    expect(await verifyPassword(PASSWORD, passwordHash)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    expect(await verifyPassword("correct horse battery!", passwordHash)).toBe(false);
    expect(await verifyPassword("", passwordHash)).toBe(false);
  });

  it("is case sensitive", async () => {
    expect(await verifyPassword(PASSWORD.toUpperCase(), passwordHash)).toBe(false);
  });

  it("rejects a malformed hash instead of crashing", async () => {
    expect(await verifyPassword(PASSWORD, "not-a-bcrypt-hash")).toBe(false);
  });

  it("refuses to hash a password longer than 72 bytes", async () => {
    await expect(hashPassword("a".repeat(73))).rejects.toThrow(/72 bytes/);
    await expect(hashPassword("ب".repeat(37))).rejects.toThrow(/72 bytes/);
  });

  it("hashes and verifies a 72-byte Arabic password", async () => {
    const arabic = "ب".repeat(36);
    const arabicHash = await hashPassword(arabic);
    expect(await verifyPassword(arabic, arabicHash)).toBe(true);
  });
});

describe("why the 72-byte check exists", () => {
  it("bcrypt itself ignores everything after byte 72, but we do not", async () => {
    const seventyTwo = "a".repeat(72);
    const seventyThree = seventyTwo + "b";
    const passwordHash = await hashPassword(seventyTwo);

    // The raw library wrongly accepts the longer guess...
    expect(await compare(seventyThree, passwordHash)).toBe(true);
    // ...our wrapper does not.
    expect(await verifyPassword(seventyThree, passwordHash)).toBe(false);
    expect(await verifyPassword(seventyTwo, passwordHash)).toBe(true);
  });
});
