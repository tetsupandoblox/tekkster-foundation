// The foundation's migration runner (spec §15.2). Applies db/migrations/*.sql in filename order, once each,
// recording them in foundation.applied_migrations, then writes foundation.installed through recordInstalledVersion
// (defined here; the deploy path in foundation-run.ts calls it too). Refuses to run at all if the fence fails. Every file runs with an empty search path, so an
// unqualified name fails instead of reaching an app's schema.
//
// mode 'commit' (the default): each file in its own transaction — applies completely or not at all. Refuses to
// start inside a transaction the caller already opened: its "commit" would save the caller's work too.
// mode 'caller': the caller already holds a transaction it will roll back (the rehearsal, the scratch
// tests); each file runs in a savepoint and nothing is committed here. The caller's search_path is put back
// afterwards.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { FOUNDATION_DIR } from './connect';
import { foundationFence } from './fence';
import { newerVersion } from '../version';

// SUNSET(leaving-supabase): the ledger revokes name Supabase's API roles anon and authenticated (register entry 6).
const LEDGER = `
  create schema if not exists foundation;
  revoke all on schema foundation from public, anon;
  create table if not exists foundation.applied_migrations (
    filename   text primary key,
    applied_at timestamptz not null default now());
  create table if not exists foundation.installed (
    only_row     boolean primary key default true check (only_row),
    version      text not null,
    installed_at timestamptz not null default now());
  revoke all on foundation.applied_migrations, foundation.installed from public, anon, authenticated;`;

// The version comparison lives in src/version.ts (pure), and is re-exported here for older imports.
export { newerVersion };

// Writes foundation.installed (only ever raising the version). Run inside a transaction the caller holds: the
// master path's step, and the deploy path's (stepped into foundation_owner, which owns the table after the handover).
export async function recordInstalledVersion(db: pg.Client, version: string): Promise<void> {
  const cur = (await db.query('select version from foundation.installed')).rows[0]?.version as string | undefined;
  if (!cur || newerVersion(version, cur))
    await db.query(`insert into foundation.installed (only_row, version) values (true, $1)
      on conflict (only_row) do update set version = excluded.version, installed_at = now()`, [version]);
}

export async function applyFoundationMigrations(
  db: pg.Client,
  opts: { version: string; dir?: string; mode?: 'commit' | 'caller'; upTo?: string },
): Promise<{ applied: string[]; already: string[] }> {
  const dir = opts.dir ?? FOUNDATION_DIR;
  const caller = opts.mode === 'caller';
  const fence = foundationFence(dir);
  if (fence.failures.length) throw new Error(`foundation fence: ${fence.failures.join('; ')}`);

  if (!caller) {
    const fresh = (await db.query('select transaction_timestamp() = statement_timestamp() as fresh')).rows[0].fresh;
    if (!fresh) throw new Error("applyFoundationMigrations was called inside an open transaction in 'commit' mode, which would commit it: use mode 'caller'");
  }
  const callerPath = caller ? ((await db.query("select current_setting('search_path') as p")).rows[0].p as string) : null;

  const step = async (sql: () => Promise<void>) => {
    await db.query(caller ? 'savepoint foundation_step' : 'begin');
    try {
      await db.query("set local search_path = ''");
      await sql();
      await db.query(caller ? 'release savepoint foundation_step' : 'commit');
    } catch (e) {
      await db.query(caller ? 'rollback to savepoint foundation_step' : 'rollback');
      throw e;
    }
  };

  await step(async () => { await db.query(LEDGER); });
  const done = new Set((await db.query('select filename from foundation.applied_migrations')).rows.map((r) => r.filename as string));
  const applied: string[] = [], already: string[] = [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  // upTo (rehearsals): apply only the files up to and including this one, so app and foundation migrations can
  // be interleaved exactly as on live. A partial run never records the version: the database isn't on it yet.
  if (opts.upTo && !files.includes(opts.upTo)) throw new Error(`upTo names no foundation migration: ${opts.upTo}`);
  const partial = !!opts.upTo && opts.upTo !== files[files.length - 1];
  for (const file of files) {
    if (opts.upTo && file > opts.upTo) break;
    if (done.has(file)) { already.push(file); continue; }
    try {
      await step(async () => {
        await db.query(readFileSync(join(dir, file), 'utf8'));
        await db.query('insert into foundation.applied_migrations (filename) values ($1)', [file]);
      });
    } catch (e) {
      throw new Error(`${file} failed and was rolled back: ${(e as Error).message}`);
    }
    applied.push(file);
  }
  if (!partial) await step(async () => { await recordInstalledVersion(db, opts.version); });
  if (callerPath !== null) await db.query("select set_config('search_path', $1, true)", [callerPath]);
  return { applied, already };
}
