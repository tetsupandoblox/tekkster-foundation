-- 0003_former_guests.sql — foundation 0.3.0 (spec §7.6, §15.5).
-- Leaving: a guest who leaves becomes a "former guest". Their row stays, under the same member ID, so every
-- stamp that names them keeps pointing somewhere true ("a former guest"); their name is replaced, their email
-- removed, and their sign-in record deleted. A re-invited former guest gets a NEW member ID.
-- That needs the member ID, not the email, to be the guest list's key: a former guest has no email.
-- Within major version 0 nothing an app calls today goes away: deleting a guest still works in 0.3.0 (apps
-- move to leave_guest_list; stamps get foreign keys later, in each app's own migrations).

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
create or replace function foundation.add_former_guest()
returns uuid language sql security definer set search_path = '' as $$
  insert into foundation.members (email, name, role, left_at) values (null, 'Former guest', 'member', now()) returning id
$$;
revoke execute on function foundation.add_former_guest() from public, anon, authenticated;

-- ── Current guests only, in the view and the directory ───────────────────────────────────────────────
create or replace view public.members with (security_invoker = true) as
  select email, name, role, added_by, created_at, id from foundation.members where left_at is null;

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
