-- 0012_close_the_doors.sql — foundation 0.8.2. Each section stands alone, numbered, and says what is true after it.
--   1. The server (service_role) holds no right on the guest list, on the table (foundation.members) or the view
--      (public.members). It reads and changes guests only through the foundation's own functions.
-- 0001-0011 are applied live and never change.
-- SUNSET(leaving-supabase): the statements name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The server holds no right on the guest list ─────────────────────────────────────────────────────────
-- A correction to 0008 (its section 6, lines 700-703): 0008 said the server keeps its rights through the view; from here
-- it does not. The server holds no right on the guest list, table or view, column rights included. The foundation's own
-- functions, as their owner, read and change it. The identity check pins this from 0.8.2 (check 7b).
-- "all" covers every right the owner gave, MAINTAIN included, and each column right with it.
-- Postgres 17 or newer: MAINTAIN is a Postgres 17 right, named here and in the check below (live is 17.12).
revoke all on foundation.members from service_role;
revoke all on public.members from service_role;
-- Visitors and signed-in people hold no MAINTAIN on the guest list either (0008's list predates Postgres 17).
revoke maintain on foundation.members from public, anon, authenticated;
revoke maintain on public.members from public, anon, authenticated;
-- As in 0008: if a right here was given by anyone but the owner, stop, with nothing applied, naming it; whoever gave it
-- takes it back, then this runs again. Signed-in people still read (their own row, by the read rule), so SELECT is asked
-- about the server only.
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
