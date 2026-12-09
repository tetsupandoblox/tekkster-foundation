// One gate for every app's migrations (migration-safety design §5.4; first written as the foundation's own
// fence, spec §15.2). Every app shares one database, so each owner's migrations may change only what that owner
// owns: its policy says which schemas (own), which named public objects (publicNames), and, for VehicleComparo
// until step 6, any public name except the foundation's (ownsPublic). Read statically, before anything is
// applied; the runner refuses to run at all if this fails. The database's own lock (each app's limited login)
// is the second line.
//
// What it reads: object statements (create / alter / drop of every object kind), indexes, triggers, policies
// and rules by the table they sit on, comments, grants and revokes, and data changes (insert / update / delete /
// truncate / merge / copy ... from) — wherever they appear, function and DO bodies included. Every owner is
// refused: extensions and roles (set up by hand), role membership grants, stepping into another role (the runner
// owns that bracket), and a security definer function without set search_path = ''. A schema the policy only
// reads (a foreign key target, a function it calls, a type) is never the target of a change.
//
// One data change outside foundation is allowed, for FOUNDATION_POLICY only: deleting a leaver's sign-in
// records (auth.users, and since 0.5.0 their own logins in auth.identities), only from a trigger for the person
// who leaves (§7.6). (Task 3 of the migration-safety plan retires it.) What no static reader can see: SQL built
// at run time (execute format(...)). That relies on review, the database's own lock, and on the empty search
// path the runner sets, which makes any unqualified name fail.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The public names that are compatibility wrappers for the foundation (§15.4).
export const PUBLIC_WRAPPERS = ['members', 'current_email', 'my_member', 'member_directory', 'hook_before_user_created', 'leave_guest_list'];
// The guest-list rules VehicleComparo wrote, which the foundation adopts as they are (design §5.3).
export const ADOPTED_PUBLIC = ['check_one_owner', 'guard_members', 'transfer_ownership', 'is_member', 'can_administer', 'can_manage_admins'];
// Schemas owned by master (postgres), outside every owner's migrations: the sign-in chokepoints (design §5.7).
export const MASTER_OWNED_SCHEMAS = ['foundation_signin'];

export interface MigrationPolicy {
  own: string[];               // schemas this owner may change, e.g. ['palimpath', 'palimpath_ops']
  publicNames?: string[];      // named public objects it may change
  ownsPublic?: boolean;        // VehicleComparo until step 6: may create in public, except the foundation's public names
  reads: string[];             // schemas it may name only as a reference (FK target, function call, type)
  beforeTheGate?: { file: string; sha256: string }[];   // skipped only while bytes match
}

export const FOUNDATION_POLICY: MigrationPolicy = { own: ['foundation'], publicNames: [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC], reads: [] };
const FOUNDATION_PUBLIC_NAMES = new Set([...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC]);

// Removes -- and /* */ comments (nested, as Postgres reads them), but never inside a 'quoted string' (so
// "select '--'; …" can't hide what follows). A block comment becomes a space: DELETE/**/FROM reads as DELETE FROM.
export function stripComments(sql: string): string {
  let out = '', inString = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inString) {
      out += ch;
      if (ch === "'" && sql[i + 1] === "'") { out += sql[++i]; continue; }
      if (ch === "'") inString = false;
    } else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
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
      if (ch === "'") inString = true;
      out += ch;
    }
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

const OBJECT_KINDS = 'table|function|procedure|materialized\\s+view|view|type|domain|aggregate|sequence|schema|event\\s+trigger|publication|subscription|server|foreign\\s+table';
const NAME = '((?:"[^"]+"|\\w+)(?:\\s*\\.\\s*(?:"[^"]+"|\\w+))?)';
// Words that follow "update" without naming a table: "do update set", "for update of", "for update nowait",
// "for update skip locked", and a trigger's timing ("before update on t", "or update on t").
const SQL_WORDS_AFTER_UPDATE = new Set(['set', 'of', 'nowait', 'skip', 'on', 'or']);
// An update's own set clause ("update t set role = …", "do update set role = …") names a column, not SET ROLE.
const UPDATE_SET_BEFORE = new RegExp(`(?:\\bupdate\\s+(?:only\\s+)?${NAME}(?:\\s+(?:as\\s+)?\\w+)?|\\bdo\\s+update)\\s*$`, 'i');
// The one data change allowed outside schema foundation: leaving deletes the person's sign-in records (§7.6):
// their account (auth.users) and, since 0.5.0, their own logins (auth.identities) on an account shared with another.
// Only inside a function's body, never a DO block (which runs once, for everyone, as the migration runs), and
// only with a where clause that names the row being changed (old. or new.): so only a trigger, firing for the
// one person who leaves, can do it.
const LEAVER_TABLES = new Set(['auth.users', 'auth.identities']);
function isLeaverDeletion(sql: string, at: number, verb: string, name: string): boolean {
  if (!/^delete\s+from$/i.test(verb) || !LEAVER_TABLES.has(unquote(name))) return false;
  const body = [...sql.matchAll(/\$\$[\s\S]*?\$\$/g)].find((m) => at > m.index! && at < m.index! + m[0].length);
  if (!body) return false;
  const isDoBlock = /\bdo\s*(?:language\s+\w+\s*)?$/i.test(sql.slice(Math.max(0, body.index! - 40), body.index!));
  const end = sql.indexOf(';', at);
  const statement = sql.slice(at, end === -1 || end > body.index! + body[0].length ? body.index! + body[0].length : end);
  const where = statement.match(/\bwhere\b([\s\S]*)/i);
  return !isDoBlock && !!where && /\b(?:old|new)\s*\./i.test(where[1]);
}

// The statement that starts at `at`, up to its ending ';', reading past 'strings' and $tag$ bodies. The bodies
// are left out, so a function's attributes (security definer, set search_path) are read from its header only.
function statementHeader(sql: string, at: number): string {
  let out = '';
  for (let i = at; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === ';') break;
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      out += sql.slice(i, j + 1); i = j;
      continue;
    }
    const tag = ch === '$' ? sql.slice(i).match(/^\$(?:[A-Za-z_]\w*)?\$/) : null;
    if (tag) {
      const close = sql.indexOf(tag[0], i + tag[0].length);
      i = close === -1 ? sql.length : close + tag[0].length - 1;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

export function fence(dir: string, policy: MigrationPolicy): { checked: number; skipped: string[]; failures: string[] } {
  const failures: string[] = [], skipped: string[] = [];
  const own = policy.own.map((s) => s.toLowerCase()).filter((s) => !MASTER_OWNED_SCHEMAS.includes(s));
  const publicNames = new Set((policy.publicNames ?? []).map((n) => n.toLowerCase()));
  const ownsPublic = !!policy.ownsPublic;
  const leaverExceptionApplies = policy === FOUNDATION_POLICY;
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
    const sql = stripComments(bytes.toString('utf8'));

    // 1. Public names: only those this owner may name, quoted or not; and never schema public itself.
    for (const [, name] of sql.matchAll(/"?\bpublic"?\s*\.\s*"?(\w+)"?/gi))
      if (!ownsPublic && !publicNames.has(name.toLowerCase()))
        fail(`names public.${name} (${publicNames.size ? `only ${[...publicNames].join(', ')} are allowed` : 'this owner may name nothing in public'})`);
    const withoutDefaults = sql.replace(/alter\s+default\s+privileges[^;]*/gi, '');
    if (/\bschema\s+"?public"?\b/i.test(withoutDefaults)) fail('touches schema public');

    // 2. Every name fully qualified; default privileges only in schemas it owns.
    if (/\bsearch_path\s*(=|to)(?!\s*'')/i.test(sql)) fail("sets a search_path other than '' (names must be fully qualified)");
    for (const d of sql.match(/alter\s+default\s+privileges[^;]*/gi) ?? []) {
      const list = d.match(/\bin\s+schema\s+((?:"[^"]+"|\w+)(?:\s*,\s*(?:"[^"]+"|\w+))*)/i);
      const schemas = list ? list[1].split(',').map(unquote) : [];
      if (schemas.length === 0 || schemas.some((s) => !own.includes(s)))
        fail(`"alter default privileges" outside ${owned} (would affect other owners too)`);
    }

    // 3. Nothing that reaches past its target: no cascade, and the foundation's public tables and views are never dropped.
    if (/\bcascade\b/i.test(sql)) fail('uses cascade (it could drop objects of other owners that depend on the target)');
    for (const [, name] of sql.matchAll(new RegExp(`\\bdrop\\s+(?:materialized\\s+view|view|table)\\s+(?:if\\s+exists\\s+)?${NAME}`, 'gi')))
      if (!isInside(name) || isFoundationPublicName(name)) fail(`drops ${unquote(name)}, outside ${owned}`);

    // 4. Objects by name; indexes, triggers, policies and rules by the table they sit on; comments by their object.
    for (const [, name] of sql.matchAll(new RegExp(`\\b(?:create|alter|drop)\\s+(?:or\\s+replace\\s+)?(?:unique\\s+)?(?:${OBJECT_KINDS})\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?${NAME}`, 'gi'))) {
      if (isPublicQualified(name) && !ownsPublic) continue; // judged by rule 1, quoted or not
      if (!isInside(name)) fail(`creates/changes ${unquote(name)}, outside ${owned}`);
    }
    for (const [, on] of sql.matchAll(new RegExp(`\\b(?:create|alter|drop)\\s+(?:unique\\s+)?(?:constraint\\s+)?(?:index|trigger|policy|rule)\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?[\\w"]+[^;]*?\\bon\\s+${NAME}`, 'gi')))
      if (!isInside(on)) fail(`puts an index, trigger, policy or rule on ${unquote(on)}, outside ${owned}`);
    for (const [, kind, target] of sql.matchAll(/\bcomment\s+on\s+(materialized\s+view|foreign\s+table|event\s+trigger|\w+)\s+([^;]*?)\s+is\b/gi)) {
      const m = /^(?:policy|trigger|rule|constraint)$/i.test(kind) ? target.match(new RegExp(`\\bon\\s+${NAME}`, 'i')) : target.match(new RegExp(`^${NAME}`));
      if (m && !isInside(m[1])) fail(`comments on ${unquote(m[1])}, outside ${owned}`);
    }

    // 5. Data changes: only inside.
    const dataChanges = [
      ...sql.matchAll(new RegExp(`\\b(insert\\s+into|delete\\s+from|truncate(?:\\s+table)?|update|merge\\s+into)\\s+(?:only\\s+)?${NAME}`, 'gi')),
      ...sql.matchAll(new RegExp(`\\b(copy)\\s+${NAME}\\s*(?:\\([^)]*\\))?\\s+from\\b`, 'gi')),
    ];
    for (const m of dataChanges) {
      const [, verb, name] = m;
      if (/^update$/i.test(verb) && SQL_WORDS_AFTER_UPDATE.has(unquote(name))) continue; // "do update set", "for update of"
      if (!isInside(name) && !(leaverExceptionApplies && isLeaverDeletion(sql, m.index!, verb, name)))
        fail(`changes data in ${unquote(name)} (${verb.toLowerCase().replace(/\s+/g, ' ')}), outside ${owned}`);
    }

    // 6. Grants and revokes: only on what it owns; never role membership. (Default privileges: rule 2.)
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

    // 7. Extensions and roles are set up by hand, with a phrasebook; never by a migration.
    for (const [, verb, kind, name] of sql.matchAll(new RegExp(`\\b(create|alter|drop)\\s+(extension|role|user|group)\\b(?:\\s+if\\s+(?:not\\s+)?exists)?\\s*${NAME}?`, 'gi')))
      fail(`${verb.toLowerCase()} ${kind.toLowerCase()} ${name ? unquote(name) : '(unnamed)'}: extensions and roles are set up by hand, never by a migration`);

    // 8. The runner owns the role bracket: no set role, reset role, set session authorization, or set_config of either.
    for (const m of sql.matchAll(/\bset\s+(?:(?:local|session)\s+)?role\b/gi))
      if (!UPDATE_SET_BEFORE.test(sql.slice(Math.max(0, m.index! - 200), m.index!)))
        fail(`uses "${m[0].toLowerCase().replace(/\s+/g, ' ')}" (the runner owns the role bracket)`);
    for (const [stmt] of sql.matchAll(/\breset\s+(?:role|session\s+authorization)\b|\bset\s+(?:(?:local|session)\s+)?session\s+authorization\b|\bset_config\s*\(\s*'(?:role|session_authorization)'/gi))
      fail(`uses "${stmt.toLowerCase().replace(/\s+/g, ' ')}" (the runner owns the role bracket)`);

    // 9. A security definer function always has set search_path = '' (and an alter never resets it).
    for (const m of sql.matchAll(new RegExp(`\\b(create\\s+(?:or\\s+replace\\s+)?|alter\\s+)(?:function|procedure)\\s+${NAME}`, 'gi'))) {
      const header = statementHeader(sql, m.index!);
      if (/\bsecurity\s+definer\b/i.test(header) && !/\bset\s+search_path\s*(?:=|to)\s*''/i.test(header))
        fail(`${unquote(m[2])} is security definer without set search_path = ''`);
      if (/^alter/i.test(m[1]) && /\breset\s+(?:search_path|all)\b/i.test(header))
        fail(`${unquote(m[2])} resets its search path (a security definer function must keep set search_path = '')`);
    }
  }
  return { checked, skipped, failures };
}

// The foundation's own fence, kept for older imports: fence(dir, FOUNDATION_POLICY).
export function foundationFence(dir: string): { checked: number; failures: string[] } {
  return fence(dir, FOUNDATION_POLICY);
}
