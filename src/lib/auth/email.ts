// The single place that decides what "the same email" means.
// Use it when saving a user, when logging in, and when counting failed logins,
// so "  Ali@School.COM " and "ali@school.com" are always one account.
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
