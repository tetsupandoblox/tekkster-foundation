// Every email comparison in the app goes through this: trim, lower-case, nothing else.
// The database enforces the same shape (members.email check constraint).
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
