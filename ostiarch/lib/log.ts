// The log's pure logic: one plain sentence per change, then sort and filter per column. No React, no fetching.
// A sentence never holds an email (even if the detail carries one) and never an ID: names come from the database.
import type { LogRow } from './ostiarch-core';

// What ostiarch_log() returns when asked for no particular number (0009). A list this long may have more behind it.
export const LOG_DEFAULT_CAP = 500;

const BUILT_IN: Record<string, string> = { app_owner: 'App owner', admin: 'Admin', member: 'Member' };
const roleName = (v: unknown) => (typeof v === 'string' && !v.includes('@') ? BUILT_IN[v] ?? v : '');
// Free text from a detail is left out if it looks like an email (anything with an @): the sentence never carries one.
const text = (v: unknown) => (typeof v === 'string' && !v.includes('@') ? v : '');

export function describeChange(line: { kind: string; detail: Record<string, unknown>; subjectName: string | null }): string {
  const d = line.detail ?? {};
  switch (line.kind) {
    case 'whitelist': return d.role ? `whitelisted as ${roleName(d.role)}` : 'whitelisted';
    case 'set_role': return d.role ? `role set to ${roleName(d.role)}` : 'role taken away';
    case 'remove_from_guest_list': return 'removed from the guest list';
    case 'leave': return 'left the guest list';
    case 'new_role': return `new role: ${text(d.label) || text(d.role)} (${text(d.role)}, rank ${typeof d.rank === 'number' ? d.rank : '?'})`;
    case 'role_capability': return `${roleName(d.role)}: ${text(d.capability)} ${d.on === true ? 'granted' : 'taken away'}`;
    case 'add_app': return `app added${text(d.name) ? `: ${text(d.name)}` : ''}${text(d.address) ? ` (${text(d.address)})` : ''}`;
    case 'transfer_app_owner': return line.subjectName ? `App owner handed to ${line.subjectName}` : 'App owner handed over';
    default: return line.kind;
  }
}

export type LogLine = { id: number; at: string; who: string; what: string; person: string; app: string };

// "Who" is blank for a line with no actor (an app's own declaration); the Person column shows the subject's name only.
export function toLogLines(raw: LogRow[]): LogLine[] {
  return raw.map((r) => ({
    id: r.id, at: r.at, who: r.actor_name ?? '', person: r.subject_name ?? '', app: r.app ?? '',
    what: describeChange({ kind: r.kind, detail: (r.detail && typeof r.detail === 'object' ? r.detail : {}) as Record<string, unknown>, subjectName: r.subject_name }),
  }));
}

export type LogColumn = 'at' | 'who' | 'what' | 'person' | 'app';
export type LogView = { sort: { column: LogColumn; dir: 'asc' | 'desc' }; filters: Partial<Record<LogColumn, string>>; from?: string };

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

// Sorts and filters a copy. Text columns: "contains", ignoring capitals. When: `from` keeps lines on or after that UTC date.
// Equal values keep newest first, so the order never jumps.
export function viewLog(lines: LogLine[], view: LogView): LogLine[] {
  const out = lines.filter((l) => {
    for (const c of ['who', 'what', 'person', 'app'] as const) {
      const f = (view.filters[c] ?? '').trim().toLowerCase();
      if (f && !l[c].toLowerCase().includes(f)) return false;
    }
    return !view.from || l.at.slice(0, 10) >= view.from;
  });
  const { column, dir } = view.sort;
  const sign = dir === 'asc' ? 1 : -1;
  return out.sort((a, b) => {
    const c = column === 'at' ? (a.at < b.at ? -1 : a.at > b.at ? 1 : 0) : byText(a[column], b[column]);
    return c !== 0 ? c * sign : b.id - a.id;
  });
}

// The footer's words, from log_check(): null means the person isn't the platform owner, so nothing is said.
export function chainFooter(check: { ok: boolean; checked: number | string } | null): string | null {
  if (!check) return null;
  return check.ok ? `chain verified: ${check.checked} lines` : `⚠️ chain broken (checked ${check.checked} lines)`;
}
