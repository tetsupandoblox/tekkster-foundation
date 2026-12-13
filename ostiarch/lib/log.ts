// The log's pure logic: one plain sentence per change, then sort and filter per column. No React, no fetching.
// A sentence never holds an email (even if the detail carries one) and never an ID: names come from the database.
import type { LogRow } from './ostiarch-core';
import { dayIn } from './when';

// What ostiarch_log() returns when asked for no particular number (0009). A list this long may have more behind it.
export const LOG_DEFAULT_CAP = 500;

const BUILT_IN: Record<string, string> = { app_owner: 'App owner', admin: 'Admin', member: 'Member' };
// A role's words: the built-in labels, then any label known for the app (see toLogLines), else the key. Never an email.
const roleNamer = (labels: Record<string, string> = {}) => (v: unknown) => {
  if (typeof v !== 'string' || v.includes('@')) return '';
  const known = labels[v] ?? BUILT_IN[v] ?? v;
  return known.includes('@') ? '' : known;
};
// Free text from a detail is left out if it looks like an email (anything with an @): the sentence never carries one.
const text = (v: unknown) => (typeof v === 'string' && !v.includes('@') ? v : '');

// appName (0.8.1): the app's name for the new kinds' sentences; toLogLines passes the app's id when no name is known.
export function describeChange(line: { kind: string; detail: Record<string, unknown>; subjectName: string | null; roleLabels?: Record<string, string>; appName?: string }): string {
  const d = line.detail ?? {};
  const roleName = roleNamer(line.roleLabels);
  const subject = text(line.subjectName);
  // 0.8.1's kinds. The subject is the requester or the leaver; the actor is in "Who did it". Only Admin can be asked for.
  // The note is never in the Log: request_role carries only its hash, and the sentence says just "with a note".
  const app = text(line.appName) || 'an app';
  const theirs = subject ? `${subject}'s request` : 'a request';
  switch (line.kind) {
    case 'request_role': return `asked to be Admin of ${app}${typeof d.note_sha256 === 'string' && d.note_sha256 ? ', with a note' : ''}`;
    case 'decide_request': return `${d.decision === 'approve' ? 'approved' : d.decision === 'decline' ? 'declined' : 'answered'} ${theirs} to be Admin of ${app}`;
    case 'abstain_request': return `abstained from ${theirs} to be Admin of ${app}`;
    case 'cancel_request': return `cancelled their request to be Admin of ${app}`;
    case 'leave_app': return `left ${app}`;
    case 'whitelist': return d.role ? `whitelisted as ${roleName(d.role)}` : 'whitelisted';
    case 'set_role': {
      const was = roleName(d.from_role);
      if (d.role) return was ? `role: ${was} → ${roleName(d.role)}` : `role set to ${roleName(d.role)}`;
      return was ? `role taken away (was ${was})` : 'role taken away';
    }
    case 'remove_from_guest_list': return 'removed from the guest list';
    case 'leave': return 'left the guest list';
    case 'new_role': return `new role: ${text(d.label) || text(d.role)} (${text(d.role)}, rank ${typeof d.rank === 'number' ? d.rank : '?'})`;
    case 'role_capability': return `${roleName(d.role)}: ${text(d.capability)} ${d.on === true ? 'granted' : 'taken away'}`;
    case 'add_app': return `app added${text(d.name) ? `: ${text(d.name)}` : ''}${text(d.address) ? ` (${text(d.address)})` : ''}`;
    case 'set_app_address': {
      // 0010 logs {address, from_address}; null is "no address". Printed as text only, never as a link.
      // "Cleared" only when the new address really is empty; one that is there but can't be shown is just "changed".
      const now = text(d.address), was = text(d.from_address);
      const before = was ? ` (was ${was})` : '';
      if (d.address == null) return `address cleared${before}`;
      return now ? `address set to ${now}${before || ' (was empty)'}` : `address changed${before}`;
    }
    case 'transfer_app_owner': return subject ? `App owner handed to ${subject}` : 'App owner handed over';
    case 'declare': return 'declared its roles and capabilities';
    default: return line.kind;
  }
}

export type LogLine = { id: number; at: string; who: string; what: string; person: string; app: string };

// The label of every role in each app, from the apps' roles lists (ostiarch_app_roles): { app: { role key: label } }.
// Built from rows with a role and a label (the list repeats a role once per capability; that is fine).
export type RoleLabels = Record<string, Record<string, string>>;
export function labelsByApp(lists: Record<string, { role: string; label: string }[]>): RoleLabels {
  const out: RoleLabels = {};
  for (const [app, rows] of Object.entries(lists)) for (const r of rows) (out[app] ??= {})[r.role] = r.label;
  return out;
}

// "Who" is blank for a line with no actor (an app's own declaration); the Person column shows the subject's name only.
// A name that looks like an email (anything with an @) is left blank in Who and Person, as in the sentences.
// A role's label comes from the app's roles list (`labels`). If that list could not be read, a custom role's label is
// still learned from a new_role line in the same list (per app); otherwise the sentence falls back to the role's key.
// appNames (0.8.1): { app id: name }, for the new kinds' sentences. An app with no name known is named by its id.
export function toLogLines(raw: LogRow[], labels: RoleLabels = {}, appNames: Record<string, string> = {}): LogLine[] {
  const learned: RoleLabels = {};
  for (const r of raw) {
    const d = r.detail && typeof r.detail === 'object' ? (r.detail as Record<string, unknown>) : {};
    if (r.kind === 'new_role' && r.app && typeof d.role === 'string' && typeof d.label === 'string') (learned[r.app] ??= {})[d.role] = d.label;
  }
  return raw.map((r) => ({
    id: r.id, at: r.at, who: text(r.actor_name), person: text(r.subject_name), app: r.app ?? '',
    what: describeChange({ kind: r.kind, detail: (r.detail && typeof r.detail === 'object' ? r.detail : {}) as Record<string, unknown>, subjectName: r.subject_name,
      roleLabels: r.app ? { ...learned[r.app], ...labels[r.app] } : undefined,
      appName: r.app ? text(appNames[r.app]) || r.app : undefined }),
  }));
}

export type LogColumn = 'at' | 'who' | 'what' | 'person' | 'app';
export type LogView = { sort: { column: LogColumn; dir: 'asc' | 'desc' }; filters: Partial<Record<LogColumn, string>>; from?: string };

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

// Sorts and filters a copy. Text columns: "contains", ignoring capitals. When: `from` keeps lines on or after that date,
// as a day in `timeZone`: the viewer's own zone, the one the When column shows (0.8.1). Sorting uses the ISO time.
// Equal values keep newest first, so the order never jumps.
export function viewLog(lines: LogLine[], view: LogView, timeZone = 'UTC'): LogLine[] {
  const out = lines.filter((l) => {
    for (const c of ['who', 'what', 'person', 'app'] as const) {
      const f = (view.filters[c] ?? '').trim().toLowerCase();
      if (f && !l[c].toLowerCase().includes(f)) return false;
    }
    return !view.from || dayIn(l.at, timeZone) >= view.from;
  });
  const { column, dir } = view.sort;
  const sign = dir === 'asc' ? 1 : -1;
  return out.sort((a, b) => {
    const c = column === 'at' ? (a.at < b.at ? -1 : a.at > b.at ? 1 : 0) : byText(a[column], b[column]);
    return c !== 0 ? c * sign : b.id - a.id;
  });
}

// The footer's words, from log_check(): null means the person isn't the platform owner, so nothing is said.
// A broken chain names the first line that doesn't hold when the database says which.
export function chainFooter(check: { ok: boolean; checked: number | string; first_bad?: number | string | null } | null): string | null {
  if (!check) return null;
  if (check.ok) return `chain verified: ${check.checked} lines`;
  return check.first_bad != null ? `⚠️ chain broken at line ${check.first_bad}` : `⚠️ chain broken (checked ${check.checked} lines)`;
}
