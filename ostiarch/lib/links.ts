// An app's address is shown as a link only when it is one the database would accept (foundation 0010's
// app_address_problem): https:// to a site, or, on the laptop, http://localhost:<port> or http://127.0.0.1:<port>.
// Never javascript:, data: and the like, never plain http to a site, never a name before the site (user@), no spaces.
// The database is the lock (set_app_address refuses anything else); this only decides what is drawn as a link, so an
// address stored before 0010 (add_app checked none) is never a link unless it would pass today.
// Returns the address to link to, or null when it should be shown as plain text.
export function safeLink(address: string | null | undefined): string | null {
  if (!address) return null;
  const text = address.trim();
  if (text.length > 300 || /[\s\\@]/.test(text)) return null;
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  if (u.username || u.password) return null; // no credentials in a link
  if (u.protocol === 'https:') return u.hostname.includes('.') ? u.href : null;
  if (u.protocol === 'http:') return (u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port !== '' ? u.href : null;
  return null;
}

// May this person set this app's address? The platform owner, or the app's own App owner (their role KEY there is
// app_owner: my_account gives it, foundation 0010). A convenience for showing the field: the database decides.
export function mayEditAddress(isPlatformOwner: boolean, myRoleThere: string | null | undefined): boolean {
  return isPlatformOwner || myRoleThere === 'app_owner';
}
