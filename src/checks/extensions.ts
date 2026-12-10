// The extensions line (migration-safety design §4, §7; Task 11 fix round 1): the database's extensions (name,
// schema, owner, version) are the recorded ones. Catalog reads only.
//
// SUNSET(leaving-supabase): on Supabase, supautils creates, alters and drops its "privileged" extensions as its own superuser for ANY role (register entry 9).
// So a stolen deploy password can add an extension, move one into its own schema, or drop one (cascading into
// the objects that use it), and the database does not refuse. The gate refuses it in migrations (rules 7, 14–16);
// this line catches it, made any other way, on the next preflight. On a database we control, a login without
// CREATE on the database can't do any of this, and the line could go (or stay, as a cheap tripwire).
//
// What it is judged against:
//   - the live database: db/extensions.json, committed in the foundation (refresh after a deliberate change:
//     npm run db:extensions, docs/database.md);
//   - a scratch database: what that database had when this run opened it (openScratch remembers it). Scratch
//     holds nothing for good, so the run's own start is the only honest "recorded";
//   - or a list the caller passes (the login proof judges its login's view against the start of its run).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

export type Extension = { name: string; schema: string; owner: string; version: string };
export type RecordedExtensions = { list: Extension[]; source: string };

export const EXTENSIONS_SQL = `select e.extname as name, n.nspname as schema, pg_get_userbyid(e.extowner) as owner, e.extversion as version
  from pg_extension e join pg_namespace n on n.oid = e.extnamespace`;

const byName = (a: Extension, b: Extension) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export async function readExtensions(db: Pick<pg.Client, 'query'>): Promise<Extension[]> {
  return ((await db.query(EXTENSIONS_SQL)).rows as Extension[])
    .map((r) => ({ name: String(r.name), schema: String(r.schema), owner: String(r.owner), version: String(r.version) })).sort(byName);
}

// Exactly what the refresh command writes: one extension per line, sorted by name, so a change is a one-line diff.
export function serializeExtensions(list: Extension[]): string {
  const rows = [...list].sort(byName).map((e) => `  ${JSON.stringify({ name: e.name, schema: e.schema, owner: e.owner, version: e.version })}`);
  return `[\n${rows.join(',\n')}\n]\n`;
}

export function readRecordedExtensions(path: string): Extension[] {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const ok = Array.isArray(raw) && raw.every((e) => e && typeof e === 'object'
    && ['name', 'schema', 'owner', 'version'].every((k) => typeof (e as Record<string, unknown>)[k] === 'string'));
  if (!ok) throw new Error(`${path} must be a list of { name, schema, owner and version } (strings)`);
  return (raw as Extension[]).map(({ name, schema, owner, version }) => ({ name, schema, owner, version })).sort(byName);
}

export const RECORDED_EXTENSIONS_FILE = fileURLToPath(new URL('../../db/extensions.json', import.meta.url));
export const RECORDED_EXTENSIONS: Extension[] = readRecordedExtensions(RECORDED_EXTENSIONS_FILE);

// Scratch databases, with the extensions each had when openScratch opened it.
const scratchStart = new WeakMap<object, Extension[]>();
export function rememberScratchExtensions(db: object, list: Extension[]): void { scratchStart.set(db, list); }
export function recordedExtensionsFor(db: object): RecordedExtensions {
  const start = scratchStart.get(db);
  return start ? { list: start, source: "the scratch database's own list when this run opened it" } : { list: RECORDED_EXTENSIONS, source: 'db/extensions.json' };
}

// Every difference, in name order: added, missing, moved (schema), re-owned, re-versioned. One per change.
export function extensionDifferences(recorded: Extension[], actual: Extension[]): string[] {
  const was = new Map(recorded.map((e) => [e.name, e])), now = new Map(actual.map((e) => [e.name, e]));
  const out: string[] = [];
  for (const name of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const a = was.get(name), b = now.get(name);
    if (!a && b) out.push(`added ${name} (schema ${b.schema}, owner ${b.owner}, version ${b.version})`);
    else if (a && !b) out.push(`missing ${name} (was schema ${a.schema}, owner ${a.owner}, version ${a.version})`);
    else if (a && b) {
      if (a.schema !== b.schema) out.push(`moved ${name}: schema ${a.schema} → ${b.schema}`);
      if (a.owner !== b.owner) out.push(`re-owned ${name}: ${a.owner} → ${b.owner}`);
      if (a.version !== b.version) out.push(`re-versioned ${name}: ${a.version} → ${b.version}`);
    }
  }
  return out;
}

// What the line says after its differences (final review M2, ruling: still red either way, never silenced).
// Only new version numbers, nothing added, dropped, moved or re-owned: most likely Supabase updating its platform,
// so the line says so calmly and names the refresh. Anything else keeps the alarm.
export const VERSION_ONLY_ADVICE = 'only new version numbers, most likely a Supabase platform update: if nobody changed an extension, record the new list (in the foundation: npm run db:extensions -- ../VehicleComparo/.env.local, then release)';
export const EXTENSION_ALARM = 'if nobody changed an extension on purpose, stop and tell Boswell (design §5.9)';
export function extensionsAdvice(differences: string[]): string {
  if (differences.length === 0) return '';
  return differences.every((d) => d.startsWith('re-versioned ')) ? VERSION_ONLY_ADVICE : EXTENSION_ALARM;
}

// The line. Positive counts: no extension seen, or none recorded, is red (every Postgres database has plpgsql).
// What it cannot see (Task 11 review minor 4): an extension dropped and made again with the same schema, owner and
// version. What the drop took with it shows elsewhere (the objects that used it, other checks); design §5.9.
export function extensionsLine(recorded: Extension[], actual: Extension[], source: string): { label: string; ok: boolean } {
  const d = extensionDifferences(recorded, actual);
  return {
    label: `the database's extensions are the recorded ones (${actual.length} seen, ${recorded.length} recorded in ${source}${d.length ? `; ${d.join('; ')}; ${extensionsAdvice(d)}` : ''})`,
    ok: actual.length > 0 && recorded.length > 0 && d.length === 0,
  };
}
