// ONE SIGN-IN FOR THE WHOLE WORKSHOP. This file lives in tekkster-foundation; apps IMPORT it
// (tekkster-foundation/cookie) and never keep a copy — each app's preflight checks there is none.
// Moved here unchanged from the apps' lib/shared-cookie.ts (foundation 0.1, 2026-11-25).
//
// Every app names its sign-in cookie the same, and on tekkster.works addresses stamps it for the whole
// family (tekkster.works and every *.tekkster.works), so signing in once signs you in everywhere.
// Anywhere else (the laptop, a vercel.app address) the cookie stays with its own address.
//
// ⚠️ Every *.tekkster.works address receives this cookie. So ONLY the owner's own apps may ever live under
// tekkster.works: no experiments, nobody else's code.
// It reaches addresses a browser has never visited, so it is HTTPS-only (secure): it must never travel
// unencrypted, even if someone tricks a browser into asking for http://something.tekkster.works.
// The new name (not the library's default) means old per-address cookies are simply ignored:
// everyone signs in once more after the switch, and old and new never get tangled.

// SUNSET(leaving-supabase): the sb- prefix is Supabase's session-cookie naming; the library finds the cookie by it (register entry 1).
export const SHARED_COOKIE_NAME = 'sb-tekkster-auth';
export const WORKSHOP_DOMAIN = 'tekkster.works';

export function sharedCookieOptions(host: string | null | undefined): { name: string; domain?: string; secure?: boolean } {
  const h = (host ?? '').toLowerCase().replace(/:\d+$/, '');
  const family = h === WORKSHOP_DOMAIN || h.endsWith('.' + WORKSHOP_DOMAIN);
  return family ? { name: SHARED_COOKIE_NAME, domain: '.' + WORKSHOP_DOMAIN, secure: true } : { name: SHARED_COOKIE_NAME };
}
