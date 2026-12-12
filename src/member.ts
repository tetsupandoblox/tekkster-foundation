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

export type AccessLookup<M> = MemberLookup<M> & { canUse: boolean };

// memberFor, then: may this person use this app? Asked of the database (can_use, Ostiarch phase 1), never decided here.
// It never rejects: a throw from the member lookup resolves as nobody (signed out, not a member, cannot use).
// canUse is true only when can_use answers exactly true. It fails closed: any error (an rpc error, a thrown exception,
// an answer that is not a boolean) is false. Nothing is logged, because an error's text may hold an email. Someone
// signed out, or not on the guest list, can use nothing, so can_use isn't asked for them.
export async function accessFor<M>(supabase: SupabaseClient, app: string): Promise<AccessLookup<M>> {
  let who: MemberLookup<M>;
  try { who = await memberFor<M>(supabase); }
  catch { return { signedIn: false, email: null, member: null, canUse: false }; } // never rejects
  if (!who.signedIn || !who.member) return { ...who, canUse: false };
  let canUse = false;
  try {
    const { data, error } = await supabase.rpc('can_use', { app });
    canUse = !error && data === true;
  } catch { canUse = false; }
  return { ...who, canUse };
}
