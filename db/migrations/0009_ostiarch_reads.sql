-- 0009_ostiarch_reads.sql — Ostiarch phase 1, Task 3 (ostiarch-design §5.1, §5.2, §5.3, §5.6, §5.7, §8).
-- Ostiarch's reads: the only way its screens see people, apps, roles and the log. Ostiarch calls the public doorways
-- with the signed-in person's own session (§6.4), so every answer below is decided here, by who is asking.
--   1. Two helpers: may this caller see this person (and so their email)? And a person's name as the screens show it.
--   2. ostiarch_grid(): the People × Apps grid. The platform owner sees every current guest, each square, and a
--      no-squares row for anyone with none (yellow). Anyone else sees only the squares of apps where they have
--      manage_people, and so only people who have a square there (§5.1: never another app's column).
--   3. ostiarch_apps() and ostiarch_app_roles(app): the apps the caller manages, and one app's capability table.
--   4. ostiarch_log(max_rows): the platform owner sees every line; anyone else the lines of apps where they have
--      read_log. An email in a line's details is removed unless the caller may see that person's email.
--   5. my_account(): the caller's own name, email, whether they are the platform owner, and the apps they can use.
--   6. log_check(): the change log's chain check (ok, lines checked, first bad line), for the platform owner only.
-- Who is asking is answered only by 0007's caller_member_id() and is_platform_owner(), and may they by can(): every
-- "no sign-in", "stranger", "former guest" and "unknown" there is false, and every use of them below is wrapped in
-- coalesce(…, false) as well, so a null can never let a row through.
-- Emails: nothing here compares an email address. The caller is found by caller_member_id() (0007, which matches the
-- verified sign-in address exactly as every earlier rule does); everyone else is found by member ID.
-- Former guests are never shown: no grid row, no email, no roles. Their NAME stays in history, as "<name> (left)" (the
-- owner's ruling of 11 Dec 2026: names must not vanish where apps have comments or audit trails); someone whose name was
-- not kept (they left before this migration) is "Former guest".
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The helpers ──────────────────────────────────────────────────────────────────────────────────────
-- May the caller see this person, their email included? Yourself; the platform owner, every current guest; anyone with
-- manage_people in an app the person has a role in (the Global Constraints' email rule). 0007's may_read_member
-- answers the same question by email, for the guest list's row rule; this one asks by member ID, so no new email
-- comparison is made. A former guest, an unknown ID or null: no, whoever asks.
create or replace function foundation.may_see_member(member uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select exists (select 1 from foundation.members t
                    where t.id = $1 and t.left_at is null
                      and (coalesce(t.id = foundation.caller_member_id(), false)
                           or coalesce(foundation.is_platform_owner(), false)
                           or exists (select 1 from foundation.role_assignments theirs
                                       where theirs.member_id = t.id and coalesce(foundation.can(theirs.app, 'manage_people'), false))))
  ), false)
$$;

-- Leaving renames the row "Former guest" (0003, live and unchangeable), so the name a person leaves with is kept in its
-- own column at the moment they leave, and only then. A trigger that runs with the caller's rights is enough: it only
-- fills in the row being written (new.former_name), whoever leaves and by whichever path (leave_guest_list, the change
-- path's 'leave', a removal). Nothing else is kept: no email. The column is on a row nobody can read (0007's row rule: a
-- former guest is readable by nobody, not even the platform owner) and the public view lists its columns by name, so only
-- display_name below reads it. People who left before this migration have none, and stay "Former guest".
alter table foundation.members add column if not exists former_name text;
create or replace function foundation.keep_name_on_leaving()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Always set on the leaving transition (final review, Task 9 minor): a blank name keeps nothing, and nothing written to
  -- former_name before, or in the same update, survives.
  if old.left_at is null and new.left_at is not null then
    new.former_name := nullif(trim(old.name), '');
  end if;
  return new;
end $$;
revoke execute on function foundation.keep_name_on_leaving() from public, anon, authenticated, service_role;
drop trigger if exists members_keep_name_on_leaving on foundation.members;
create trigger members_keep_name_on_leaving before update on foundation.members
  for each row execute function foundation.keep_name_on_leaving();

-- A person's name as the screens show it: their name while they are on the guest list; "<name> (left)" once they have
-- left (the name kept at the moment of leaving, never the row's own, which leaving overwrites); "Former guest" for
-- someone who left before the name was kept; null for nobody (a line with no actor, such as an app's own declaration)
-- or an ID that names no one.
create or replace function foundation.display_name(member uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when m.left_at is null then m.name
              when nullif(trim(m.former_name), '') is not null then trim(m.former_name) || ' (left)'
              else 'Former guest' end
    from foundation.members m where m.id = $1
$$;

-- ── 2. The grid (§5.2) ──────────────────────────────────────────────────────────────────────────────────
-- One row per square the caller may see, then one row (app null) per current guest with no square at all, for the
-- platform owner only (yellow rows, §5.1). via_group is always null in phase 1 (groups come in phase 3, design §7).
-- The email is shown only where may_see_member says so: for every row an Admin can see that is always true (the
-- person has a square in the Admin's app), and it is asked anyway, so the email rule lives in one place.
-- whitelisted_at (final review M2): the date the person joined the guest list, for the platform owner only. Anyone else
-- gets the earliest set_at among the squares they can see, so a just-whitelisted address doesn't show how long it has
-- been on the guest list (design call 12: an Admin isn't told whether someone was already there).
create or replace function foundation.ostiarch_grid()
returns table (member_id uuid, name text, email text, whitelisted_at timestamptz, app text, role text, role_label text,
               set_at timestamptz, set_by_name text, via_group text)
language sql stable security definer set search_path = '' as $$
  with caller as (select coalesce(foundation.is_platform_owner(), false) as platform_owner),
  seen as (select a.id from foundation.apps a, caller c
            where c.platform_owner or coalesce(foundation.can(a.id, 'manage_people'), false)),
  people as (select m.id, m.name, m.email, m.created_at from foundation.members m where m.left_at is null)
  select p.id, p.name, case when foundation.may_see_member(p.id) then p.email end,
         case when c.platform_owner then p.created_at
              else (select min(mine.set_at) from foundation.role_assignments mine join seen s2 on s2.id = mine.app
                     where mine.member_id = p.id) end,
         r.app, r.role, ro.label, r.set_at, foundation.display_name(r.set_by), null::text
    from people p
    cross join caller c
    join foundation.role_assignments r on r.member_id = p.id
    join seen s on s.id = r.app
    join foundation.roles ro on ro.app = r.app and ro.role = r.role
  union all
  select p.id, p.name, case when foundation.may_see_member(p.id) then p.email end, p.created_at,
         null, null, null, null, null, null
    from people p, caller c
   where c.platform_owner and not exists (select 1 from foundation.role_assignments r where r.member_id = p.id)
  order by 2, 1, 5 nulls first
$$;

-- ── 3. The apps and their roles (§5.3) ──────────────────────────────────────────────────────────────────
-- The apps the caller has manage_people or manage_roles in; every app for the platform owner (retired ones included,
-- so they can be seen; for anyone else a retired app is gone, as can() says no there). The App owner's name is null when the app has none, or when theirs is a former guest's square.
create or replace function foundation.ostiarch_apps()
returns table (id text, name text, address text, app_owner_name text, may_manage_roles boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.address,
         (select o.name from foundation.role_assignments r join foundation.members o on o.id = r.member_id
           where r.app = a.id and r.role = 'app_owner' and o.left_at is null),
         coalesce(foundation.can(a.id, 'manage_roles'), false)
    from foundation.apps a
   where coalesce(foundation.is_platform_owner(), false)
      or coalesce(foundation.can(a.id, 'manage_people'), false)
      or coalesce(foundation.can(a.id, 'manage_roles'), false)
   order by a.name, a.id
$$;

-- One app's capability table: every role × every capability, and whether the role has it. Needs manage_people or
-- manage_roles in the app (the platform owner always), else empty; an unknown app is empty too, never an error.
create or replace function foundation.ostiarch_app_roles(app text)
returns table (role text, label text, rank integer, capability text, capability_label text, granted boolean)
language sql stable security definer set search_path = '' as $$
  select ro.role, ro.label, ro.rank, c.capability, c.label,
         exists (select 1 from foundation.role_capabilities rc where rc.app = ro.app and rc.role = ro.role and rc.capability = c.capability)
    from foundation.roles ro
    join foundation.capabilities c on c.app = ro.app
   where ro.app = $1
     and (coalesce(foundation.is_platform_owner(), false)
          or coalesce(foundation.can($1, 'manage_people'), false)
          or coalesce(foundation.can($1, 'manage_roles'), false))
   order by ro.rank desc, ro.role, c.capability
$$;

-- ── 4. The log (§5.6) ───────────────────────────────────────────────────────────────────────────────────
-- Newest first, at most max_rows: null means 500; zero or below means none (no error: the screen asked for nothing);
-- above 5000 means 5000 (a screen is never handed the whole log in one go). The platform owner sees every line; anyone else the
-- lines of apps where they have read_log (a line with no app, such as leaving the guest list, is the platform owner's
-- alone). A line's details may carry an "email" key: it is removed unless the caller may see the line's subject
-- (may_see_member). A line with no subject, or a former guest's, never shows one. Names are display_name's.
-- RULE FOR EVERY WRITER OF change_log.detail: an email address may be put only under the top-level key "email" (that is
-- the one key stripped below), never nested or under another name. 0008's writers put none today.
-- A retired app's lines are the platform owner's alone: an Admin's read_log is false there (can() says no), so the
-- retired-app choice is the same in every read: the platform owner still sees it, nobody else does.
create or replace function foundation.ostiarch_log(max_rows integer default 500)
returns table (id bigint, at timestamptz, actor_name text, kind text, app text, subject_name text, detail jsonb)
language sql stable security definer set search_path = '' as $$
  with caller as (select coalesce(foundation.is_platform_owner(), false) as platform_owner),
  readable as (select a.id from foundation.apps a where coalesce(foundation.can(a.id, 'read_log'), false))
  select l.id, l.at, foundation.display_name(l.actor), l.kind, l.app, foundation.display_name(l.subject),
         case when l.detail ? 'email' and not foundation.may_see_member(l.subject) then l.detail - 'email' else l.detail end
    from foundation.change_log l, caller c
   where c.platform_owner or l.app in (select r.id from readable r)
   order by l.id desc
   limit least(greatest(coalesce($1, 500), 0), 5000)
$$;

-- ── 5. My account (§5.7) ────────────────────────────────────────────────────────────────────────────────
-- The caller's own name and email, and the apps they can use (can(app, 'use')), each with their role there (null if
-- they use it with no square of their own: the platform owner in an app nobody gave them a role in), and whether they
-- are the platform owner (is_platform_owner: so a screen can show owner-only buttons without walking the log).
-- Null for anyone who isn't a current guest.
create or replace function foundation.my_account()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', m.name, 'email', m.email, 'is_platform_owner', coalesce(foundation.is_platform_owner(), false), 'apps', coalesce((
           select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'address', a.address, 'role_label', ro.label) order by a.name, a.id)
             from foundation.apps a
             left join foundation.role_assignments r on r.app = a.id and r.member_id = m.id
             left join foundation.roles ro on ro.app = r.app and ro.role = r.role
            where coalesce(foundation.can(a.id, 'use'), false)), '[]'::jsonb))
    from foundation.members m
   where m.id = foundation.caller_member_id() and m.left_at is null
$$;

-- ── 6. The log check ────────────────────────────────────────────────────────────────────────────────────
-- 0008's verify_change_log(), for the platform owner only (empty for anyone else). first_bad is passed on (the first
-- line whose fingerprint or link doesn't hold, null when all do), so the owner's screen can name the line that broke.
create or replace function foundation.log_check()
returns table (ok boolean, checked bigint, first_bad bigint)
language sql stable security definer set search_path = '' as $$
  select v.ok, v.checked, v.first_bad from foundation.verify_change_log() v where coalesce(foundation.is_platform_owner(), false)
$$;

revoke execute on function foundation.may_see_member(uuid), foundation.display_name(uuid), foundation.ostiarch_grid(),
  foundation.ostiarch_apps(), foundation.ostiarch_app_roles(text), foundation.ostiarch_log(integer), foundation.my_account(),
  foundation.log_check() from public, anon, authenticated, service_role;

-- ── The public doorways: signed-in visitors only (Ostiarch, with the person's own session) ───────────────
-- Never anon, the server or the apps.
create or replace function public.ostiarch_grid()
returns table (member_id uuid, name text, email text, whitelisted_at timestamptz, app text, role text, role_label text,
               set_at timestamptz, set_by_name text, via_group text)
language sql stable security definer set search_path = '' as $$
  select * from foundation.ostiarch_grid()
$$;
create or replace function public.ostiarch_apps()
returns table (id text, name text, address text, app_owner_name text, may_manage_roles boolean)
language sql stable security definer set search_path = '' as $$
  select * from foundation.ostiarch_apps()
$$;
create or replace function public.ostiarch_app_roles(app text)
returns table (role text, label text, rank integer, capability text, capability_label text, granted boolean)
language sql stable security definer set search_path = '' as $$
  select * from foundation.ostiarch_app_roles($1)
$$;
create or replace function public.ostiarch_log(max_rows integer default 500)
returns table (id bigint, at timestamptz, actor_name text, kind text, app text, subject_name text, detail jsonb)
language sql stable security definer set search_path = '' as $$
  select * from foundation.ostiarch_log($1)
$$;
create or replace function public.my_account()
returns jsonb language sql stable security definer set search_path = '' as $$
  select foundation.my_account()
$$;
create or replace function public.log_check()
returns table (ok boolean, checked bigint, first_bad bigint)
language sql stable security definer set search_path = '' as $$
  select * from foundation.log_check()
$$;
revoke execute on function public.ostiarch_grid(), public.ostiarch_apps(), public.ostiarch_app_roles(text), public.ostiarch_log(integer),
  public.my_account(), public.log_check() from public, anon, service_role;
grant execute on function public.ostiarch_grid(), public.ostiarch_apps(), public.ostiarch_app_roles(text), public.ostiarch_log(integer),
  public.my_account(), public.log_check() to authenticated;

-- ── The apps row: the foundation's public objects gain the six doorways (as db/roles/ownership.ts does) ──
update foundation.apps
   set public_objects = public_objects || array(select d from unnest(array['ostiarch_grid', 'ostiarch_apps', 'ostiarch_app_roles',
                                                  'ostiarch_log', 'my_account', 'log_check']) d where not (d = any (public_objects)))
 where id = 'foundation';
