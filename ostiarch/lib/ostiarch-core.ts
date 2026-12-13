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
export type MyAccount = { name: string; email: string; is_platform_owner: boolean; apps: { id: string; name: string; address: string | null; role?: string | null; role_label: string | null }[] };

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
    requestChange: async (kind: string, app: string | null, detail: Record<string, unknown>) =>
      (await call<number>('request_change', { kind, app, detail })) as number,
  };
}
