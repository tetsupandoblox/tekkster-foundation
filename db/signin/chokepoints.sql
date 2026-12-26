-- The two sign-in chokepoints (migration-safety design §5.7; the owner chose (A), 9 Dec 2026).
-- Applied by db:roles setup, as master (postgres), never by a migration. Changing them is a hand-run phrasebook
-- step. Safe to run again: every statement is create-if-missing, create-or-replace, or a grant.
--
-- Why they exist: Supabase's sign-in tables (auth.users, auth.identities) have row rules switched on, and master
-- may delete from them but may not pass that right on. So the two things the foundation does with them can't
-- move to foundation_owner: reading your own verified address, and forgetting a leaver's sign-in records. They
-- stay with master, as small and fixed as possible, in their own master-owned schema (whoever owns a schema may
-- drop anything in it, so a foundation migration can't replace them). Only foundation_owner may run them.
--
-- SUNSET(leaving-supabase): on a database we control fully, the sign-in tables would grant foundation_owner the
-- rights it needs, and both functions fold back into ordinary foundation functions (docs/sunset-register.md).

-- SUNSET(leaving-supabase): the schema must be owned by the role named postgres, Supabase's master (register entry 4).
create schema if not exists foundation_signin;
-- Whoever owns the schema may drop anything in it: it must be master's. Stop if it already exists as anyone else's.
do $owner$
begin
  if not exists (select 1 from pg_namespace where nspname = 'foundation_signin' and nspowner = 'postgres'::regrole) then
    raise exception 'db:roles: schema foundation_signin exists but is not owned by postgres: fix it by hand (phrasebook), then run again';
  end if;
end $owner$;
revoke all on schema foundation_signin from public, anon, authenticated, service_role;
grant usage on schema foundation_signin to foundation_owner;

-- ── Your own verified address ─────────────────────────────────────────────────────────────────────────
-- SUNSET(leaving-supabase): reads auth.identities, which only master can read past its row rules. auth.uid(), auth.jwt()
-- and the token's field amr are Supabase's too (register entries 5 and 6).
-- Takes no input: it answers only for the caller's own sign-in (auth.uid()), so it can't look anyone else up.
-- The answer is the address of the caller's Google sign-in, never the editable email inside the sign-in token, and only when
-- all of these hold; else it is nobody (null), without an error:
--   - this session began with a provider sign-in: "oauth" in the token's list of methods, amr. Objects with a method and
--     plain words are both read; a missing list, an empty one or any other shape is nobody;
--   - all the account's sign-ins with a provider that counts carry one address. Two addresses, or one sign-in without an
--     address, is nobody;
--   - the provider verified it. "email_verified" is compared as text: an odd word is not true, and raises nothing.
-- Only the providers that count are switched on. The ones named here are COUNTED_PROVIDERS (src/db/claims.ts).
create or replace function foundation_signin.my_verified_email()
returns text language sql stable security definer set search_path = '' as $$
  with counted as (
    select lower(trim(i.identity_data ->> 'email')) as email,
           coalesce((i.identity_data ->> 'email_verified') = 'true', false) as verified
    from auth.identities i
    where i.user_id = auth.uid()
      and i.provider in ('google') -- THE PROVIDERS THAT COUNT
  )
  select min(c.email)
  from counted c
  where exists (
    select 1
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(auth.jwt() -> 'amr') = 'array'
           then auth.jwt() -> 'amr' else '[]'::jsonb end) as a(entry)
    where coalesce(a.entry ->> 'method', a.entry #>> '{}') = 'oauth')
  having count(distinct coalesce(c.email, '')) = 1
     and bool_or(c.verified)
$$;
revoke all on function foundation_signin.my_verified_email() from public, anon, authenticated, service_role;
grant execute on function foundation_signin.my_verified_email() to foundation_owner;

-- ── Forgetting a former guest's sign-in records ───────────────────────────────────────────────────────
-- SUNSET(leaving-supabase): deletes from auth.users and auth.identities, which only master may do.
-- Never trusts its caller: it re-checks, from the guest list itself, that the member leaves in this very transaction
-- (now() is the moment it began, and leaving sets left_at to it) and that the address is on no current guest's row. So
-- even a hostile foundation migration can't make it delete a current guest's sign-in. The two deletes are leaving's rules from
-- foundation 0005, moved in, with two changes: the leaver's address (old.email there) is the checked argument, and
-- email_verified is compared as text, so an odd word on any account stops nobody from leaving. They name more providers
-- than the rule above: forgetting reaches further than recognising.
-- Its re-check reads foundation.members, which master stops owning at the handover: the handover then grants
-- master exactly that read, as the list's new owner (the chokepoints' bridge, src/db/roles.ts).
-- SUNSET(leaving-supabase): it still relies on master skipping the guest list's row rules (Supabase's bypassrls).
create or replace function foundation_signin.forget_sign_in_records(member uuid, email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  leaver_email constant text := lower(trim(forget_sign_in_records.email));
begin
  if leaver_email is null or leaver_email = '' then
    raise exception 'forget_sign_in_records: no address given';
  end if;
  if not exists (select 1 from foundation.members m
                 where m.id = forget_sign_in_records.member and m.left_at = pg_catalog.now()) then
    raise exception 'forget_sign_in_records: that member is not a former guest';
  end if;
  if exists (select 1 from foundation.members m
             where m.email = leaver_email and m.left_at is null) then
    raise exception 'forget_sign_in_records: that address belongs to a current guest';
  end if;

  delete from auth.users u
  where exists (select 1 from auth.identities v
                where v.user_id = u.id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified') = 'true'
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false))
    and not exists (select 1 from auth.identities i
                    where i.user_id = u.id
                      and lower(trim(coalesce(i.identity_data ->> 'email', ''))) is distinct from leaver_email);
  delete from auth.identities i
  where lower(trim(i.identity_data ->> 'email')) = leaver_email
    and exists (select 1 from auth.identities v
                where v.user_id = i.user_id
                  and coalesce(v.provider in ('google', 'azure')
                               and (v.identity_data ->> 'email_verified') = 'true'
                               and lower(trim(v.identity_data ->> 'email')) = leaver_email, false));
end $$;
revoke all on function foundation_signin.forget_sign_in_records(uuid, text) from public, anon, authenticated, service_role;
grant execute on function foundation_signin.forget_sign_in_records(uuid, text) to foundation_owner;
