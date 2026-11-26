// The foundation's migration runner (spec §15.2). Applies db/migrations/*.sql in filename order, once each,
// recording them in foundation.applied_migrations, then writes foundation.installed — which only this runner
// does. Refuses to run at all if the fence fails. Every file runs with an empty search path, so an
// unqualified name fails instead of reaching an app's schema.
//
// mode 'commit' (the default): each file in its own transaction — applies completely or not at all.
// mode 'caller': the caller already holds a transaction it will roll back (the rehearsal, the scratch
// tests); each file runs in a savepoint and nothing is committed here. In 'caller' mode the empty search_path
// stays set for the rest of the caller's transaction.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { FOUNDATION_DIR } from './connect';
import { foundationFence } from './fence';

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

// "0.10.1" > "0.9.3": compared as numbers, part by part.
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

export async function applyFoundationMigrations(
  db: pg.Client,
  opts: { version: string; dir?: string; mode?: 'commit' | 'caller' },
): Promise<{ applied: string[]; already: string[] }> {
  const dir = opts.dir ?? FOUNDATION_DIR;
  const caller = opts.mode === 'caller';
  const fence = foundationFence(dir);
  if (fence.failures.length) throw new Error(`foundation fence: ${fence.failures.join('; ')}`);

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
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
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
  await step(async () => {
    const cur = (await db.query('select version from foundation.installed')).rows[0]?.version as string | undefined;
    if (!cur || newerVersion(opts.version, cur))
      await db.query(`insert into foundation.installed (only_row, version) values (true, $1)
        on conflict (only_row) do update set version = excluded.version, installed_at = now()`, [opts.version]);
  });
  return { applied, already };
}
