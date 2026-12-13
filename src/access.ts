// An app's access file (Ostiarch phase 1, Task 5; design §6.2a). The app keeps one access.ts that names what it adds
// to the access system: capabilities (what a person may do) and, rarely, roles of its own. The shared runner
// (applyAppMigrations, given this file) sends it to the database as the app's own owner, in the same transaction as the
// app's migration files. A name is only ever added: removing one here does not remove it there (checkDeclaration says so).
//
// The one question an app asks at run time is can(supabase, app, capability).
// No "server-only" here and no pg: it is read by app code, by the runner and by the check.
import type { SupabaseClient } from '@supabase/supabase-js';

export interface AppAccess {
  app: string;
  capabilities: { name: string; label: string; defaultRoles?: ('member' | 'admin')[] }[];
  roles?: { name: string; label: string; rank: number }[];
  parts?: [];      // phase 3 (groups, parts, grants: design §7)
  settings?: [];   // design §5.10, reserved
}

// The names every app already has, so a declaration may not add them (declare() refuses them too). The scratch suite
// holds these lists equal to what 0007 seeds (scripts/scratch-declaration.ts), so they cannot drift quietly.
export const BUILT_IN_ROLES: readonly string[] = ['app_owner', 'admin', 'member'];
export const BUILT_IN_CAPABILITIES: readonly string[] = ['use', 'manage_people', 'manage_roles', 'read_log', 'manage_apps', 'manage_guest_list'];

const NAME = /^[a-z][a-z0-9_]*$/;
const BEFORE_APP_OWNER = 100;   // a role of an app's own ranks below App owner

// What is wrong with the file, in words. Empty means it can be sent. The database asks the same things again.
export function accessProblems(a: AppAccess): string[] {
  const out: string[] = [];
  if (typeof a.app !== 'string' || !NAME.test(a.app)) out.push(`app name ${JSON.stringify(a.app)} must be lower case letters, digits and _, starting with a letter`);
  const seen = new Set<string>(), twice = new Set<string>();
  for (const c of a.capabilities ?? []) {
    if (typeof c.name !== 'string' || !NAME.test(c.name)) out.push(`capability name ${JSON.stringify(c.name)} must be lower case letters, digits and _, starting with a letter`);
    else if (BUILT_IN_CAPABILITIES.includes(c.name)) out.push(`"${c.name}" is a built-in capability: every app has it, so access.ts does not declare it`);
    else if (seen.has(c.name) && !twice.has(c.name)) { twice.add(c.name); out.push(`capability "${c.name}" is declared twice`); }
    seen.add(c.name);
    if (typeof c.label !== 'string' || c.label.trim() === '') out.push(`capability "${c.name}" needs a label`);
    for (const r of c.defaultRoles ?? []) if (r !== 'member' && r !== 'admin') out.push(`capability "${c.name}": defaultRoles may only be member or admin, not ${JSON.stringify(r)}`);
  }
  const seenRoles = new Set<string>(), twiceRoles = new Set<string>();
  for (const r of a.roles ?? []) {
    if (typeof r.name !== 'string' || !NAME.test(r.name)) out.push(`role name ${JSON.stringify(r.name)} must be lower case letters, digits and _, starting with a letter`);
    else if (BUILT_IN_ROLES.includes(r.name)) out.push(`"${r.name}" is a built-in role: every app has it, so access.ts does not declare it`);
    else if (seenRoles.has(r.name) && !twiceRoles.has(r.name)) { twiceRoles.add(r.name); out.push(`role "${r.name}" is declared twice`); }
    seenRoles.add(r.name);
    if (typeof r.label !== 'string' || r.label.trim() === '') out.push(`role "${r.name}" needs a label`);
    if (!Number.isInteger(r.rank) || r.rank >= BEFORE_APP_OWNER) out.push(`role "${r.name}": rank must be a whole number below ${BEFORE_APP_OWNER} (App owner's)`);
  }
  if ((a.parts ?? []).length > 0) out.push('parts cannot be declared yet (design §6.2a: a later phase)');
  if ((a.settings ?? []).length > 0) out.push('settings cannot be declared yet (design §5.10)');
  return out;
}

// The part of the file the database takes: the shape foundation.declare(app, declaration) reads.
export function declarationOf(a: AppAccess): { capabilities: AppAccess['capabilities']; roles: NonNullable<AppAccess['roles']> } {
  return { capabilities: a.capabilities.map((c) => ({ ...c })), roles: (a.roles ?? []).map((r) => ({ ...r })) };
}

// Does this person hold this capability in this app? Asked of the database (public.can) with the person's own session.
// Any trouble at all (an error, a thrown exception, an answer that is not exactly true) means no. Prints nothing.
export async function can(supabase: SupabaseClient, app: string, capability: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('can', { app, capability });
    return !error && data === true;
  } catch {
    return false;
  }
}
