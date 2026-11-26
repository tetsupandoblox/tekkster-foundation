-- 0001_identity.sql — foundation 0.2.0, step 2a (spec §7, §15.4).
-- Every guest gets a member ID; the guest list moves into schema foundation; a names-only directory;
-- "who am I" returns the member ID; the bouncer (sign-up hook) gets a foundation home.
--
-- Two databases, one file (§6.3 rule 6):
--   • the shared tekkster.works database: the existing public.members TABLE moves here, with its rows,
--     triggers, policies and grants. A see-through view named public.members stays behind, so every
--     function, policy and signed-in app query that uses public.members keeps working untouched. (The
--     server role's reach through the view was missed here; 0002 restores it.)
--   • an empty database (a future app's own project): foundation.members is created fresh, with row rules
--     on and none written yet — nobody reads it until step 2b adds the rules.
--
-- Within major version 0, nothing an app calls today is removed or changes meaning (§6.3 rule 2).
-- Schema-level default privileges can't take back Postgres's built-in grants, or any global default, so the
-- two "alter default privileges" lines below change nothing today: every table and function below revokes
-- explicitly instead. (Note added after the final review; this file's SQL is unchanged.)

-- ── The schema ────────────────────────────────────────────────────────────────────────────────────────
create schema if not exists foundation;
revoke all on schema foundation from public, anon;
-- The view below keeps the caller's own rights (security_invoker), so signed-in callers need to reach the
-- table; its row rules still decide which rows. The sign-in system needs it for the bouncer. The server role
-- may use the schema too, but through the API it reaches the guest list only via public.members, which must
-- grant it explicitly: that grant was missed here and is restored by 0002.
grant usage on schema foundation to authenticated, service_role, supabase_auth_admin;
alter default privileges in schema foundation revoke all on tables from public, anon, authenticated;
alter default privileges in schema foundation revoke execute on functions from public, anon, authenticated;

-- ── The guest list ────────────────────────────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relname = 'members' and c.relkind = 'r') then
    alter table public.members set schema foundation;
  elsif to_regclass('foundation.members') is null then
    create table foundation.members (
      email      text primary key check (email = lower(trim(email)) and position('@' in email) > 1),
      name       text not null,
      role       text not null default 'member' check (role in ('owner', 'admin', 'member')),
      added_by   text,
      created_at timestamptz not null default now()
    );
    alter table foundation.members enable row level security;
    revoke all on foundation.members from public, anon, authenticated;
  end if;
end $$;

-- Every guest gets a member ID (§7.1): a random UUID, made when they're added, before they ever sign in.
-- Version 4: Postgres 17 has no built-in version 7, and the two look identical. Existing guests get one now.
-- The key stays the email until the stamps move to member IDs (the next plan).
alter table foundation.members add column if not exists id uuid not null default gen_random_uuid();
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'members_id_key' and conrelid = 'foundation.members'::regclass) then
    alter table foundation.members add constraint members_id_key unique (id);
  end if;
end $$;
grant select on foundation.members to supabase_auth_admin;

-- The see-through view, under the old name. security_invoker: it checks the CALLER's rights and the table's
-- row rules, never its owner's. Simple enough to add, change and delete through, so the admin page works.
create or replace view public.members with (security_invoker = true) as
  select email, name, role, added_by, created_at, id from foundation.members;
revoke all on public.members from public, anon;
grant select, insert, update, delete on public.members to authenticated;

-- ── Who am I ──────────────────────────────────────────────────────────────────────────────────────────
-- The provider-verified address (Google or Microsoft), never the editable email inside the sign-in token.
-- The same rule VehicleComparo's 0014 settled; it now lives here. (The provider's own permanent ID takes
-- over in step 2a-ii.)
create or replace function foundation.current_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(trim(i.identity_data ->> 'email'))
  from auth.identities i
  where i.user_id = auth.uid()
    and i.provider in ('google', 'azure')
    and coalesce((i.identity_data ->> 'email_verified')::boolean, false)
  order by i.created_at, i.id
  limit 1
$$;

create or replace function foundation.is_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from foundation.members m where m.email = foundation.current_email())
$$;

create or replace function foundation.my_member()
returns table (id uuid, email text, name text, role text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.email, m.name, m.role from foundation.members m where m.email = foundation.current_email()
$$;

-- The member directory (§7.3): ID and display name, nothing else. Members only.
create or replace function foundation.directory()
returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name from foundation.members m where foundation.is_member() order by m.name, m.id
$$;

revoke execute on function foundation.current_email(), foundation.is_member(), foundation.my_member(),
  foundation.directory() from public, anon, authenticated;

-- ── The bouncer ───────────────────────────────────────────────────────────────────────────────────────
-- Supabase calls this BEFORE creating any new account, so a stranger's account is never created at all.
-- The owner points the dashboard at it (Authentication → Hooks → Before User Created); until then the public
-- one below hands every call to it.
create or replace function foundation.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from foundation.members m
             where m.email = lower(trim(event -> 'user' ->> 'email'))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This account is not on the guest list.'));
end $$;
revoke execute on function foundation.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function foundation.hook_before_user_created(jsonb) to supabase_auth_admin;

-- ── The public doors (compatibility wrappers, §15.4) ──────────────────────────────────────────────────
-- Today's apps call these by these names. Each hands straight to its foundation twin. They stay until both
-- apps have moved, and are then removed as their own step.
create or replace function public.current_email()
returns text language sql stable security definer set search_path = '' as $$
  select foundation.current_email()
$$;
revoke execute on function public.current_email() from public, anon;
grant execute on function public.current_email() to authenticated;

-- Its answer gains a column (the member ID), and Postgres can't change a function's answer in place.
drop function if exists public.my_member();
create function public.my_member()
returns table (id uuid, email text, name text, role text)
language sql stable security definer set search_path = '' as $$
  select * from foundation.my_member()
$$;
revoke execute on function public.my_member() from public, anon;
grant execute on function public.my_member() to authenticated;

create or replace function public.member_directory()
returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select * from foundation.directory()
$$;
revoke execute on function public.member_directory() from public, anon;
grant execute on function public.member_directory() to authenticated;

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select foundation.hook_before_user_created(event)
$$;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
