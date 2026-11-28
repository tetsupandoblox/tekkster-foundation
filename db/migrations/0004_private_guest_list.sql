-- 0004_private_guest_list.sql — foundation 0.4.0 (spec §7.2).
-- Emails are seen only by the person themselves and by the people who manage the guest list (today the owner and
-- admins). Everyone else learns names from the member directory. Also finishes the guest list's own stamp (who
-- invited whom): member IDs only, and the departed people's emails kept for the conversion are forgotten.
-- Apply after every app reads names from the directory, not from the guest list (VehicleComparo: stamps plan).

-- ── Precondition: no app still writes the email stamp ────────────────────────────────────────────────
-- 0004 drops added_by. An app trigger on the guest list that still writes it (VehicleComparo's members_stamp,
-- until its 0018) would then fail on every guest-list change, so refuse to start until no app trigger names it,
-- in its function's body or in its arguments. (added_by_member is a different word and doesn't count.)
do $$
declare
  stale text;
begin
  select string_agg(distinct t.tgname || ' (' || p.proname || ')', ', ') into stale
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where t.tgrelid = 'foundation.members'::regclass and not t.tgisinternal and n.nspname <> 'foundation'
     and (p.prosrc ~ '\madded_by\M'
          or position('\x0061646465645f627900'::bytea in ('\x00'::bytea || t.tgargs)) > 0);
  if stale is not null then
    raise exception 'foundation 0004 drops the guest list''s added_by column, but the trigger(s) % still write it: apply the app''s own change that removes them first (VehicleComparo: its migration 0018)', stale;
  end if;
end $$;

-- ── Who may read a row of the guest list ──────────────────────────────────────────────────────────────
-- With the owner's rights, because a rule on the guest list can't look the caller up on the guest list itself.
-- It answers one yes/no about the caller and the row's email, nothing else. (The spec's capability source of
-- truth, step 2b, replaces "owner or admin" here.)
create or replace function foundation.may_read_member(member_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select member_email = foundation.current_email()
      or exists (select 1 from foundation.members m
                  where m.email = foundation.current_email() and m.left_at is null and m.role in ('owner', 'admin'))
$$;
revoke execute on function foundation.may_read_member(text) from public, anon;
grant execute on function foundation.may_read_member(text) to authenticated;

-- Reading the table is granted to signed-in people; this rule decides which rows. (A database the foundation
-- created fresh had no such grant, so signed-in people couldn't read even their own row through the view.)
-- Adding, changing and removing guests stay with each app's own rules until step 2b.
grant select on foundation.members to authenticated;
drop policy if exists members_read on foundation.members;
create policy members_read_self_or_managers on foundation.members for select to authenticated
  using (foundation.may_read_member(email));

-- ── Who invited whom: member IDs only ─────────────────────────────────────────────────────────────────
-- The view keeps an added_by column, always empty, until 1.0 (no column an app reads disappears within 0.x).
create or replace view public.members with (security_invoker = true) as
  select email, name, role, null::text as added_by, created_at, id, added_by_member from foundation.members where left_at is null;

create or replace function foundation.stamp_added_by_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
begin
  if tg_op = 'UPDATE' then
    new.added_by_member := old.added_by_member; -- who invited someone never changes
    return new;
  end if;
  select m.id into me from foundation.members m where m.email = foundation.current_email() and m.left_at is null;
  if me is not null then
    new.added_by_member := me; -- a signed-in guest is always recorded as themselves, whatever was sent
  end if;
  return new;
end $$;

alter table foundation.members drop column added_by;

-- ── The departed people's emails, kept only for the stamp conversion, are forgotten ───────────────────
drop function foundation.former_guest_for(text);
drop table foundation.orphan_emails;
