// One gate for every app's migrations (migration-safety design §5.4; first written as the foundation's own
// fence, spec §15.2). Every app shares one database, so each owner's migrations may change only what that owner
// owns: its policy says which schemas (own), which named public objects (publicNames), and, for VehicleComparo
// until step 6, any public name except the foundation's (ownsPublic). Read statically, before anything is
// applied; the runner refuses to run at all if this fails. The database's own lock (each app's limited login)
// is the second line.
//
// What it reads: object statements (create / alter / drop of every object kind), indexes, triggers, policies
// and rules by the table they sit on, comments and security labels, refresh / lock / cluster / reindex, grants and
// revokes, and data changes (insert / update / delete / truncate / merge / copy ... from) — wherever they appear,
// function and DO bodies included. Bodies must be $tag$ … $tag$ (a 'string' body is refused: it isn't read as SQL). Every owner is
// refused: extensions and roles (set up by hand), role membership grants, stepping into another role (the runner
// owns that bracket), a security definer function without set search_path = '', and any control character but tab,
// newline and a carriage return before a newline (rule 20). For an app, also: every function and procedure it creates
// has set search_path = '' (rule 19), and it never names a foundation doorway that writes (rule 18). A schema the policy only
// reads (a foreign key target, a function it calls, a type) is never the target of a change. And no other schema
// may be named at all (rule 13): every schema a file names is its own, in its reads, or pg_catalog.
//
// No data change outside the owner's schemas is ever allowed, for any policy. (Leaving deletes sign-in records
// through the master-owned chokepoint, §5.7; the foundation's 0001–0005, which did it directly, were applied before
// the gate: db/migrations/before-the-gate.json fingerprints them.) A DO block has exactly one allowed shape (rule
// 10). SQL run from a string is refused outright (rules 14–16): every EXECUTE, the built-in functions that run a
// query given as text, and bodies in any language but sql and plpgsql. Why the gate and not only the database's
// lock (the login proof, 10 Dec 2026): on Supabase, supautils carries out create / alter / drop of its "privileged"
// extensions as its own superuser for any role, so an extension statement built at run time would not be refused
// by the database. The migration-safety check's extensions line catches one made any other way (a stolen deploy
// password) on the next preflight (design §4).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The public doorways 0007 adds (Ostiarch design §6.3): "may the signed-in person do this in this app?". Listed apart so
// a rehearsal of a database from before 0007 (the L3 handover, run on 0006) can leave out names it can't have yet.
export const DOORWAYS_0007 = ['can', 'can_use'];
// The public doorway 0008 adds (Ostiarch design §6.5): the one change path, request_change. Listed apart for the same
// reason: a rehearsal of a database from before 0008 leaves it out.
export const DOORWAYS_0008 = ['request_change'];
// The public doorways 0009 adds (Ostiarch design §5.2, §5.3, §5.6, §5.7): Ostiarch's reads, each answering only what the
// signed-in person may see. Listed apart for the same reason: a rehearsal of a database from before 0009 leaves them out.
export const DOORWAYS_0009 = ['ostiarch_grid', 'ostiarch_apps', 'ostiarch_app_roles', 'ostiarch_log', 'my_account', 'log_check'];
// The public doorway 0011 adds (foundation 0.8.1): ostiarch_requests, the Admin requests the signed-in person could decide.
// (0010 adds none.) Listed apart for the same reason: a rehearsal of a database from before 0011 leaves it out.
export const DOORWAYS_0011 = ['ostiarch_requests'];
// The public names that are compatibility wrappers for the foundation (§15.4), and its public doorways.
export const PUBLIC_WRAPPERS = ['members', 'current_email', 'my_member', 'member_directory', 'hook_before_user_created', 'leave_guest_list', ...DOORWAYS_0007, ...DOORWAYS_0008, ...DOORWAYS_0009, ...DOORWAYS_0011];
// The foundation doorways that write (rule 18): request_change (the one change path), leave_guest_list (a person leaving)
// and hook_before_user_created (the sign-in hook). Only the foundation's own migrations name them: an app's never does,
// in any spelling. The doorways that only read (can, can_use, my_member, …) stay open to every app.
export const WRITE_DOORWAYS = ['request_change', 'leave_guest_list', 'hook_before_user_created'];
// The guest-list rules VehicleComparo wrote, which the foundation adopts as they are (design §5.3).
export const ADOPTED_PUBLIC = ['check_one_owner', 'guard_members', 'transfer_ownership', 'is_member', 'can_administer', 'can_manage_admins'];
// The system schemas every owner may name as a reference, with no policy saying so (rule 13). Only pg_catalog:
// Postgres's own built-in functions, types and casts (pg_catalog.now(), pg_catalog.text), which every login can use
// and which nobody's migration can change. Nothing else is here on purpose: auth, extensions, storage and
// information_schema belong to someone (Supabase, or the database itself), so an owner that needs one says so in
// its own reads, where a reviewer sees it.
export const SYSTEM_SCHEMAS = ['pg_catalog'];
// Schemas owned by master (postgres), outside every owner's migrations: the sign-in chokepoints (design §5.7).
// SUNSET(leaving-supabase): these schemas belong to the role named postgres (register entry 4).
export const MASTER_OWNED_SCHEMAS = ['foundation_signin'];

export interface MigrationPolicy {
  own: string[];               // schemas this owner may change, e.g. ['palimpath', 'palimpath_ops']
  publicNames?: string[];      // named public objects it may change
  ownsPublic?: boolean;        // VehicleComparo until step 6: may create in public, except the foundation's public names
  reads: string[];             // schemas it may name only as a reference (FK target, function call, type); rule 13
  beforeTheGate?: { file: string; sha256: string }[];   // skipped only while bytes match
}

// The foundation's 0001–0005 were applied before the gate existed: skipped while their bytes match (design §5.4).
export const FOUNDATION_POLICY: MigrationPolicy = {
  // reads foundation_signin: since 0006, foundation.current_email() and foundation.forget_sign_in() call the
  // master-owned sign-in chokepoints (§5.7), the only references the foundation makes outside its own schema.
  own: ['foundation'], publicNames: [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC], reads: ['foundation_signin'],
  beforeTheGate: readBeforeTheGate(fileURLToPath(new URL('../../db/migrations/before-the-gate.json', import.meta.url))),
};
const FOUNDATION_PUBLIC_NAMES = new Set([...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC]);

// Schemas no app's policy may own or read (final review M5): one line in an app's policy (own: ['foundation']) would
// otherwise switch the gate off for the foundation's schema. public is owned only through ownsPublic / publicNames
// (and needs no read: rule 13 always allows naming it). The foundation's own policy (this very object, not a copy)
// is the only one that owns foundation and reads foundation_signin. An app may read foundation: its published
// functions and the guest list's member ID are what the apps are meant to reference.
// Supabase's own schemas (final re-review N7): auth, storage, extensions, realtime, graphql, graphql_public, vault and
// pgbouncer are on scratch and on live (read 10 Dec 2026); the rest are made by Supabase features or older projects
// (supabase_* by any of them, pgsodium and pgsodium_masks by its encryption add-on, _realtime and _analytics by its
// services, net, cron and pgtle by extensions it installs, pgmq and pgmq_public by its Queues feature).
// SUNSET(leaving-supabase): auth, storage, extensions, realtime, _realtime, _analytics, graphql, vault, pgbouncer, supabase_*, pgsodium*, net, cron, pgtle, pgmq and pgmq_public are Supabase's own schemas (register entry 4).
export const RESERVED_SCHEMAS = ['public', 'auth', 'storage', 'extensions', 'foundation', 'foundation_signin', 'information_schema',
  'realtime', '_realtime', '_analytics', 'graphql', 'graphql_public', 'vault', 'pgbouncer', 'supabase_functions', 'supabase_migrations',
  'pgsodium', 'pgsodium_masks', 'net', 'cron', 'pgtle', 'pgmq', 'pgmq_public'];
const RESERVED_PREFIXES = ['pg_', 'supabase_'];
const isReserved = (schema: string) => RESERVED_SCHEMAS.includes(schema) || RESERVED_PREFIXES.some((p) => schema.startsWith(p));

// What the ownership map (db/roles/ownership.ts) can tell the gate (final re-review N7): which owner each app schema
// belongs to, and whose policy this is. Passed in, not imported: the map itself reads this file's public names.
export interface PolicyContext { owner?: string; schemasByOwner?: Record<string, string[]> }

export function policyProblems(policy: MigrationPolicy, ctx: PolicyContext = {}): string[] {
  const out: string[] = [];
  const isFoundation = policy === FOUNDATION_POLICY;
  for (const raw of policy.own) {
    const s = raw.toLowerCase();
    if (isFoundation && s === 'foundation') continue;
    if (s === 'public') out.push('policy: own lists public; an app owns public objects only through ownsPublic or publicNames');
    else if (s === 'foundation') out.push("policy: own lists foundation; only the foundation's own policy (FOUNDATION_POLICY itself) owns it");
    else if (isReserved(s)) out.push(`policy: own lists ${s}, a schema no app may own (it is master's, Supabase's or Postgres's own)`);
  }
  for (const raw of policy.reads) {
    const s = raw.toLowerCase();
    if (s === 'foundation' || (isFoundation && s === 'foundation_signin')) continue;
    if (s === 'public') out.push('policy: reads lists public; public needs no read (every file may name it, and changing it is judged by ownsPublic)');
    else if (isReserved(s)) out.push(`policy: reads lists ${s}, a schema no app may read in a migration (the sign-in records are read only through the foundation)`);
  }
  // One app's policy naming another app's own schema. The database lock would refuse it too (no owner has rights in
  // another's schemas): this says it in plain words before anything is tried. Schemas the map doesn't list are
  // judged by the rules above only.
  if (ctx.schemasByOwner) {
    const ownerOf = (schema: string) => Object.entries(ctx.schemasByOwner!).find(([, list]) => list.map((x) => x.toLowerCase()).includes(schema))?.[0];
    const owned = new Map<string, string[]>();
    for (const raw of policy.own) { const s = raw.toLowerCase(), o = ownerOf(s); if (o) owned.set(o, [...(owned.get(o) ?? []), s]); }
    let whose = ctx.owner;
    if (whose === undefined) {
      if (owned.size > 1) out.push(`policy: own lists more than one owner's schemas (${[...owned].map(([o, l]) => `${o}: ${l.join(', ')}`).join('; ')}), and each app owns only its own (db/roles/ownership.ts)`);
      else whose = [...owned.keys()][0];
    } else {
      for (const [o, list] of owned) if (o !== whose) for (const s of list) out.push(`policy: own lists ${s}, which is ${o}'s schema (db/roles/ownership.ts), not ${whose}'s`);
    }
    if (whose !== undefined) for (const raw of policy.reads) {
      const s = raw.toLowerCase(), o = ownerOf(s);
      if (o && o !== whose && o !== 'foundation') out.push(`policy: reads lists ${s}, ${o}'s own schema: one app never reads another's (db/roles/ownership.ts)`);
    }
  }
  return out;
}

// Characters that continue an unquoted name (so "x$a$" is one name, not the start of a $a$ body).
const NAME_CHAR = /[A-Za-z0-9_$\u0080-\uffff]/;
// If a quoted token starts at i, its kind and where it ends: a 'string' (E'...' reads backslash escapes), a
// "quoted name" ("" is a quote inside it), or a $tag$ body $tag$ (inner is the body, without its tags).
function quotedAt(sql: string, i: number): { kind: 'string' | 'name' | 'dollar'; end: number; tag?: string; inner?: [number, number] } | null {
  const ch = sql[i];
  if (ch === "'" || ch === '"') {
    const backslashes = ch === "'" && /[eE]/.test(sql[i - 1] ?? '') && !NAME_CHAR.test(sql[i - 2] ?? '');
    let j = i + 1;
    while (j < sql.length) {
      if (backslashes && sql[j] === '\\') { j += 2; continue; }
      if (sql[j] === ch) { if (sql[j + 1] === ch) { j += 2; continue; } return { kind: ch === "'" ? 'string' : 'name', end: j + 1 }; }
      j++;
    }
    return { kind: ch === "'" ? 'string' : 'name', end: sql.length };
  }
  if (ch === '$' && !NAME_CHAR.test(sql[i - 1] ?? '')) {
    const tag = sql.slice(i).match(/^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/);
    if (tag) {
      const close = sql.indexOf(tag[0], i + tag[0].length);
      return { kind: 'dollar', tag: tag[0], end: close === -1 ? sql.length : close + tag[0].length, inner: [i + tag[0].length, close === -1 ? sql.length : close] };
    }
  }
  return null;
}

// Reads SQL the way Postgres does: strings, quoted names and $tag$ bodies are tokens, and comment markers inside
// them are not comments. Removes -- and /* */ comments (nested, as Postgres reads them; a block comment becomes a
// space, so DELETE/**/FROM reads as DELETE FROM). A $tag$ body is read the same way, as the SQL it usually is.
// With maskNames, a quoted name keeps its quotes but every character other than a letter, digit or _ becomes _,
// so no ";", " on ", "." or "--" inside a name can be mistaken for SQL.
function readSql(sql: string, maskNames: boolean): string {
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const q = quotedAt(sql, i);
    if (q) {
      if (q.kind === 'dollar') out += q.tag + readSql(sql.slice(q.inner![0], q.inner![1]), maskNames) + (q.inner![1] < sql.length ? q.tag : '');
      else if (q.kind === 'name' && maskNames) out += '"' + sql.slice(i + 1, q.end - 1).replace(/[^A-Za-z0-9_]/g, '_') + '"';
      else out += sql.slice(i, q.end);
      i = q.end - 1;
    } else if (ch === '-' && sql[i + 1] === '-') {
      // A -- comment ends at a newline or a carriage return, as Postgres reads it.
      while (i < sql.length && sql[i] !== '\n' && sql[i] !== '\r') i++;
      out += '\n';
    } else if (ch === '/' && sql[i + 1] === '*') {
      let depth = 1;
      for (i += 2; i < sql.length && depth > 0; i++) {
        if (sql[i] === '/' && sql[i + 1] === '*') { depth++; i++; }
        else if (sql[i] === '*' && sql[i + 1] === '/') { depth--; i++; }
      }
      i--;
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

// Removes -- and /* */ comments, but never inside a 'string', a "quoted name" or a $tag$ body (so
// "select '--'; …" or "select $$--$$; …" can't hide what follows).
export function stripComments(sql: string): string {
  return readSql(sql, false);
}

// The same SQL with every string's contents blanked to spaces (same length, so positions still line up), for
// checks that must not fire on text that only looks like SQL: 'things to do ', 'known as ', 'U&"x"'.
function blankStrings(sql: string): string {
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const q = quotedAt(sql, i);
    if (!q) { out += sql[i]; continue; }
    const text = sql.slice(i, q.end);
    if (q.kind === 'string') out += "'" + ' '.repeat(Math.max(0, text.length - 2)) + (text.length > 1 ? "'" : '');
    else if (q.kind === 'dollar') out += q.tag + blankStrings(sql.slice(q.inner![0], q.inner![1])) + text.slice(q.inner![1] - i);
    else out += text;
    i = q.end - 1;
  }
  return out;
}

// Is position `at` inside a "quoted name"? (Names are masked to letters, digits and _, so "do" may be one.)
function insideQuotedName(code: string, at: number): boolean {
  for (let i = 0; i < at; i++) {
    const q = quotedAt(code, i);
    if (!q) continue;
    if (q.kind === 'dollar') { i += q.tag!.length - 1; continue; } // a body is read as SQL: step inside it
    if (q.end > at) return q.kind === 'name';
    i = q.end - 1;
  }
  return false;
}

// After "do": [language <bare word | "quoted name">] $tag$ … $tag$ [language <…>, if not given before], then ';'
// or the end of the text. Strings are blanked in `code`, but their quotes remain, so any string token is refused.
function isAllowedDoShape(code: string, from: number): boolean {
  let i = from, language = false;
  const space = () => { while (i < code.length && /\s/.test(code[i])) i++; };
  const languageClause = () => {
    const m = code.slice(i).match(/^language\s+(?:"\w*"|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)/i);
    if (!m || language) return false;
    language = true; i += m[0].length; space(); return true;
  };
  space();
  languageClause();
  const body = /\s/.test(code[i - 1] ?? '') || i === from ? quotedAt(code, i) : null;
  if (!body || body.kind !== 'dollar') return false;
  i = body.end; space();
  if (/^language\b/i.test(code.slice(i)) && !languageClause()) return false;
  return i >= code.length || code[i] === ';';
}

// The top-level statements of code (comments gone, strings blanked, names masked), each $…$ body replaced by a
// space, split at every ; outside a body. Used to see what a statement starts with (rule 12's top-level end).
function topLevelStatements(code: string): string[] {
  let out = '';
  for (let i = 0; i < code.length; i++) {
    const q = quotedAt(code, i);
    if (!q) { out += code[i]; continue; }
    out += q.kind === 'dollar' ? ' ' : code.slice(i, q.end);
    i = q.end - 1;
  }
  return out.split(';');
}

// The same SQL with every $tag$ delimiter (opening and closing, at every depth) turned to spaces, so a $ left
// behind is only ever part of a name.
function blankDollarTags(sql: string): string {
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const q = quotedAt(sql, i);
    if (!q) { out += sql[i]; continue; }
    if (q.kind === 'dollar') {
      const closed = q.inner![1] < sql.length;
      out += ' '.repeat(q.tag!.length) + blankDollarTags(sql.slice(q.inner![0], q.inner![1])) + (closed ? ' '.repeat(q.tag!.length) : '');
    } else out += sql.slice(i, q.end);
    i = q.end - 1;
  }
  return out;
}

// Reads a before-the-gate.json manifest: [{ "file": "0001_x.sql", "sha256": "<64 hex>" }]. [] when absent.
export function readBeforeTheGate(path: string): { file: string; sha256: string }[] {
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const entries: unknown = JSON.parse(text);
  const ok = Array.isArray(entries) && entries.every((e) =>
    e && typeof e === 'object' && typeof e.file === 'string' && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(e.sha256));
  if (!ok) throw new Error(`before-the-gate manifest ${path} must be a list of { "file": "...", "sha256": "<64 hex>" }`);
  return (entries as { file: string; sha256: string }[]).map(({ file, sha256 }) => ({ file, sha256: sha256.toLowerCase() }));
}

const unquote = (name: string) => name.replace(/"/g, '').replace(/\s+/g, '').toLowerCase();
const isPublicQualified = (name: string) => /^"?public"?\s*\./i.test(name);
const isFoundationPublicName = (name: string) => {
  const n = unquote(name);
  return n.startsWith('public.') && FOUNDATION_PUBLIC_NAMES.has(n.slice('public.'.length).split('(')[0]);
};

// Object kinds judged by their own name. (Longer spellings first: "materialized view" before "view".)
const OBJECT_KINDS = 'table|function|procedure|routine|materialized\\s+view|view|type|domain|aggregate|sequence|schema|event\\s+trigger|publication|subscription|server|foreign\\s+table|statistics|collation|conversion|operator\\s+class|operator\\s+family|operator|text\\s+search\\s+(?:parser|dictionary|configuration|template)';
// What may stand between create and the kind: "or replace", "global temp", "unlogged", "recursive", "unique".
const CREATE_PREFIX = '(?:or\\s+replace\\s+)?(?:(?:global|local)\\s+)?(?:(?:temp|temporary|unlogged)\\s+)?(?:recursive\\s+)?(?:unique\\s+)?';
const NAME = '((?:"[^"]+"|\\w+)(?:\\s*\\.\\s*(?:"[^"]+"|\\w+))?)';
// Every name in a comma list ("drop table a, b", "truncate a, only b", "drop function f(int, text), g()"):
// argument lists are removed first, so their commas don't split it.
function namesInList(list: string): string[] {
  let s = list, before;
  do { before = s; s = s.replace(/\([^()]*\)/g, ' '); } while (s !== before);
  return s.split(',').map((item) => item.trim().replace(/^only\s+/i, '').match(new RegExp(`^${NAME}`))?.[1]).filter((n): n is string => !!n);
}
// Transaction control in every spelling Postgres reads (rule 12). commit/rollback cover "commit prepared",
// "commit and chain", "rollback to [savepoint]" and "rollback prepared".
const TRANSACTION_CONTROL = new RegExp(
  '(?<!\\.\\s*)(?<!\\bon\\s+)\\b(commit|rollback|abort|savepoint|release|start\\s+transaction|prepare\\s+transaction|'
  + 'begin\\s+(?:transaction|work|isolation|read|not|deferrable)|end\\s+(?:transaction|work))\\b', 'gi');
// Global settings a migration may never change: each is the setting, quoted or not.
const setting = (name: string) => `(?:"${name}"|\\b${name}\\b)`;
// search_path set to exactly '' and nothing after it ('', public and '''' are not empty).
const EMPTY_PATH = `\\s*(?:=|to)\\s*''(?!\\s*[,'])`;
// Words that follow "update" without naming a table: "do update set", "for update of", "for update nowait",
// "for update skip locked", a trigger's timing ("before update on t", "or update on t"), and a policy's command
// ("for update to role", "for update using (…)", "for update with check (…)"). Only when unquoted: "to" is a name.
const SQL_WORDS_AFTER_UPDATE = new Set(['set', 'of', 'nowait', 'skip', 'on', 'or', 'to', 'using', 'with']);
// An update's own set clause ("update t set role = …", "do update set role = …") names a column, not SET ROLE.
const UPDATE_SET_BEFORE = new RegExp(`(?:\\bupdate\\s+(?:only\\s+)?${NAME}(?:\\s+(?:as\\s+)?\\w+)?|\\bdo\\s+update)\\s*$`, 'i');
// The statement that starts at `at`, up to its ending ';', reading past strings, quoted names and $tag$ bodies.
// The bodies are left out, so a function's attributes (security definer, set search_path) are read from its
// header only.
function statementHeader(sql: string, at: number): string {
  let out = '';
  for (let i = at; i < sql.length; i++) {
    if (sql[i] === ';') break;
    const q = quotedAt(sql, i);
    if (q) { out += q.kind === 'dollar' ? ' ' : sql.slice(i, q.end); i = q.end - 1; continue; }
    out += sql[i];
  }
  return out;
}

// Rule 13's reader. Tokens of code that has been through readSql (comments gone, names masked), blankStrings and
// blankDollarTags: so a body is plain SQL, a string is quotes around spaces, and a "quoted name" holds only letters,
// digits and _. Same length as sql, so a string token's original text is sql.slice(start, end).
type Tok = { t: string; kind: 'word' | 'name' | 'string' | 'num' | 'punct'; start: number; end: number };
function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    const q = quotedAt(text, i);
    if (q && q.kind !== 'dollar') { out.push({ t: text.slice(i, q.end), kind: q.kind, start: i, end: q.end }); i = q.end; continue; }
    if (/[A-Za-z_\u0080-￿]/.test(ch)) {
      let j = i + 1; while (j < text.length && NAME_CHAR.test(text[j])) j++;
      out.push({ t: text.slice(i, j), kind: 'word', start: i, end: j }); i = j; continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1; while (j < text.length && /[0-9.eE]/.test(text[j])) j++;
      out.push({ t: text.slice(i, j), kind: 'num', start: i, end: j }); i = j; continue;
    }
    const two = text.slice(i, i + 2) === '::' ? '::' : ch;
    out.push({ t: two, kind: 'punct', start: i, end: i + two.length }); i += two.length;
  }
  return out;
}
const isIdent = (k?: Tok) => !!k && (k.kind === 'word' || k.kind === 'name');
const lower = (k?: Tok) => (k && isIdent(k) ? unquote(k.t) : '');
// After these words a qualified name is always an object (a table, view, function, type or sequence), never a
// column: so a qualifier that is not a declared schema is refused even if the same word is also used as a column.
const OBJECT_BEFORE = new Set(['from', 'join', 'into', 'update', 'table', 'only', 'lateral', 'references', 'using',
  'returns', 'setof', 'of', 'type', 'domain', 'sequence', 'view', 'function', 'procedure', 'routine', 'index',
  'exists', 'inherits', 'aggregate']);
// "from" that is not a from clause: extract(x from …), substring(… from …), trim(… from …), overlay, and
// "is distinct from".
const FROM_IN_CALL = new Set(['extract', 'substring', 'trim', 'overlay', 'position']);
// The words that end a from clause (and from / join / using, which start one): a comma inside a from clause
// separates tables, elsewhere it separates expressions. "as", "on", "and", "lateral" and the join words stay inside it.
const CLAUSE_WORDS = new Set(['select', 'from', 'join', 'using', 'where', 'group', 'order', 'having', 'limit', 'offset',
  'fetch', 'window', 'union', 'intersect', 'except', 'returning', 'values', 'set', 'into', 'with', 'begin', 'declare',
  'perform', 'return', 'if', 'loop', 'then', 'else', 'when', 'do', 'for']);
// The row a trigger or "on conflict" is writing: never a schema (and no migration may create a schema of that name).
const ROW_RECORDS = new Set(['new', 'old', 'excluded']);
// Functions whose string argument is an object name, and the reg* casts that read a string as one.
const NAME_IN_STRING_CALLS = new Set(['nextval', 'currval', 'setval', 'to_regclass', 'to_regproc', 'to_regprocedure',
  'to_regtype', 'to_regnamespace', 'to_regoper', 'to_regoperator', 'to_regcollation']);
// The object-identifier types, which read a string as an object name in every spelling: 's.t'::regclass,
// cast('s.t' as regclass) and the typed literal regclass 's.t' (each also as pg_catalog.regclass).
const REG_TYPES = new Set(['regclass', 'regcollation', 'regconfig', 'regdictionary', 'regnamespace', 'regoper', 'regoperator',
  'regproc', 'regprocedure', 'regrole', 'regtype']);

// Every schema-qualified object a file names, as [schema, shown name]: (a) a dotted name in the SQL, including
// bodies, quoted and spaced; (b) a name inside a string that Postgres reads as an object name ('s.t'::regclass,
// cast('s.t' as regclass), regclass 's.t', nextval('s.seq')). A two-part a.b is ambiguous (schema.object, or table-or-alias.column): it counts as a
// schema reference when it can only be an object (after from/join/references/::…, before ( or %, in a from
// list, or with three parts), and otherwise unless its first part is a name the file itself binds (an alias, a
// table's own name, a CTE, a variable). The row records new, old and excluded are never schemas.
function schemaReferences(sql: string, code: string): [string, string][] {
  const toks = tokens(blankDollarTags(code));
  const bound = new Set<string>(), refs: [string, string][] = [];
  const firsts = new Set<number>();
  for (let i = 0; i < toks.length; i++) {
    if (!isIdent(toks[i])) continue;
    const startsChain = toks[i + 1]?.t === '.' && toks[i - 1]?.t !== '.';
    if (startsChain) firsts.add(i); else bound.add(lower(toks[i]));
  }
  const calls: string[] = [];             // per open parenthesis, the word before it ('' if none)
  const clause: string[] = [''];          // per depth, the last clause word seen
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i];
    if (k.t === '(') { calls.push(lower(toks[i - 1])); clause.push(''); continue; }
    if (k.t === ')') { calls.pop(); if (clause.length > 1) clause.pop(); continue; }
    if (k.t === ';') { clause[clause.length - 1] = ''; continue; }
    if (k.kind === 'word' && CLAUSE_WORDS.has(lower(k)) && toks[i - 1]?.t !== '.') clause[clause.length - 1] = lower(k);
    // (b) names inside strings
    if (k.kind === 'string') {
      const prev = toks[i - 1], before = toks[i - 2];
      // A reg* type starting at token j (optionally pg_catalog.reg*); and one ending just before the string.
      const regAfter = (j: number) => REG_TYPES.has(lower(toks[j])) && toks[j + 1]?.t !== '.'
        || (lower(toks[j]) === 'pg_catalog' && toks[j + 1]?.t === '.' && REG_TYPES.has(lower(toks[j + 2])));
      const regBefore = isIdent(prev) && REG_TYPES.has(lower(prev))
        && (before?.t !== '.' || lower(toks[i - 3]) === 'pg_catalog');
      const asName = (toks[i + 1]?.t === '::' && regAfter(i + 2))
        || (lower(toks[i + 1]) === 'as' && calls[calls.length - 1] === 'cast' && prev?.t === '(' && regAfter(i + 2))
        || regBefore
        || (prev?.t === '(' && NAME_IN_STRING_CALLS.has(lower(before)));
      const m = asName ? sql.slice(k.start + 1, k.end - 1).match(/^\s*("(?:[^"]|"")+"|[^\s."(]+)\s*\.\s*("(?:[^"]|"")+"|[^\s."(]+)/) : null;
      if (m) refs.push([unquote(m[1]), `${unquote(m[1])}.${unquote(m[2])}`]);
      continue;
    }
    if (!firsts.has(i)) continue;
    // (a) a dotted name: a.b or a.b.c (a.b.* too)
    const parts = [k];
    let j = i;
    while (toks[j + 1]?.t === '.' && (isIdent(toks[j + 2]) || toks[j + 2]?.t === '*')) { parts.push(toks[j + 2]); j += 2; }
    if (parts.length < 2) continue;
    const schema = lower(k);
    if (ROW_RECORDS.has(schema)) continue;
    const shown = parts.slice(0, 2).map((p) => (p.t === '*' ? '*' : unquote(p.t))).join('.');
    const prev = lower(toks[i - 1]), next = toks[j + 1]?.t;
    const fromInCall = prev === 'from' && (lower(toks[i - 2]) === 'distinct' || FROM_IN_CALL.has(calls[calls.length - 1] ?? ''));
    const objectOnly = parts.length >= 3 || next === '(' || next === '%' || toks[i - 1]?.t === '::'
      || (OBJECT_BEFORE.has(prev) && !fromInCall)
      || (prev === 'as' && calls[calls.length - 1] === 'cast')
      || (toks[i - 1]?.t === ',' && ['from', 'join', 'using'].includes(clause[clause.length - 1]));
    if (objectOnly || !bound.has(schema)) refs.push([schema, shown]);
  }
  return refs;
}

// Rule 15's list: the built-in functions (Postgres 17, pg_catalog) that run a query given as text, or read tables
// named in a string (which rule 13 can't see):
//   query_to_xml, query_to_xmlschema, query_to_xml_and_xmlschema   run their query argument
//   cursor_to_xml, cursor_to_xmlschema                             fetch from a cursor named in a string
//   table_ / schema_ / database_to_xml (and _xmlschema, _and_xmlschema)   read the tables a string names
//   ts_stat                                                        runs its query argument
//   ts_rewrite                                                     the (tsquery, text) form runs its query (every form refused)
// And from extensions, any name starting dblink (dblink, dblink_exec, dblink_open, dblink_send_query, …). Other
// extensions' query runners (pgtap's lives_ok and results_eq, pg_cron's cron.schedule) live in their own schemas:
// under the empty search path they can only be called schema-qualified, which rule 13 refuses unless a policy
// declares that schema in its reads.
export const STRING_RUNNERS = new Set(['query_to_xml', 'query_to_xmlschema', 'query_to_xml_and_xmlschema', 'cursor_to_xml', 'cursor_to_xmlschema',
  'table_to_xml', 'table_to_xmlschema', 'table_to_xml_and_xmlschema', 'schema_to_xml', 'schema_to_xmlschema', 'schema_to_xml_and_xmlschema',
  'database_to_xml', 'database_to_xmlschema', 'database_to_xml_and_xmlschema', 'ts_stat', 'ts_rewrite']);
// Rule 15's extension prefix: any name starting with it runs a query given as text.
export const STRING_RUNNER_PREFIX = 'dblink';
// Rule 11's pattern: U&" starting a name (a $ that closes a $tag$ body is not part of a name).
const UNICODE_NAME = /(?<![\w$])u&"/i;
// Rule 16: the only languages whose bodies the gate reads as SQL.
const READ_LANGUAGES = new Set(['sql', 'plpgsql']);

// Rules 14–16, SQL run from a string. sql: readSql's output (strings kept); code: the same with strings blanked.
// 14. EXECUTE, in any form, literal or not: plpgsql's execute (… into, return query execute, open … for execute)
//     and SQL's EXECUTE of a prepared statement. A literal is refused too: anything it holds can be written straight
//     in the body, where the gate reads it. Not EXECUTE: "grant / revoke … execute on …" and a trigger's
//     "execute function | procedure <name>(".
// 15. The functions in STRING_RUNNERS, and dblink*, named anywhere (called or not, quoted or spaced).
// 16. A function, procedure or DO block in a language other than sql or plpgsql (its body is not SQL the gate can
//     read: plv8.execute, plpy.execute). The language may be a word, a "quoted name", a 'string' or a $tag$.
function dynamicSqlProblems(sql: string, code: string): string[] {
  const out: string[] = [];
  const toks = tokens(blankDollarTags(code));
  // The tokens of the statement holding token i, back to the previous ; (a body's statements are split too).
  const statementBefore = (i: number) => { let j = i - 1; while (j >= 0 && toks[j].t !== ';') j--; return toks.slice(j + 1, i).map(lower); };
  const seen = new Set<string>();
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i];
    if (k.kind === 'word' && lower(k) === 'execute') {
      const next = lower(toks[i + 1]), before = statementBefore(i);
      const grantOn = next === 'on' && (before.includes('grant') || before.includes('revoke'));
      // A trigger's "execute function f(...)" only in a statement that IS "create [or replace] [constraint] trigger"
      // (Task 11 review minor 1: "returns trigger" earlier in a function's own statement is not enough).
      let at = 0;
      if (before[at] === 'create') at++;
      if (before[at] === 'or' && before[at + 1] === 'replace') at += 2;
      if (before[at] === 'constraint') at++;
      const createsTrigger = before[0] === 'create' && before[at] === 'trigger';
      const triggerCall = (next === 'function' || next === 'procedure') && createsTrigger && isIdent(toks[i + 2])
        && (toks[i + 3]?.t === '(' || (toks[i + 3]?.t === '.' && isIdent(toks[i + 4]) && toks[i + 5]?.t === '('));
      if (!grantOn && !triggerCall && !seen.has('execute')) {
        seen.add('execute');
        // Task 11 review minor 2: the word is read wherever it stands, so a label, column or parameter named execute is refused too.
        out.push('uses EXECUTE (SQL run from a string, which the gate cannot read: write the statement straight in the body; if execute is only a name here, such as a label, column or parameter, rename it)');
      }
      continue;
    }
    const name = isIdent(k) ? lower(k) : '';
    if (name && (STRING_RUNNERS.has(name) || name.startsWith(STRING_RUNNER_PREFIX)) && !seen.has(name)) {
      seen.add(name);
      out.push(`names ${name} (it runs a query, or reads tables, given as text, which the gate cannot read)`);
    }
  }
  const langToks = tokens(blankDollarTags(sql));
  for (let i = 0; i < langToks.length; i++) {
    if (langToks[i].kind !== 'word' || lower(langToks[i]) !== 'language') continue;
    if (['create', 'alter', 'drop', 'on', 'trusted', 'procedural'].includes(lower(langToks[i - 1]))) continue; // rule 7's (or a comment on one)
    const n = langToks[i + 1];
    const lang = !n ? '' : n.kind === 'string' ? n.t.slice(1, -1).trim().toLowerCase() : isIdent(n) ? lower(n) : '';
    if (!READ_LANGUAGES.has(lang)) out.push(`uses language ${lang || '(unreadable)'} (only sql and plpgsql bodies are read by the gate)`);
  }
  return out;
}

// Rule 17 (Ostiarch phase 1, Task 6): "who is asking?" is answered only by the foundation (Ostiarch design §6.7): its
// caller_member_id() asks current_email(), which alone reads the sign-in system, through the chokepoint. An app's
// migration never asks the sign-in system itself: no name in the auth schema (auth.uid(), auth.jwt(), auth.role(),
// auth.users, auth.identities, …; quoted, spaced, in any capitals, or as a name inside a string read as one), and no
// reading of the sign-in token's claims (current_setting('request.jwt.claims'), …), and no SETTING of any `request.`
// setting (fix round 1, I1): auth.uid() reads request.jwt.claims and request.jwt.claim.sub, so an app that sets them makes
// the foundation's can(), can_use(), my_member() and current_email() answer for someone else. The whole `request.` family
// is refused (not only request.jwt.*): they are PostgREST's per-request settings, and no app migration has a use for them.
// Refused in every spelling: set_config('request.…', …) (also pg_catalog.-qualified, quoted, any capitals), set_config
// with a name that is not one plain literal, and the statement or function-clause form: set [local | session] request.… or
// "request.…". Tests that act as a person set the claims from scripts/, which the gate never judges.
// current_setting's setting name must be one whole plain literal, so a name built at run time can't spell the claims.
// Comments are not references.
// Shared by the gate (every policy but the foundation's own) and checkAuthStaysInFoundation (src/checks/auth-boundary.ts).
export const ASK_THE_FOUNDATION = 'ask the foundation (can, can_use, my_member)';
export function whoIsAskingProblems(text: string): string[] {
  const sql = readSql(text, true), code = blankStrings(sql);
  const out: string[] = [], seen = new Set<string>();
  for (const [schema, shown] of schemaReferences(sql, code))
    if (schema === 'auth' && !seen.has(shown)) { seen.add(shown); out.push(`names ${shown} (schema auth, the sign-in system): an app never asks it who is asking; ${ASK_THE_FOUNDATION}`); }
  if (/(?:"current_setting"|\bcurrent_setting\b)\s*\(\s*'\s*request\.jwt\.claim/i.test(sql)) out.push(`reads the sign-in token's claims itself (request.jwt.claims): an app never decides who is asking; ${ASK_THE_FOUNDATION}`);
  for (const [call, literal] of sql.matchAll(/(?:"current_setting"|\bcurrent_setting\b)\s*\(\s*(?:('(?:[^']|'')*')(?=\s*[,)]))?/gi))
    if (!literal) out.push(`uses ${call.replace(/\s+/g, ' ')}… with a setting name built at run time (it could spell the sign-in token's claims); write the name as one plain literal, or ${ASK_THE_FOUNDATION}`);
  // Setting who is asking. set_config: a literal in the request. family, or no whole plain literal at all.
  for (const [call, literal] of sql.matchAll(/(?:"set_config"|\bset_config\b)\s*\(\s*(?:('(?:[^']|'')*')(?=\s*,))?/gi)) {
    const name = literal?.slice(1, -1).trim().toLowerCase();
    if (!literal) out.push(`uses ${call.replace(/\s+/g, ' ')}… with a setting name that is not one plain literal (it could spell the sign-in token's claims); an app never sets who is asking; ${ASK_THE_FOUNDATION}`);
    else if (name!.startsWith('request.')) out.push(`sets ${literal} with set_config (the sign-in token's claims are what auth.uid() reads): an app never sets who is asking; ${ASK_THE_FOUNDATION}`);
  }
  // set [local | session] request.x, set "request.x" (a statement, or a function's own set clause).
  // (read with names kept whole: the masked copy turns "request.jwt.claims" into "request_jwt_claims")
  for (const [stmt] of readSql(text, false).matchAll(/\bset\s+(?:(?:local|session)\s+)?(?:"request\s*\.[^"]*"|request\s*\.\s*\w+)/gi))
    out.push(`uses "${stmt.toLowerCase().replace(/\s+/g, ' ')}" (the sign-in token's claims are what auth.uid() reads): an app never sets who is asking; ${ASK_THE_FOUNDATION}`);
  return out;
}

// Rule 20: the first control character in a file's raw bytes, other than tab (09) and newline (0A), and with a carriage
// return (0D) allowed only straight before a newline (a Windows line ending). Also DEL (7F) and the C1 controls
// (U+0080–U+009F, bytes C2 80–C2 9F in UTF-8), deliberately: a migration's text is printable characters, tab and
// newline, and a carriage return is allowed only before a newline.
export function badControlCharacter(bytes: Uint8Array): { line: number; code: number } | null {
  let line = 1;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x0a) { line++; continue; }
    if (b === 0x09 || (b === 0x0d && bytes[i + 1] === 0x0a)) continue;
    if (b < 0x20 || b === 0x7f) return { line, code: b };
    if (b === 0xc2 && bytes[i + 1] >= 0x80 && bytes[i + 1] <= 0x9f) return { line, code: bytes[i + 1] };
  }
  return null;
}

export function fence(dir: string, policy: MigrationPolicy, ctx: PolicyContext = {}): { checked: number; skipped: string[]; failures: string[] } {
  const failures: string[] = [], skipped: string[] = [];
  // A policy that names a reserved schema (or, with the map, another app's) judges nothing: every file is refused until the policy is fixed.
  const bad = policyProblems(policy, ctx);
  if (bad.length) return { checked: 0, skipped, failures: bad };
  const own = policy.own.map((s) => s.toLowerCase()).filter((s) => !MASTER_OWNED_SCHEMAS.includes(s));
  const publicNames = new Set((policy.publicNames ?? []).map((n) => n.toLowerCase()));
  const ownsPublic = !!policy.ownsPublic;
  const reads = policy.reads.map((r) => r.toLowerCase());
  const isFoundation = policy === FOUNDATION_POLICY;
  const owned = `what it owns (${[...own, ...(ownsPublic ? ['its public names'] : []), ...(publicNames.size ? ['its named public objects'] : [])].join(', ') || 'nothing'})`;

  // Inside = a schema it owns, a public name on its list, or (ownsPublic) any public name but the foundation's.
  // Master-owned schemas are always outside. A bare name (no schema) is inside only if it IS an owned schema.
  const isInside = (name: string) => {
    const n = unquote(name), dot = n.indexOf('.');
    const schema = dot === -1 ? n : n.slice(0, dot);
    if (schema === 'public' && dot !== -1) {
      const obj = n.slice(dot + 1).split('(')[0];
      return publicNames.has(obj) || (ownsPublic && !FOUNDATION_PUBLIC_NAMES.has(obj));
    }
    return own.includes(schema);
  };

  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(); } catch { /* missing folder = no files */ }
  if (files.length === 0) failures.push(`no ${policy.own.join('/') || 'public'} migrations found in ${dir}`);
  const before = new Map((policy.beforeTheGate ?? []).map((e) => [e.file, e.sha256.toLowerCase()]));
  // A manifest describes the folder that holds its files: there, a listed file that is gone is a failure. (A folder
  // holding none of them, such as a test fixture, is another folder, and is simply judged.)
  if ([...before.keys()].some((f) => files.includes(f)))
    for (const f of before.keys())
      if (!files.includes(f)) failures.push(`before-the-gate lists ${f}, which is not in the migrations folder`);

  let checked = 0;
  for (const f of files) {
    const bytes = readFileSync(join(dir, f));
    const fail = (why: string) => failures.push(`${f}: ${why}`);
    if (before.has(f)) {
      if (createHash('sha256').update(bytes).digest('hex') === before.get(f)) { skipped.push(f); continue; }
      fail('listed as applied before the gate, but its fingerprint no longer matches, so it is judged like any other file');
    }
    checked++;
    // 20. Text only: tab, newline and Windows line endings, and no other control character (every owner).
    const control = badControlCharacter(bytes);
    if (control) fail(`has a control character (U+${control.code.toString(16).toUpperCase().padStart(4, '0')}) on line ${control.line}: a migration holds only printable text, tab, newline and Windows line endings (\\r\\n)`);
    const sql = readSql(bytes.toString('utf8'), true);
    const code = blankStrings(sql); // strings blanked: only for checks that must not read string contents

    // 1. Public names: only those this owner may name, quoted or not; and never schema public itself.
    for (const [, name] of sql.matchAll(/"?\bpublic"?\s*\.\s*"?(\w+)"?/gi))
      if (!ownsPublic && !publicNames.has(name.toLowerCase()))
        fail(`names public.${name} (${publicNames.size ? `only ${[...publicNames].join(', ')} are allowed` : 'this owner may name nothing in public'})`);
    const withoutDefaults = sql.replace(/alter\s+default\s+privileges[^;]*/gi, '');
    if (/\bschema\s+"?public"?\b/i.test(withoutDefaults)) fail('touches schema public');

    // 2. Every name fully qualified (search_path exactly ''); strings read the standard way; default privileges
    // only in schemas it owns.
    if (new RegExp(`${setting('search_path')}(?!${EMPTY_PATH})\\s*(?:=|to)`, 'i').test(sql)) fail("sets a search_path other than '' (names must be fully qualified)");
    if (new RegExp(setting('standard_conforming_strings'), 'i').test(sql)) fail('changes standard_conforming_strings (how every string is read)');
    // set_config in any spelling: its first argument must be one whole plain literal (not 'rol' || 'e', not E'…').
    for (const [call, literal] of sql.matchAll(/(?:"set_config"|\bset_config\b)\s*\(\s*(?:('(?:[^']|'')*')(?=\s*,))?/gi)) {
      const param = literal?.slice(1, -1).toLowerCase();
      if (!param || ['search_path', 'role', 'session_authorization', 'standard_conforming_strings'].includes(param))
        fail(`uses ${call.replace(/\s+/g, ' ')}… (search_path, role and session settings are the runner's)`);
    }
    for (const d of sql.match(/alter\s+default\s+privileges[^;]*/gi) ?? []) {
      const list = d.match(/\bin\s+schema\s+((?:"[^"]+"|\w+)(?:\s*,\s*(?:"[^"]+"|\w+))*)/i);
      const schemas = list ? list[1].split(',').map(unquote) : [];
      if (schemas.length === 0 || schemas.some((s) => !own.includes(s)))
        fail(`"alter default privileges" outside ${owned} (would affect other owners too)`);
    }

    // 3. No cascade: it could reach objects of other owners that depend on the target.
    if (/\bcascade\b/i.test(sql)) fail('uses cascade (it could drop objects of other owners that depend on the target)');

    // 4. Objects by name (every name in a drop list); indexes, triggers, policies and rules by the table they sit
    // on; statistics also by their table; comments by their object.
    for (const name of [...sql.matchAll(new RegExp(`\\b(?:create|alter)\\s+${CREATE_PREFIX}(?:${OBJECT_KINDS})\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?(?:only\\s+)?${NAME}|\\balter\\s+index\\s+(?:if\\s+exists\\s+)?${NAME}`, 'gi'))]
      .map((m) => m[1] ?? m[2])) {
      if (isPublicQualified(name) && !ownsPublic) continue; // judged by rule 1, quoted or not
      if (!isInside(name)) fail(`creates/changes ${unquote(name)}, outside ${owned}`);
    }
    for (const [, kind, list] of sql.matchAll(new RegExp(`\\bdrop\\s+(${OBJECT_KINDS}|index)\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?([^;]*)`, 'gi'))) {
      const tableOrView = /table|view/i.test(kind); // the foundation's public tables and views are never dropped
      for (const name of namesInList(list)) {
        if (isPublicQualified(name) && !ownsPublic && !tableOrView) continue; // judged by rule 1
        if (!isInside(name) || (tableOrView && isFoundationPublicName(name))) fail(`drops ${unquote(name)}, outside ${owned}`);
      }
    }
    const sitsOn = [
      ...sql.matchAll(new RegExp(`\\b(?:create|alter|drop)\\s+(?:or\\s+replace\\s+)?(?:unique\\s+)?(?:constraint\\s+)?(?:index|trigger|policy)\\b[^;]*?\\bon\\s+(?:only\\s+)?${NAME}`, 'gi')),
      ...sql.matchAll(new RegExp(`\\bcreate\\s+(?:or\\s+replace\\s+)?rule\\s+\\S+\\s+as\\s+on\\s+\\w+\\s+to\\s+(?:only\\s+)?${NAME}`, 'gi')),
      ...sql.matchAll(new RegExp(`\\b(?:alter|drop)\\s+rule\\s+(?:if\\s+exists\\s+)?\\S+\\s+on\\s+${NAME}`, 'gi')),
      ...sql.matchAll(new RegExp(`\\bcreate\\s+statistics\\b[^;]*?\\bfrom\\s+(?:only\\s+)?${NAME}`, 'gi')),
    ];
    for (const [, on] of sitsOn)
      if (!isInside(on)) fail(`puts an index, trigger, policy, rule or statistics on ${unquote(on)}, outside ${owned}`);
    for (const [, kind, target] of sql.matchAll(/\b(?:comment|security\s+label(?:\s+for\s+(?:"[^"]+"|\w+))?)\s+on\s+(materialized\s+view|foreign\s+table|event\s+trigger|\w+)\s+([^;]*?)\s+is\b/gi)) {
      const m = /^(?:policy|trigger|rule|constraint)$/i.test(kind) ? target.match(new RegExp(`\\bon\\s+${NAME}`, 'i')) : target.match(new RegExp(`^${NAME}`));
      if (m && !isInside(m[1])) fail(`comments on or labels ${unquote(m[1])}, outside ${owned}`);
    }
    // Acting on another owner's table without changing its rows: refresh, lock, cluster, reindex.
    const actsOn: string[] = [
      ...[...sql.matchAll(new RegExp(`\\brefresh\\s+materialized\\s+view\\s+(?:concurrently\\s+)?${NAME}`, 'gi'))].map((m) => m[1]),
      ...[...sql.matchAll(new RegExp(`\\breindex\\s+(?:\\([^)]*\\)\\s*)?(?:table|index|schema|system|database)\\s+(?:concurrently\\s+)?${NAME}`, 'gi'))].map((m) => m[1]),
      // lock and cluster are also column names, so only schema-qualified names count (a bare one can't resolve
      // under the empty search path anyway).
      ...[...sql.matchAll(/\block\s+(?:table\s+)?([^;]*)/gi)].flatMap((m) => namesInList(m[1])).filter((n) => n.includes('.')),
      // cluster [verbose | (options)] table [using index], or the old spelling: cluster index on table.
      ...[...sql.matchAll(new RegExp(`\\bcluster\\s+(?:verbose\\s+|\\([^)]*\\)\\s*)?${NAME}(?:\\s+on\\s+${NAME})?`, 'gi'))]
        .flatMap((m) => [m[1], m[2]]).filter((n): n is string => !!n && n.includes('.')),
    ];
    for (const name of actsOn)
      if (!isInside(name)) fail(`refreshes, locks, clusters or reindexes ${unquote(name)}, outside ${owned}`);
    // Routes that create or move a table into another schema, or tie one to another owner's table.
    const intoOrUnder: string[] = [
      ...[...sql.matchAll(new RegExp(`\\bselect\\b[^;]*?\\binto\\s+(?:strict\\s+)?(?:(?:temp|temporary|unlogged)\\s+)?(?:table\\s+)?${NAME}`, 'gi'))]
        .map((m) => m[1]).filter((n) => n.includes('.') && !/^(?:new|old)\s*\./i.test(n)), // plpgsql "into n", "into new.x": variables
      ...[...sql.matchAll(new RegExp(`\\b(?:set\\s+schema|partition\\s+of|inherit)\\s+${NAME}`, 'gi'))].map((m) => m[1]),
      ...[...sql.matchAll(/\binherits\s*\(([^)]*)\)/gi)].flatMap((m) => namesInList(m[1])),
    ];
    for (const name of intoOrUnder)
      if (!isInside(name)) fail(`creates, moves or ties a table to ${unquote(name)}, outside ${owned}`);

    // 5. Data changes: only inside (every name a truncate lists).
    const dataChanges = [
      ...sql.matchAll(new RegExp(`\\b(insert\\s+into|delete\\s+from|update|merge\\s+into)\\s+(?:only\\s+)?${NAME}`, 'gi')),
      ...sql.matchAll(new RegExp(`\\b(copy)\\s+${NAME}\\s*(?:\\([^)]*\\))?\\s+from\\b`, 'gi')),
    ];
    for (const m of dataChanges) {
      const [, verb, name] = m;
      if (/^update$/i.test(verb) && !name.includes('"') && SQL_WORDS_AFTER_UPDATE.has(unquote(name))) continue; // "do update set", "for update of"
      if (!isInside(name))
        fail(`changes data in ${unquote(name)} (${verb.toLowerCase().replace(/\s+/g, ' ')}), outside ${owned}`);
    }
    for (const [, list] of sql.matchAll(/\btruncate\s+(?:table\s+)?([^;]*)/gi)) {
      if (/^(?:on|or)\b/i.test(list)) continue; // a trigger's event: "before truncate on t", "or truncate"
      for (const name of namesInList(list))
        if (!isInside(name)) fail(`changes data in ${unquote(name)} (truncate), outside ${owned}`);
    }

    // 6. Grants and revokes: only on what it owns; never role membership. (Default privileges: rule 2.)
    // Known quirk (fails closed, by design): this scans the text with comments stripped but string literals kept, so the word
    // "grant" or "revoke" inside a message ('... Revoke them ...') is read as a statement and refused. Reword the message
    // rather than teach the fence to skip strings: a gate that ignores quoted text is one a migration could hide a real
    // statement in (0008's self-check message was reworded for this, Task 11b).
    for (const [stmt] of withoutDefaults.matchAll(/\b(?:grant|revoke)\b[^;]*/gi)) {
      const on = stmt.match(/\bon\s+([\s\S]*?)\s+(?:to|from)\b/i);
      if (!on) { fail(`a role membership grant or revoke (roles are set up by hand, never by a migration): ${stmt.slice(0, 60)}`); continue; }
      const target = on[1];
      const schemas = [...target.matchAll(/\bschema\s+((?:"[^"]+"|\w+)(?:\s*,\s*(?:"[^"]+"|\w+))*)/gi)].flatMap((m) => m[1].split(','));
      for (const s of schemas) if (!own.includes(unquote(s))) fail(`grants or revokes on schema ${unquote(s)}, outside ${owned}`);
      if (schemas.length) continue;
      const names = [...target.matchAll(/((?:"[^"]+"|\w+)\s*\.\s*(?:"[^"]+"|\w+))/g)].map((m) => m[1]);
      if (names.length === 0) fail(`a grant or revoke on an unqualified name: ${target.slice(0, 60)}`);
      for (const n of names) {
        if (isPublicQualified(n) && !ownsPublic) continue; // judged by rule 1
        if (!isInside(n)) fail(`grants or revokes on ${unquote(n)}, outside ${owned}`);
      }
    }

    // 7. Extensions, roles and everything else that belongs to the whole database (casts, languages, tablespaces,
    // system settings, ownership sweeps) are set up by hand, with a phrasebook; never by a migration.
    for (const [, verb, kind, name] of sql.matchAll(new RegExp(`\\b(create|alter|drop)\\s+(?:or\\s+replace\\s+)?(?:trusted\\s+)?(?:procedural\\s+)?(extension|role|user|group|cast|language|transform|access\\s+method|tablespace|database|system|foreign\\s+data\\s+wrapper)\\b(?:\\s+if\\s+(?:not\\s+)?exists)?\\s*${NAME}?`, 'gi')))
      fail(`${verb.toLowerCase()} ${kind.toLowerCase().replace(/\s+/g, ' ')} ${name ? unquote(name) : '(unnamed)'}: set up by hand, never by a migration`);
    for (const [stmt] of sql.matchAll(/\b(?:drop|reassign)\s+owned\b/gi))
      fail(`uses "${stmt.toLowerCase().replace(/\s+/g, ' ')}" (reaches every object a role owns, in every schema)`);

    // 8. The runner owns the role bracket: no set role / session_authorization (in any spelling), and no reset.
    for (const m of sql.matchAll(new RegExp(`\\bset\\s+(?:(?:local|session)\\s+)?(?:${setting('role')}|${setting('session_authorization')})`, 'gi')))
      if (!UPDATE_SET_BEFORE.test(sql.slice(Math.max(0, m.index! - 200), m.index!)))
        fail(`uses "${m[0].toLowerCase().replace(/\s+/g, ' ')}" (the runner owns the role bracket)`);
    for (const [stmt] of sql.matchAll(new RegExp(`\\breset\\s+(?:${setting('role')}|${setting('session_authorization')}|session\\s+authorization\\b|all\\b)|\\bset\\s+(?:(?:local|session)\\s+)?session\\s+authorization\\b`, 'gi')))
      fail(`uses "${stmt.toLowerCase().replace(/\s+/g, ' ')}" (the runner owns the role bracket)`);

    // 9. A security definer function always has set search_path = '' exactly (and an alter never resets it).
    // 19. (apps) So does every function and procedure an app creates, definer or not: its names are fully qualified.
    for (const m of sql.matchAll(new RegExp(`\\b(create\\s+(?:or\\s+replace\\s+)?|alter\\s+)(function|procedure|routine)\\s+${NAME}`, 'gi'))) {
      const [, verb, kind, name] = m;
      // Read with strings blanked, so only the statement's own clauses count ('' itself stays as two quotes).
      const header = statementHeader(code, m.index!);
      const emptyPath = new RegExp(`\\bset\\s+${setting('search_path')}${EMPTY_PATH}`, 'i').test(header);
      if (/\bsecurity\s+definer\b/i.test(header) && !emptyPath)
        fail(`${unquote(name)} is security definer without set search_path = ''`);
      else if (!isFoundation && /^create/i.test(verb) && !emptyPath)
        fail(`${unquote(name)} is a ${kind.toLowerCase()} without set search_path = '' (every function and procedure an app creates has it)`);
      if (/^alter/i.test(verb) && new RegExp(`\\breset\\s+(?:${setting('search_path')}|all\\b)`, 'i').test(header))
        fail(`${unquote(name)} resets its search path (a security definer function must keep set search_path = '')`);
      if (/^create/i.test(verb) && /\bas\s+(?:e|u&)?'/i.test(statementHeader(code, m.index!)))
        fail(`${unquote(name)} has a 'string' body: write bodies as $$ … $$ (a string body is not read like SQL)`);
    }
    // 10. A DO block has one shape only (a whitelist, so no spelling of a string body can slip through):
    //   do [language <bare word | "quoted name">] $tag$ … $tag$ [language <bare word | "quoted name">] ;
    // "do" is a reserved word, so outside a quoted name it is a DO statement, an "on conflict do …" or a rule's
    // "do [also | instead] …". The last two are told apart by the word after "do".
    for (const m of code.matchAll(/\bdo\b(?!\s+(?:update|nothing|instead|also|notify|select|insert|delete|values|with)\b|\s*\()/gi))
      if (!insideQuotedName(code, m.index!) && !isAllowedDoShape(code, m.index! + 2))
        fail('has a DO block in another shape: DO blocks must be do [language x] $tag$ … $tag$');

    // 11. No U&"…" names: their escapes are never decoded here, so "set\005fconfig" could hide any name. (A $ that
    // closes a $tag$ body is not part of a name, so it doesn't hide the U&"…" written straight after it.)
    if (UNICODE_NAME.test(blankDollarTags(code))) fail('uses a U&"…" name (write the name plainly)');

    // 12. The runner owns the transaction: one file, one transaction, stepped into the owner. A migration that
    // commits, rolls back, or opens or ends its own would split that bracket. Read in bodies too (a DO block or
    // procedure that commits is refused; none exist). Bare begin / end; inside a $…$ body stay allowed: plpgsql
    // blocks use them. Outside every body, "end" as a statement's first word is always transaction control (a
    // case … end never starts a statement); the runner's after-file check stays as the backstop. A qualified
    // column (t.commit), a "quoted name" and a temp table's "on commit" are names, not statements.
    for (const m of code.matchAll(TRANSACTION_CONTROL))
      if (!insideQuotedName(code, m.index!))
        fail(`uses "${m[1].toLowerCase().replace(/\s+/g, ' ')}" (the runner owns the transaction: a migration never commits, rolls back, or opens or ends its own)`);
    if (topLevelStatements(code).some((s) => /^\s*end\b/i.test(s)))
      fail('uses a top-level "end" (the runner owns the transaction: a migration never commits, rolls back, or opens or ends its own)');

    // 13. Every schema it names, it owns, reads (policy.reads) or is a system schema (SYSTEM_SCHEMAS): a foreign
    // key, a call in a body, a from / join / view / insert … select, a type, a cast, a trigger's function, a name in
    // a string read as one (regclass, nextval). Public is rule 1's. Each name is reported once per file.
    const declared = new Set([...own, ...reads, ...SYSTEM_SCHEMAS, 'public']);
    const reported = new Set<string>();
    for (const [schema, shown] of schemaReferences(sql, code)) {
      if (declared.has(schema) || reported.has(shown) || (schema === 'auth' && !isFoundation)) continue; // auth: rule 17's words
      reported.add(shown);
      fail(`names ${shown}, but schema ${schema} is not one it owns or reads (own: ${own.join(', ') || 'none'}; reads: ${reads.join(', ') || 'none'}; system: ${SYSTEM_SCHEMAS.join(', ')}); declare it in the policy's reads if this reference is meant`);
    }

    // 14–16. No SQL run from a string (the login proof's extension hole, 10 Dec 2026: see the header).
    for (const why of dynamicSqlProblems(sql, code)) fail(why);

    // 17. An app never asks the sign-in system who is asking (whoIsAskingProblems, above). The foundation's own policy is
    // the one place that does, through foundation_signin; any other schema it names is still rule 13's.
    if (!isFoundation) for (const why of whoIsAskingProblems(bytes.toString('utf8'))) fail(why);

    // 18. An app never names a foundation doorway that writes (WRITE_DOORWAYS): bare, with any schema, quoted, in any
    // capitals, in a body or a grant. Read from code (comments gone, strings blanked), so a note or a message may say it.
    if (!isFoundation) {
      const named = new Set<string>();
      for (const k of tokens(blankDollarTags(code))) { const n = lower(k); if (WRITE_DOORWAYS.includes(n)) named.add(n); }
      for (const n of named) fail(`names ${n}, a foundation doorway that writes: an app's migration never calls, changes or grants it`);
    }
  }
  return { checked, skipped, failures };
}

// The live checks (src/checks/database.ts) read one object's text as the database shows it (pg_get_functiondef and the
// other pg_get_* functions) with the gate's own rules, so a live line and the gate always agree on what counts.
// Rule 18: the write doorways the text names, read as the gate reads them (comments gone, strings blanked, any capitals).
export function writeDoorwaysNamed(text: string): string[] {
  const named = new Set<string>();
  for (const k of tokens(blankDollarTags(blankStrings(readSql(text, true))))) { const n = lower(k); if (WRITE_DOORWAYS.includes(n)) named.add(n); }
  return [...named];
}
// Rule 11: does the text use a U&"…" name (comments gone, strings blanked)? Its escapes are never decoded, so it could
// spell any name, a doorway's included.
export function unicodeNamesUsed(text: string): boolean {
  return UNICODE_NAME.test(blankDollarTags(blankStrings(readSql(text, true))));
}
// Rules 14–16: how the text runs SQL from a string (EXECUTE, STRING_RUNNERS, dblink*, a language the gate can't read).
export function stringRunProblems(text: string): string[] {
  const sql = readSql(text, true);
  return dynamicSqlProblems(sql, blankStrings(sql));
}

// The foundation's own fence, kept for older imports: fence(dir, FOUNDATION_POLICY).
export function foundationFence(dir: string): { checked: number; skipped: string[]; failures: string[] } {
  return fence(dir, FOUNDATION_POLICY);
}
