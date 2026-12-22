// The door: who may go where. A pure function, so every case can be tested without a browser or a database.
// proxy.ts asks the foundation WHO the visitor is (signed in? on the guest list?) and passes the answer here.
// A convenience, not the lock: pages re-check, and the database's own rules are the real lock.
//
// Every route the door judges is listed here, so the route check (scripts/gate-check.ts) can prove none is missing:
//   public (anyone):                       /login  /auth/callback  /privacy
//   public, this exact address only:       /api/keepalive (the daily job; it guards itself with CRON_SECRET)
//   signed in only, guest or not:          /not-invited (guests are sent home)  /auth/signout
//   guests only:                           everything else, including / (Apps) and /account
//   guests who manage an app:              /people and /settings (anyone else is sent to /)

export const PUBLIC_PATHS = ['/login', '/auth/callback', '/privacy'] as const;

// Public at this exact address only: nothing below it is open.
// SUNSET(supabase-paid): the daily keep-awake job (docs/sunset-register.md).
export const EXACT_PUBLIC_PATHS = ['/api/keepalive'] as const;

// The routes behind the door. A new page must be added here; the route check goes red until it is.
export const DOOR_ROUTES = ['/', '/people', '/settings', '/account', '/log', '/not-invited', '/auth/signout'] as const;

// The manager pages: only for someone who manages at least one app (proxy.ts asks ostiarch_apps for these paths only).
export const MANAGER_PATHS = ['/people', '/settings'] as const;

export type DoorInput = { path: string; signedIn: boolean; isGuest: boolean; hasApps?: boolean };
export type DoorDecision = { action: 'allow' } | { action: 'redirect'; to: string };

const allow: DoorDecision = { action: 'allow' };
const to = (target: string): DoorDecision => ({ action: 'redirect', to: target });
// A path is under a listed path if it IS it or sits below it ("/login/x", never "/loginx").
const under = (path: string, p: string) => path === p || path.startsWith(p + '/');
// Is this path one of the manager pages, or below one? proxy.ts asks the database about apps only when it is.
export const isManagerPath = (path: string) => MANAGER_PATHS.some((p) => under(path, p));

export function decide({ path, signedIn, isGuest, hasApps }: DoorInput): DoorDecision {
  if (PUBLIC_PATHS.some((p) => under(path, p))) return allow;
  if ((EXACT_PUBLIC_PATHS as readonly string[]).includes(path)) return allow;
  if (!signedIn) return to('/login');
  if (under(path, '/auth/signout')) return allow; // anyone signed in may sign out
  if (!isGuest) return under(path, '/not-invited') ? allow : to('/not-invited');
  if (under(path, '/not-invited')) return to('/'); // a guest has no reason to be here
  if (isManagerPath(path) && !hasApps) return to('/'); // no apps to manage: back to Apps
  return allow;
}

// How a redirect is sent. A page address (GET/HEAD) is sent with the default 307. Anything else, such as a signed-out
// POST to /auth/signout, gets 303 so the browser follows it with a GET and never re-sends the POST to /login.
export const redirectStatus = (method: string): 303 | 307 => (method === 'GET' || method === 'HEAD' ? 307 : 303);
