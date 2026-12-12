// An app's address is shown as a link only when it is a plain http or https address (never javascript:, data: and the like).
// Returns the address to link to, or null when it should be shown as plain text.
export function safeLink(address: string | null | undefined): string | null {
  if (!address) return null;
  let u: URL;
  try { u = new URL(address.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null; // no credentials in a link
  return u.href;
}
