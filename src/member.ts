// Look up the signed-in person's row on the ONE guest list, with the client it is given.
// Shared by each app's pages and its proxy.ts (moved here from the apps' lib/member-lookup.ts, foundation 0.1).
// No "server-only" here, because proxy.ts must import it. It holds no secrets and uses whatever
// (publishable-key) client it is handed.
//
// WHO you are is decided by the DATABASE — my_member(), which uses the address the sign-in provider
// verified — never by matching emails here, so the app and the database can't disagree. The email returned
// is the one the database checked (current_email()), so a "not invited" page can name the right address.
// A database error counts as "not a member": it fails closed. getClaims() verifies the sign-in token; never
// trust getSession() on the server.
//
// Generic over the app's own Member type: each app still says what a guest-list row looks like.
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeEmail } from './email';

export type MemberLookup<M> = { signedIn: boolean; email: string | null; member: M | null };

// SUNSET(leaving-supabase): reads the signed-in person from Supabase Auth claims (register entry 1).
export async function memberFor<M>(supabase: SupabaseClient): Promise<MemberLookup<M>> {
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return { signedIn: false, email: null, member: null };
  const { data: checked } = await supabase.rpc('current_email');
  const email = typeof checked === 'string' && checked ? normalizeEmail(checked) : null;
  const { data: rows } = await supabase.rpc('my_member');
  const row = Array.isArray(rows) ? rows[0] : null;
  return { signedIn: true, email, member: (row as M | undefined) ?? null };
}
