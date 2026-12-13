// The server-side doorways, as the signed-in person: each call uses their own session, so the database decides.
import 'server-only';
import { createServerSupabase } from 'tekkster-foundation/supabase/server';
import { doorways } from './ostiarch-core';

export { OstiarchError } from './ostiarch-core';
export type { AppRoleRow, AppRow, GridRow, LogRow, MyAccount, MyRequest, RequestRow } from './ostiarch-core';

const mine = async () => doorways(await createServerSupabase());

export const grid = async () => (await mine()).grid();
export const apps = async () => (await mine()).apps();
export const appRoles = async (app: string) => (await mine()).appRoles(app);
export const log = async (maxRows?: number) => (await mine()).log(maxRows);
export const myAccount = async () => (await mine()).myAccount();
export const requests = async () => (await mine()).requests();
export const requestChange = async (kind: string, app: string | null, detail: Record<string, unknown>) =>
  (await mine()).requestChange(kind, app, detail);
export const logCheck = async () => (await mine()).logCheck();
