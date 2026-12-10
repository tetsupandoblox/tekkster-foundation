// How db:foundation (cli.ts) reaches the database (migration-safety design §5.6, Task 8).
// Two logins, one rule: the master account only until the foundation's ledger has fingerprints (live steps
// L1–L2); from then on the foundation's own limited login, foundation_deploy, from FOUNDATION_MIGRATE_DATABASE_URL.
// The decision (chooseFoundationLogin) is pure and tested. The deploy path reuses applyAppMigrations with
// FOUNDATION_POLICY, so the foundation's own files pass the same gate, the same fingerprints and the same
// per-file step into foundation_owner as every app's. Never prints an address: errors go through describeDbError.
import type pg from 'pg';
import { applyAppMigrations } from './app-migrate';
import { FOUNDATION_DIR, connectTo, describeDbError, envValue } from './connect';
import { FOUNDATION_POLICY } from './fence';
import { recordInstalledVersion } from './migrate';
import { migrationFiles } from './run';

export const MASTER_VAR = 'SUPABASE_DB_URL';
export const DEPLOY_VAR = 'FOUNDATION_MIGRATE_DATABASE_URL';
export const FOUNDATION_LEDGER = 'foundation.applied_migrations';

// What the ledger looks like. 'fingerprinted' = it has the fingerprint column and every row has one (L4 done);
// 'not-yet' = no column, no ledger, or rows still without one; 'unknown' = couldn't look (no master address).
export type LedgerState = 'fingerprinted' | 'not-yet' | 'unknown';
export type LoginChoice = { use: 'master' | 'deploy'; variable: string } | { refuse: string };

export function chooseFoundationLogin(state: LedgerState, set: { master: boolean; deploy: boolean }): LoginChoice {
  if (state === 'not-yet') {
    if (set.master) return { use: 'master', variable: MASTER_VAR };
    return { refuse: `the foundation's ledger has no fingerprints yet, so this run needs the master address, and ${MASTER_VAR} is not set` };
  }
  // 'fingerprinted', or 'unknown' with no master to look through: the limited login, never the master.
  if (set.deploy) return { use: 'deploy', variable: DEPLOY_VAR };
  return { refuse: state === 'fingerprinted'
    ? `the foundation's ledger has fingerprints, so this run uses the foundation's own login: set ${DEPLOY_VAR} (the master address is no longer used here)`
    : `neither ${DEPLOY_VAR} nor ${MASTER_VAR} is set: nothing to log in with` };
}

// Read-only, as master: has the foundation's ledger got fingerprints on every row? After the handover master can
// no longer read the ledger (not even to look it up by name), so a refused read is retried stepped into
// foundation_owner (set true is granted to master by db:roles setup). Every query is inside the guarded path: a
// role that can't look at all gives 'unknown' (never a raw error), and `note` is told why, through describeDbError.
// An empty ledger that has the column is 'fingerprinted' (setup ran; there is nothing unfingerprinted). Never writes.
export async function ledgerFingerprintState(db: pg.Client, note: (why: string) => void = () => {}): Promise<LedgerState> {
  const look = async (asOwner: boolean): Promise<number | null> => {
    await db.query('begin read only');
    try {
      if (asOwner) await db.query('set local role foundation_owner');
      const has = (await db.query(`select exists (select 1 from pg_attribute where attrelid = to_regclass($1) and attname = 'fingerprint' and not attisdropped) as c`, [FOUNDATION_LEDGER])).rows[0].c;
      if (!has) return null;
      return (await db.query(`select count(*) filter (where fingerprint is null)::int as missing from ${FOUNDATION_LEDGER}`)).rows[0].missing as number;
    } finally { await db.query('rollback').catch(() => {}); }
  };
  let missing: number | null;
  try { missing = await look(false); }
  catch { try { missing = await look(true); } catch (e) { note(`couldn't read the foundation's ledger: ${describeDbError(e)}`); return 'unknown'; } }
  if (missing === null) return 'not-yet';
  return missing === 0 ? 'fingerprinted' : 'not-yet';
}

// The deploy path: the foundation's files through the one runner, then foundation.installed (as foundation_owner,
// in its own small transaction, only when every file is applied). Refuses a master address before connecting.
export async function applyFoundationAsDeploy(opts: { version: string; until?: string; dir?: string; urlVar?: string; connect?: (url: string) => Promise<pg.Client> }):
    Promise<{ applied: string[]; already: string[]; recorded: boolean }> {
  const dir = opts.dir ?? FOUNDATION_DIR;
  const urlVar = opts.urlVar ?? DEPLOY_VAR;
  const r = await applyAppMigrations({ dir, policy: FOUNDATION_POLICY, owner: 'foundation', ledger: FOUNDATION_LEDGER, urlVar, until: opts.until, connect: opts.connect });
  const files = migrationFiles(dir);
  if (opts.until && opts.until !== files[files.length - 1]) return { ...r, recorded: false };   // a partial run never records the version
  const db = await (opts.connect ?? connectTo)(envValue(urlVar));
  try {
    await db.query('begin');
    try {
      await db.query('set local role foundation_owner');
      await db.query("set local search_path = ''");
      await recordInstalledVersion(db, opts.version);
      await db.query('commit');
    } catch (e) { await db.query('rollback').catch(() => {}); throw e; }
  } finally { await db.end(); }
  return { ...r, recorded: true };
}
