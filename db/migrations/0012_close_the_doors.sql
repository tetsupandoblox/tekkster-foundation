-- 0012_close_the_doors.sql — foundation 0.8.2. Each section stands alone, numbered, and says what is true after it.
--   1. The server (service_role) holds no right on the guest list, on the table (foundation.members) or the view
--      (public.members). It reads and changes guests only through the foundation's own functions.
-- 0001-0011 are applied live and never change.
-- SUNSET(leaving-supabase): the statements name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The server holds no right on the guest list ─────────────────────────────────────────────────────────
-- A correction to 0008 (its section 6, lines 700-703): 0008 said the server (service_role) keeps its rights through the
-- view, because it holds the secret key and never a visitor's session, and that the identity check pins those rights. From
-- here that is no longer so. The server holds no right on the guest list, on the table or the view, column rights
-- included: whoever holds the secret key could otherwise read every guest's email, or add, change or remove a guest, with
-- no request_change and no log line. The foundation's own functions still read and change the list, as their owner. And
-- the identity check now pins the opposite: the server holds nothing here (check 7b, from 0.8.2).
-- Live, the server held select, insert, update and delete on both (VehicleComparo's 0004 on the table, 0002 on the view).
-- "all" takes every right the owner gave, MAINTAIN included (new in Postgres 17: vacuum, analyze, reindex, and a lock on
-- the table), and each column right with it.
revoke all on foundation.members from service_role;
revoke all on public.members from service_role;
-- 0008 took every right to change the list from visitors and signed-in people, but its list was written before Postgres 17
-- and leaves MAINTAIN out. Supabase's "every right" for signed-in people carries it, so it goes too.
revoke maintain on foundation.members from public, anon, authenticated;
revoke maintain on public.members from public, anon, authenticated;
-- As in 0008: only what this owner gave is taken back. If anyone else gave one of these rights, stop here, with nothing
-- applied, rather than leave the door open: the right must be taken back by whoever gave it. Signed-in people still read
-- (their own row, by the read rule), so SELECT is asked about the server only.
do $check$
declare
  held text;
begin
  select string_agg(r || ' ' || p || ' on ' || t, ', ' order by t, r, p) into held
    from unnest(array['public', 'anon', 'authenticated', 'service_role']) r,
         unnest(array['foundation.members', 'public.members']) t,
         unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
   where (p <> 'SELECT' or r = 'service_role')
     and (has_table_privilege(r, t, p) or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') and has_any_column_privilege(r, t, p)));
  if held is not null then
    raise exception 'foundation 0012: the server must hold no right on the guest list, and nobody but its owner may change it directly, but these rights are still held (given by someone other than the table owner): %. Take them back as whoever gave them, then run this again.', held;
  end if;
end $check$;
