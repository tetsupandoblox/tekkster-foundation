-- 0003_former_guests.sql — foundation 0.3.0 (spec §7.6, §15.5).
-- Leaving: a guest who leaves becomes a "former guest". Their row stays, under the same member ID, so every
-- stamp that names them keeps pointing somewhere true ("a former guest"); their name is replaced, their email
-- removed, and their sign-in record deleted. A re-invited former guest gets a NEW member ID.
-- That needs the member ID, not the email, to be the guest list's key: a former guest has no email.
-- Within major version 0 nothing an app calls today goes away: deleting a guest still works in 0.3.0 (apps
-- move to leave_guest_list; stamps get foreign keys later, in each app's own migrations).

-- ── Precondition: every app's guest-list guard is null-safe ───────────────────────────────────────────
-- Leaving empties the email. A guard that compares emails with <> then compares with an empty side, gets an
-- empty answer, and every rule (you can't remove yourself, the owner, the last admin) silently passes. So
-- refuse to start until each app has changed such a comparison to "is distinct from".
do $$
declare
  unsafe text;
begin
  select string_agg(distinct p.proname, ', ') into unsafe
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where t.tgrelid = 'foundation.members'::regclass and not t.tgisinternal and n.nspname <> 'foundation'
     and p.prosrc ~* '(new|old)\.email\s*(<>|!=)\s*(new|old)\.email';
  if unsafe is not null then
    raise exception 'foundation 0003 needs a null-safe guest-list guard first: % compares emails with <> or !=; change it to "is distinct from" (VehicleComparo: its migration 0016)', unsafe;
  end if;
end $$;

-- ── The key moves to the member ID; the email may be empty, but stays unique ───────────────────────────
alter table foundation.members drop constraint members_pkey;
alter table foundation.members add constraint members_pkey primary key (id);
alter table foundation.members drop constraint members_id_key; -- the primary key is unique already
alter table foundation.members alter column email drop not null;
alter table foundation.members add constraint members_email_key unique (email);
alter table foundation.members add column left_at timestamptz;
alter table foundation.members add constraint former_guest_shape check ((left_at is null) = (email is not null));

-- ── Former guests are frozen: nothing about them changes after they leave ─────────────────────────────
create or replace function foundation.former_guest_frozen()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.left_at is not null then
    raise exception 'A former guest can''t be changed or brought back: invite them again (they get a new member ID).';
  end if;
  return new;
end $$;
revoke execute on function foundation.former_guest_frozen() from public, anon, authenticated;
create trigger members_former_guest_frozen before update on foundation.members
  for each row execute function foundation.former_guest_frozen();

-- ── Leaving deletes the sign-in record (the privacy page's promise) ──────────────────────────────────
-- Matched by the verified address, exactly as current_email() matches: the same person, never a look-alike.
create or replace function foundation.forget_sign_in()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.left_at is null and new.left_at is not null then
    delete from auth.users u
    where exists (select 1 from auth.identities i
                  where i.user_id = u.id
                    and i.provider in ('google', 'azure')
                    and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
                    and lower(trim(i.identity_data ->> 'email')) = old.email);
  end if;
  return null;
end $$;
revoke execute on function foundation.forget_sign_in() from public, anon, authenticated;
create trigger members_forget_sign_in after update on foundation.members
  for each row execute function foundation.forget_sign_in();

-- ── Leaving ───────────────────────────────────────────────────────────────────────────────────────────
-- Runs with the CALLER's rights (security invoker), so the app's own update rule and guest-list guard decide
-- who may make whom leave, exactly as they decide who may delete today. True if a current guest left.
create or replace function foundation.leave_guest_list(member uuid)
returns boolean language sql set search_path = '' as $$
  with gone as (
    update foundation.members
       set email = null, name = 'Former guest', role = 'member', left_at = now()
     where id = member and left_at is null
    returning 1)
  select exists (select 1 from gone)
$$;
revoke execute on function foundation.leave_guest_list(uuid) from public, anon;
grant execute on function foundation.leave_guest_list(uuid) to authenticated;

-- For an app's own migrations (run as the database owner): a former guest made for history only, for stamps
-- naming someone no longer on the list (§15.5). No name, no email.
-- With a member ID, for history that already points at that ID (an app's stamps naming a guest whose row was
-- deleted before leaving existed); without one, a new ID.
create or replace function foundation.add_former_guest(keep_id uuid default null)
returns uuid language sql security definer set search_path = '' as $$
  insert into foundation.members (id, email, name, role, left_at)
  values (coalesce(keep_id, gen_random_uuid()), null, 'Former guest', 'member', now()) returning id
$$;
revoke execute on function foundation.add_former_guest(uuid) from public, anon, authenticated;

-- ── One former guest per departed person (§15.5) ─────────────────────────────────────────────────────
-- A stamp naming an email no longer on the list points at a former guest. The same departed person may appear
-- in several stamps, here and in an app's own tables (converted by the app's migration later), so the first
-- lookup makes the former guest and remembers it. 0.4.0 deletes this table, and the emails with it.
create table foundation.orphan_emails (
  email     text primary key,
  member_id uuid not null references foundation.members (id)
);
revoke all on foundation.orphan_emails from public, anon, authenticated;

create or replace function foundation.former_guest_for(orphan text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  found uuid;
begin
  select o.member_id into found from foundation.orphan_emails o where o.email = lower(trim(orphan));
  if found is null then
    found := foundation.add_former_guest();
    insert into foundation.orphan_emails (email, member_id) values (lower(trim(orphan)), found);
  end if;
  return found;
end $$;
revoke execute on function foundation.former_guest_for(text) from public, anon, authenticated;

-- ── Who invited whom, by member ID (the guest list's own stamp, §7.1) ───────────────────────────────
-- A stamp that isn't an email address (a script's "seed") names no person: its member stamp stays empty.
alter table foundation.members add column added_by_member uuid references foundation.members (id);
update foundation.members m
   set added_by_member = coalesce((select g.id from foundation.members g where g.email = lower(trim(m.added_by)) and g.left_at is null),
                                  foundation.former_guest_for(m.added_by))
 where position('@' in m.added_by) > 1 and m.added_by_member is null;

-- Kept in step with the email stamp until 0.4.0 drops it, so apps reading either one see the inviter.
-- Named to fire after an app's own "members_stamp" trigger (Postgres fires same-kind triggers by name).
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
  elsif new.added_by_member is null and position('@' in new.added_by) > 1 then
    new.added_by_member := coalesce((select g.id from foundation.members g where g.email = lower(trim(new.added_by)) and g.left_at is null),
                                    foundation.former_guest_for(new.added_by));
  end if;
  if new.added_by is null and new.added_by_member is not null then
    new.added_by := (select g.email from foundation.members g where g.id = new.added_by_member);
  end if;
  return new;
end $$;
revoke execute on function foundation.stamp_added_by_member() from public, anon, authenticated;
create trigger members_stamp_member before insert or update on foundation.members
  for each row execute function foundation.stamp_added_by_member();

-- ── Current guests only, in the view and the directory ───────────────────────────────────────────────
create or replace view public.members with (security_invoker = true) as
  select email, name, role, added_by, created_at, id, added_by_member from foundation.members where left_at is null;

create or replace function foundation.directory()
returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name from foundation.members m where foundation.is_member() and m.left_at is null order by m.name, m.id
$$;

-- ── The public door (compatibility wrapper, §15.4) ───────────────────────────────────────────────────
create or replace function public.leave_guest_list(member uuid)
returns boolean language sql set search_path = '' as $$
  select foundation.leave_guest_list(member)
$$;
revoke execute on function public.leave_guest_list(uuid) from public, anon;
grant execute on function public.leave_guest_list(uuid) to authenticated;
