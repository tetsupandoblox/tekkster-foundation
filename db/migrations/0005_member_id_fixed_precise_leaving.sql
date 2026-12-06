-- 0005_member_id_fixed_precise_leaving.sql — foundation 0.5.0.
-- Three additions. Additive only: an app still on 0.4.0 keeps working against a database with 0005 applied.
--   1. A member ID never changes (M4). It is what every record of a person points at.
--   2. Leaving deletes only the leaver's own logins (M5). Their account goes only when nothing else is on it.
--   3. A dormant gamer name (requested 6 Dec 2026): unique, wiped on leaving, frozen for former guests, readable
--      by nobody yet. No screen shows or sets it. Its own table, so the guest list's rights are never rewritten.

-- ── 1. A member ID never changes, whoever asks ──────────────────────────────────────────────────────
create or replace function foundation.member_id_fixed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id then
    raise exception 'A member ID can''t be changed: it is what every record of this person points at.';
  end if;
  return new;
end $$;
revoke execute on function foundation.member_id_fixed() from public, anon, authenticated;
-- AFTER, not "before update of id": it sees the final row, so an ID changed by another trigger (which a column
-- trigger never notices) is refused too, whatever the trigger names.
create trigger members_id_fixed after update on foundation.members
  for each row execute function foundation.member_id_fixed();

-- ── 2. Leaving deletes only the leaver's own logins ─────────────────────────────────────────────────
-- An account is the leaver's when it holds the leaver's VERIFIED login (provider google or azure, a verified
-- address, the same address: exactly as current_email() matches). On such an account, every login carrying the
-- leaver's address is theirs too, verified or not. A login is someone else's only when it carries a different
-- address, or none. The account goes whole when nothing on it is someone else's (as in 0.4.0); otherwise only
-- the leaver's logins go. Accounts without the leaver's verified login are never touched (a look-alike).
create or replace function foundation.forget_sign_in()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.left_at is null and new.left_at is not null then
    delete from auth.users u
    where exists (select 1 from auth.identities v
                  where v.user_id = u.id
                    and coalesce(v.provider in ('google', 'azure')
                                 and (v.identity_data ->> 'email_verified')::boolean
                                 and lower(trim(v.identity_data ->> 'email')) = old.email, false))
      and not exists (select 1 from auth.identities i
                      where i.user_id = u.id
                        and lower(trim(coalesce(i.identity_data ->> 'email', ''))) is distinct from old.email);
    delete from auth.identities i
    where lower(trim(i.identity_data ->> 'email')) = old.email
      and exists (select 1 from auth.identities v
                  where v.user_id = i.user_id
                    and coalesce(v.provider in ('google', 'azure')
                                 and (v.identity_data ->> 'email_verified')::boolean
                                 and lower(trim(v.identity_data ->> 'email')) = old.email, false));
  end if;
  return null;
end $$;
revoke execute on function foundation.forget_sign_in() from public, anon, authenticated;

-- ── 3. A dormant gamer name ─────────────────────────────────────────────────────────────────────────
-- Two names for two jobs: the guest list's name is for being recognised; a gamer name is for being anonymous
-- (leaderboards, games, or anything the person chooses to share under it). No rights for signed-in people or
-- visitors: the first feature that uses it decides who may see and set it, with the privacy pages.
create table foundation.member_gamer_names (
  member_id  uuid primary key references foundation.members (id),
  gamer_name text not null check (length(trim(gamer_name)) > 0),
  created_at timestamptz not null default now()
);
alter table foundation.member_gamer_names enable row level security;
revoke all on foundation.member_gamer_names from public, anon, authenticated, service_role;
-- Unique ignoring capitals and spaces: "Nyanchan" and " nyanchan " are the same name.
create unique index member_gamer_names_unique on foundation.member_gamer_names (lower(trim(gamer_name)));

-- Former guests are frozen: they can't be given one.
create or replace function foundation.gamer_name_not_for_former_guests()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from foundation.members m where m.id = new.member_id and m.left_at is not null) then
    raise exception 'A former guest can''t be changed or brought back: invite them again (they get a new member ID).';
  end if;
  return new;
end $$;
revoke execute on function foundation.gamer_name_not_for_former_guests() from public, anon, authenticated;
create trigger member_gamer_names_not_for_former_guests before insert or update on foundation.member_gamer_names
  for each row execute function foundation.gamer_name_not_for_former_guests();

-- Leaving wipes it. Runs with the table owner's rights: the person leaving (or the admin making them leave)
-- has no rights on this table, by design.
create or replace function foundation.forget_gamer_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.left_at is null and new.left_at is not null then
    delete from foundation.member_gamer_names g where g.member_id = old.id;
  end if;
  return null;
end $$;
revoke execute on function foundation.forget_gamer_name() from public, anon, authenticated;
create trigger members_forget_gamer_name after update on foundation.members
  for each row execute function foundation.forget_gamer_name();
