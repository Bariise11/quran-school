import { compare, hash } from "bcryptjs";

// How much work bcrypt does per password. Higher is slower to guess, and
// slower for us too (about a quarter of a second at 12).
export const BCRYPT_COST = 12;

// bcrypt only reads the first 72 BYTES of a password and silently ignores the
// rest. A byte is not a character: an Arabic letter takes 2 bytes and an emoji
// takes 4. So we measure bytes, not characters.
export const MAX_PASSWORD_BYTES = 72;

// Shortest password we accept when someone SETS a password.
export const MIN_PASSWORD_LENGTH = 12;

// The same visible password can be stored as different characters, depending
// on the keyboard or device: "é" can be one character or "e" plus an accent,
// and Arabic marks (fatha, shadda) can come in either order. NFKC turns all
// of these into one standard form. Every length check, every hash and every
// comparison below uses this form, so typing the same password on another
// device still works. The limits therefore apply to the NORMALIZED password:
// one ligature such as "ﷺ" is 3 bytes as typed but 33 bytes after NFKC.
export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}

export function passwordLength(password: string): number {
  return normalizePassword(password).length;
}

export function passwordByteLength(password: string): number {
  return new TextEncoder().encode(normalizePassword(password)).length;
}

export function isPasswordTooLong(password: string): boolean {
  return passwordByteLength(password) > MAX_PASSWORD_BYTES;
}

export async function hashPassword(password: string): Promise<string> {
  if (isPasswordTooLong(password)) {
    throw new Error(`Password is longer than ${MAX_PASSWORD_BYTES} bytes.`);
  }
  return hash(normalizePassword(password), BCRYPT_COST);
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  // Without this check, a 73-byte guess whose first 72 bytes are right would
  // be accepted, because bcrypt ignores everything after byte 72.
  if (isPasswordTooLong(password)) {
    return false;
  }
  return compare(normalizePassword(password), passwordHash);
}
