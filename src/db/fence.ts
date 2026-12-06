// The fence around the foundation's own migrations (spec §15.2). The foundation shares a database with
// every app on it, so its migrations may change only schema foundation, plus the named public wrappers that
// keep today's apps working while they move (§15.4). Read statically, before anything is applied; the runner
// refuses to run at all if this fails. (Same idea as Palimpath's schemaFence.)
//
// What it reads: object statements (create / alter / drop of every object kind), indexes, triggers, policies
// and rules by the table they sit on, grants and revokes, and data changes (insert / update / delete /
// truncate) — wherever they appear, function and DO bodies included. One data change outside foundation is
// allowed: deleting a leaver's sign-in records (auth.users, and since 0.5.0 their own logins in auth.identities),
// only from a trigger for the person who leaves (§7.6). What no static reader can see: SQL
// built at run time (execute format(...)). That relies on review, and on the empty search path the runner
// sets, which makes any unqualified name fail.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The only public names a foundation migration may mention. Each is a compatibility wrapper (§15.4).
export const PUBLIC_WRAPPERS = ['members', 'current_email', 'my_member', 'member_directory', 'hook_before_user_created', 'leave_guest_list'];

// Removes -- comments, but never inside a 'quoted string' (so "select '--'; …" can't hide what follows).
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
    } else {
      if (ch === "'") inString = true;
      out += ch;
    }
  }
  return out;
}

const unquote = (name: string) => name.replace(/"/g, '').replace(/\s+/g, '').toLowerCase();
const inFoundation = (name: string) => { const n = unquote(name); return n === 'foundation' || n.startsWith('foundation.'); };
const isWrapper = (name: string) => PUBLIC_WRAPPERS.some((w) => unquote(name).split('(')[0] === `public.${w}`);

const OBJECT_KINDS = 'table|function|procedure|materialized\\s+view|view|type|domain|aggregate|sequence|schema|extension|event\\s+trigger|role|publication|subscription|server|foreign\\s+table';
const NAME = '((?:"[^"]+"|\\w+)(?:\\s*\\.\\s*(?:"[^"]+"|\\w+))?)';
// Words that follow "update" without naming a table: "do update set", "for update of", "for update nowait",
// "for update skip locked", and a trigger's timing ("before update on t", "or update on t").
const SQL_WORDS_AFTER_UPDATE = new Set(['set', 'of', 'nowait', 'skip', 'on', 'or']);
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

export function foundationFence(dir: string): { checked: number; failures: string[] } {
  const failures: string[] = [];
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(); } catch { /* missing folder = no files */ }
  if (files.length === 0) failures.push(`no foundation migrations found in ${dir}`);

  for (const f of files) {
    const sql = stripComments(readFileSync(join(dir, f), 'utf8'));
    const fail = (why: string) => failures.push(`${f}: ${why}`);

    // 1. Public names: only the wrappers, quoted or not.
    for (const [, name] of sql.matchAll(/"?\bpublic"?\s*\.\s*"?(\w+)"?/gi))
      if (!PUBLIC_WRAPPERS.includes(name.toLowerCase())) fail(`names public.${name} (only the wrappers ${PUBLIC_WRAPPERS.join(', ')} are allowed)`);
    const withoutDefaults = sql.replace(/alter\s+default\s+privileges[^;]*/gi, '');
    if (/\bschema\s+"?public"?\b/i.test(withoutDefaults)) fail('touches schema public');

    // 2. Every name fully qualified; default privileges only in foundation.
    if (/\bsearch_path\s*(=|to)(?!\s*'')/i.test(sql)) fail("sets a search_path other than '' (names must be fully qualified)");
    for (const d of sql.match(/alter\s+default\s+privileges[^;]*/gi) ?? [])
      if (!/in\s+schema\s+"?foundation"?\b/i.test(d)) fail('"alter default privileges" outside schema foundation (would affect the apps too)');

    // 3. Nothing that reaches past its target: no cascade, and wrapper tables and views are never dropped.
    if (/\bcascade\b/i.test(sql)) fail('uses cascade (it could drop app objects that depend on the target)');
    for (const [, name] of sql.matchAll(new RegExp(`\\bdrop\\s+(?:materialized\\s+view|view|table)\\s+(?:if\\s+exists\\s+)?${NAME}`, 'gi')))
      if (!inFoundation(name)) fail(`drops ${name}, outside schema foundation`);

    // 4. Objects by name; indexes, triggers, policies and rules by the table they sit on.
    for (const [, name] of sql.matchAll(new RegExp(`\\b(?:create|alter|drop)\\s+(?:or\\s+replace\\s+)?(?:unique\\s+)?(?:${OBJECT_KINDS})\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?${NAME}`, 'gi'))) {
      if (/^"?public"?\s*\./i.test(name)) continue; // judged by rule 1, quoted or not
      if (!inFoundation(name)) fail(`creates/changes ${name}, outside schema foundation`);
    }
    for (const [, on] of sql.matchAll(new RegExp(`\\b(?:create|alter|drop)\\s+(?:unique\\s+)?(?:constraint\\s+)?(?:index|trigger|policy|rule)\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?[\\w"]+[^;]*?\\bon\\s+${NAME}`, 'gi')))
      if (!inFoundation(on) && !isWrapper(on)) fail(`puts an index, trigger, policy or rule on ${on}, outside schema foundation`);

    // 5. Data changes: only in foundation (or through a wrapper).
    for (const m of sql.matchAll(new RegExp(`\\b(insert\\s+into|delete\\s+from|truncate(?:\\s+table)?|update)\\s+(?:only\\s+)?${NAME}`, 'gi'))) {
      const [, verb, name] = m;
      if (/^update$/i.test(verb) && SQL_WORDS_AFTER_UPDATE.has(unquote(name))) continue; // "do update set", "for update of"
      if (!inFoundation(name) && !isWrapper(name) && !isLeaverDeletion(sql, m.index!, verb, name)) fail(`changes data in ${name} (${verb.toLowerCase()}), outside schema foundation`);
    }

    // 6. Grants and revokes: only on foundation objects, schema foundation, or a wrapper.
    // (Default-privilege statements are judged by rule 2.)
    for (const [stmt] of withoutDefaults.matchAll(/\b(?:grant|revoke)\b[^;]*/gi)) {
      const on = stmt.match(/\bon\s+([\s\S]*?)\s+(?:to|from)\b/i);
      if (!on) { fail(`a grant or revoke with no object (role membership is outside the foundation): ${stmt.slice(0, 60)}`); continue; }
      const target = on[1];
      const schemas = [...target.matchAll(/\bschema\s+((?:"[^"]+"|\w+)(?:\s*,\s*(?:"[^"]+"|\w+))*)/gi)].flatMap((m) => m[1].split(','));
      for (const s of schemas) if (unquote(s) !== 'foundation') fail(`grants or revokes on schema ${s.trim()}, outside foundation`);
      if (schemas.length) continue;
      const names = [...target.matchAll(/((?:"[^"]+"|\w+)\s*\.\s*(?:"[^"]+"|\w+))/g)].map((m) => m[1]);
      if (names.length === 0) fail(`a grant or revoke on an unqualified name: ${target.slice(0, 60)}`);
      for (const n of names) if (!inFoundation(n) && !isWrapper(n) && !/^"?public"?\s*\./i.test(n)) fail(`grants or revokes on ${n}, outside schema foundation`);
    }
  }
  return { checked: files.length, failures };
}
