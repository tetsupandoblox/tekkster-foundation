// An app's address: what counts as one, and when it is drawn as a link. The same rule as the database's
// foundation.app_address_problem (migration 0010), case for case: lib/address-cases.ts lists the cases both are held to.
//   - at most 300 characters; only plain printable ASCII (no spaces, no accented, look-alike or invisible characters);
//   - no backslash and no at sign (never a name before the site);
//   - https:// and a site name with at least one dot, an optional port and path; or, on the laptop,
//     http://localhost:<port> or http://127.0.0.1:<port>. Scheme, localhost and 127.0.0.1 in lower case.
//   - a port, when given, is 1 to 65535.
// The database is the lock (set_app_address refuses anything else); this decides what Ostiarch draws as a link, so an
// address stored before 0010 (add_app checked none) is a link only if it would pass today.

// Null when the address (already trimmed) is fine; else a short reason. Mirrors app_address_problem.
export function addressProblem(address: string): string | null {
  if (address.length > 300) return 'too long';
  if (!/^[!-~]+$/.test(address)) return 'spaces or characters that are not plain';
  if (/[\\@]/.test(address)) return 'a backslash or an at sign';
  const site = /^https:\/\/([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(:[0-9]{1,5})?([/?#].*)?$/;
  const laptop = /^http:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}([/?#].*)?$/;
  if (!site.test(address) && !laptop.test(address)) return 'not https to a site, nor a laptop address';
  const port = /^[A-Za-z]+:\/\/[^/:?#]+:([0-9]+)/.exec(address)?.[1];
  if (port !== undefined && !(Number(port) >= 1 && Number(port) <= 65535)) return 'a port outside 1 to 65535';
  return null;
}

// The address to link to, or null when it should be shown as plain text (or there is none).
export function safeLink(address: string | null | undefined): string | null {
  if (!address) return null;
  const text = address.replace(/^ +| +$/g, ''); // spaces only, as the database's trim() does (a tab stays, and is refused)
  if (text === '' || addressProblem(text) !== null) return null;
  try { return new URL(text).href; } catch { return null; }
}

// May this person set this app's address? The platform owner, or the app's own App owner (their role KEY there is
// app_owner: my_account gives it, foundation 0010). A convenience for showing the field: the database decides.
export function mayEditAddress(isPlatformOwner: boolean, myRoleThere: string | null | undefined): boolean {
  return isPlatformOwner || myRoleThere === 'app_owner';
}
