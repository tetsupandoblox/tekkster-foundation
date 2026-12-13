// The scratch guard (spec §15.8; docs/scratch-database.md). Everything that writes to "the scratch
// database" opens it through openScratch, which refuses — throws — when the database looks LIVE, by
// either of two independent signs:
//   1. its contents: the guest list, or VehicleComparo's (ops), Palimpath's (palimpath_ops) or the
//      foundation's migration ledger;
//   2. its project: the same Supabase project ID as the app's live address, even if it looks empty. When a
//      live address is given and either address is in a shape projectRefOf can't read, it refuses rather than
//      skip this rule (scratchProjectProblem). With no live address given, rule 1 alone applies.
// Never prints the address.
import type pg from 'pg';
import { connectTo, envValue } from './connect';
import { readExtensions, rememberScratchExtensions } from '../checks/extensions';

export type ScratchFacts = { hasGuestList: boolean; hasAppLedger: boolean; projectRef: string | null; liveProjectRef: string | null };

// The reason to refuse, or null when it is safely the scratch database.
export function looksLive(f: ScratchFacts): string | null {
  if (f.projectRef && f.liveProjectRef && f.projectRef === f.liveProjectRef) return 'this address belongs to the live project';
  if (f.hasGuestList) return 'this database has the guest list';
  if (f.hasAppLedger) return "this database has a migration ledger (VehicleComparo's, Palimpath's or the foundation's)";
  return null;
}

// The Supabase project ID inside an API address (https://<ref>.supabase.co), a direct database address
// (db.<ref>.supabase.co) or a pooler address (user <login>.<ref>: master's postgres.<ref>, or a deploy login's
// line from db:roles new-password, such as foundation_deploy.<ref>).
// SUNSET(leaving-supabase): the project ref is read out of Supabase's address spellings (register entry 3).
export function projectRefOf(address: string): string | null {
  const m = address.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\b/i)
    ?? address.match(/^postgres(?:ql)?:\/\/[a-z_][a-z0-9_]*\.([a-z0-9]+)[:@]/i)
    ?? address.match(/@db\.([a-z0-9]+)\.supabase\.co\b/i);
  return m ? m[1].toLowerCase() : null;
}

// Before connecting: when there is a live address to compare, both addresses must name a readable project.
export function scratchProjectProblem(scratchUrl: string, liveUrl: string | undefined): string | null {
  if (!liveUrl) return null;
  if (!projectRefOf(scratchUrl) || !projectRefOf(liveUrl)) return "can't tell which Supabase project the scratch or live address belongs to";
  return null;
}

export async function openScratch(opts: { liveUrl?: string } = {}): Promise<pg.Client> {
  const url = envValue('SCRATCH_DATABASE_URL');
  const problem = scratchProjectProblem(url, opts.liveUrl);
  if (problem) throw new Error(`not opening the scratch database — stopping (${problem})`);
  const db = await connectTo(url);
  const r = (await db.query(`select
      (to_regclass('public.members') is not null or to_regclass('foundation.members') is not null) as guest_list,
      (to_regclass('ops.applied_migrations') is not null or to_regclass('palimpath_ops.applied_migrations') is not null
        or to_regclass('foundation.applied_migrations') is not null) as ledger`)).rows[0];
  const reason = looksLive({
    hasGuestList: r.guest_list, hasAppLedger: r.ledger,
    projectRef: projectRefOf(url), liveProjectRef: opts.liveUrl ? projectRefOf(opts.liveUrl) : null,
  });
  if (reason) { await db.end(); throw new Error(`this looks like the LIVE database — stopping (${reason})`); }
  // The extensions line judges a scratch database against what it had now, at the start of this run.
  rememberScratchExtensions(db, await readExtensions(db));
  return db;
}

// A made-up signed-in person, for checks inside a transaction that is ALWAYS rolled back (spec §15.6: no
// test accounts are added to the real sign-in system). Refuses any address that could be a real person's.
// Returns the made-up sign-in user ID.
// SUNSET(leaving-supabase): made-up sign-ins are rows in auth.users and auth.identities, Supabase's own tables (register entry 5).
export async function addMadeUpSignIn(db: pg.Client, email: string): Promise<string> {
  if (!/@(?:[\w-]+\.)*example\.(?:com|org|net)$|\.invalid$/i.test(email)) throw new Error('made-up sign-ins must use an example.com or .invalid address');
  const id = (await db.query(`insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1,
            '{"provider":"google","providers":["google"]}', '{}', now(), now()) returning id`, [email])).rows[0].id as string;
  await db.query(`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values ($1, $2, $3, 'google', now(), now(), now())`, ['made-up-' + id, id, JSON.stringify({ sub: 'made-up-' + id, email, email_verified: true })]);
  return id;
}

// For the LIVE runners (src/db/cli.ts, src/db/roles-cli.ts): the database address and the app's API address must name
// the same Supabase project, so a pasted-in wrong address can't send the foundation's changes somewhere else.
export function liveTargetProblem(dbUrl: string, apiUrl: string): string | null {
  const a = projectRefOf(dbUrl), b = projectRefOf(apiUrl);
  if (!a || !b) return "can't tell which Supabase project the addresses belong to";
  if (a !== b) return 'the database address and the app address name different projects';
  return null;
}
