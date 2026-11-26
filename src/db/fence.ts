// The fence around the foundation's own migrations (spec §15.2). The foundation shares a database with
// every app on it, so its migrations may touch only schema foundation — plus the named public wrappers that
// keep today's apps working while they move (§15.4). Read statically, before anything is applied; the runner
// refuses to run at all if this fails. (Same idea as Palimpath's schemaFence.)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The only public names a foundation migration may mention. Each is a compatibility wrapper (§15.4).
export const PUBLIC_WRAPPERS = ['members', 'current_email', 'my_member', 'member_directory', 'hook_before_user_created'];

export function foundationFence(dir: string): { checked: number; failures: string[] } {
  const failures: string[] = [];
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort(); } catch { /* missing folder = no files */ }
  if (files.length === 0) failures.push(`no foundation migrations found in ${dir}`);

  for (const f of files) {
    const sql = readFileSync(join(dir, f), 'utf8').replace(/--[^\n]*/g, '');
    for (const [, name] of sql.matchAll(/\bpublic\s*\.\s*"?(\w+)"?/gi))
      if (!PUBLIC_WRAPPERS.includes(name.toLowerCase())) failures.push(`${f}: names public.${name} (only the wrappers ${PUBLIC_WRAPPERS.join(', ')} are allowed)`);
    // (A default-privileges statement is judged by its own rule below, so it isn't reported twice.)
    if (/\bschema\s+public\b/i.test(sql.replace(/alter\s+default\s+privileges[^;]*/gi, ''))) failures.push(`${f}: touches schema public`);
    if (/\bsearch_path\s*(=|to)(?!\s*'')/i.test(sql)) failures.push(`${f}: sets a search_path other than '' (names must be fully qualified)`);
    for (const d of sql.match(/alter\s+default\s+privileges[^;]*/gi) ?? [])
      if (!/in\s+schema\s+foundation\b/i.test(d)) failures.push(`${f}: "alter default privileges" outside schema foundation (would affect the apps too)`);
    // Objects by name; indexes, triggers and policies by the table they sit "on".
    const named = [...sql.matchAll(/\b(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:table|function|view|type|sequence|schema)\s+(?:if\s+(?:not\s+)?exists\s+)?([\w".]+)/gi)].map((m) => [m[1], m[1]]);
    const onTable = [...sql.matchAll(/\b(?:create|alter|drop)\s+(?:unique\s+)?(?:constraint\s+)?(?:index|trigger|policy)\s+(?:if\s+(?:not\s+)?exists\s+)?[\w".]+[^;]*?\bon\s+([\w".]+)/gi)].map((m) => [m[0].split(/\s+/).slice(0, 3).join(' '), m[1]]);
    for (const [what, target] of [...named, ...onTable]) {
      const owner = target.toLowerCase().replace(/"/g, '');
      if (owner.startsWith('public.')) continue; // judged by the public-name rule above
      if (!(owner === 'foundation' || owner.startsWith('foundation.'))) failures.push(`${f}: creates/changes "${what}" on ${target}, outside schema foundation`);
    }
  }
  return { checked: files.length, failures };
}
