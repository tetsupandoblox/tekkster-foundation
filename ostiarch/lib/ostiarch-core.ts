// The typed wrappers over the database's doorways, built on whatever client they are handed (so tests can fake one).
// lib/ostiarch.ts hands them the signed-in person's own session. No "server-only" here, only so tests can import it.
// A refusal throws OstiarchError carrying the database's own words; nothing is swallowed, and nothing is logged
// (an error's text may hold an email).
import type { SupabaseClient } from '@supabase/supabase-js';

export class OstiarchError extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'OstiarchError';
    this.code = code;
  }
}

export type GridRow = {
  member_id: string; name: string; email: string | null; whitelisted_at: string; app: string | null;
  role: string | null; role_label: string | null; set_at: string | null; set_by_name: string | null; via_group: string | null;
};
export type AppRow = { id: string; name: string; address: string | null; app_owner_name: string | null; may_manage_roles: boolean };
export type AppRoleRow = { role: string; label: string; rank: number; capability: string; capability_label: string; granted: boolean };
export type LogRow = { id: number; at: string; actor_name: string | null; kind: string; app: string | null; subject_name: string | null; detail: unknown };
// One waiting request the caller could decide (ostiarch_requests, 0011). Times are full ISO instants, never dates.
// abstained: who stepped out, by name, in the order they did. on_you: you are the last who could still answer it.
export type RequestRow = {
  id: number; app: string; app_name: string; requester_name: string; note: string | null; asked_at: string;
  abstained: string[]; i_abstained: boolean; on_you: boolean; may_abstain: boolean;
};
// The caller's own newest request in one app (my_account, 0011). A stale waiting row reads as no_longer_needed.
// ask_again_from is set for a decline only: decided_at plus 7 days, to the minute.
export type MyRequest = {
  id: number; status: 'waiting' | 'approved' | 'declined' | 'cancelled' | 'no_longer_needed'; note: string | null;
  asked_at: string; decided_at: string | null; ask_again_from: string | null;
};
// request and may_request come from 0011; optional, so an answer from before it still reads.
export type MyAccount = {
  name: string; email: string; is_platform_owner: boolean;
  apps: { id: string; name: string; address: string | null; role?: string | null; role_label: string | null; request?: MyRequest | null; may_request?: boolean }[];
};

export function doorways(supabase: Pick<SupabaseClient, 'rpc'>) {
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
    let res: { data: unknown; error: { message: string; code?: string } | null };
    try { res = (await supabase.rpc(name, args)) as typeof res; }
    catch { throw new OstiarchError('Could not reach the database. Try again in a moment.'); }
    if (res.error) throw new OstiarchError(res.error.message, res.error.code);
    return (res.data as T) ?? null;
  }
  return {
    grid: async () => (await call<GridRow[]>('ostiarch_grid', {})) ?? [],
    apps: async () => (await call<AppRow[]>('ostiarch_apps', {})) ?? [],
    appRoles: async (app: string) => (await call<AppRoleRow[]>('ostiarch_app_roles', { app })) ?? [],
    log: async (maxRows?: number) => (await call<LogRow[]>('ostiarch_log', maxRows === undefined ? {} : { max_rows: maxRows })) ?? [],
    // One row for the platform owner, none for anyone else (so null). The database decides who is asking.
    logCheck: async () => ((await call<{ ok: boolean; checked: number | string; first_bad?: number | string | null }[]>('log_check', {})) ?? [])[0] ?? null,
    myAccount: async () => call<MyAccount>('my_account', {}),
    // The waiting requests the caller could decide; none for anyone else.
    requests: async () => (await call<RequestRow[]>('ostiarch_requests', {})) ?? [],
    requestChange: async (kind: string, app: string | null, detail: Record<string, unknown>) =>
      (await call<number>('request_change', { kind, app, detail })) as number,
  };
}
