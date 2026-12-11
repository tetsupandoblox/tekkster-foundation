-- 0007_apps_roles_capabilities.sql — Ostiarch phase 1, Task 1 (ostiarch-design §5.1, §6.1–§6.3, §6.2b, §6.7).
-- Who may do what, per app, decided by the database. Additive: nothing an app calls today changes meaning.
--   1. Apps are rows: the ownership map (db/roles/ownership.ts) as data, with a status.
--   2. Per app: roles (App owner, Admin, Member), capabilities (a closed list), and which role has which.
--   3. Role assignments ("squares"): one role per person per app. Day one keeps everyone's access identical.
--   4. can(app, capability): the one question. can_use(app) = can(app, 'use'). Unknown anything, a former guest or
--      no sign-in: no, never an error. Public doorways for signed-in visitors and the apps' own functions.
--   5. members.role becomes a read-only copy of the person's role in the foundation app.
--   6. Leaving takes the person's squares with them; an App owner can't leave until the app is handed over.
--   7. Who may read a guest-list row: yourself; the platform owner; an Admin of an app the person has a role in.
-- "Who is asking?" is answered only here (§6.7): every function below asks caller_member_id(), which asks
-- current_email(), which alone reads the sign-in system (through the chokepoint, 0006).
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. Apps are rows ────────────────────────────────────────────────────────────────────────────────────
create table foundation.apps (
  id             text primary key check (id ~ '^[a-z][a-z0-9_]*$'),
  name           text not null,
  address        text,
  schemas        text[] not null default '{}',
  public_objects text[] not null default '{}',
  ledger         text,
  status         text not null default 'active' check (status in ('active', 'retired')),
  created_at     timestamptz not null default now()
);

-- ── 2. Roles, capabilities, and which role has which ────────────────────────────────────────────────────
-- App owner and Admin are rows like any other role; rank orders them (higher is more).
create table foundation.roles (
  app   text not null references foundation.apps (id),
  role  text not null check (role ~ '^[a-z][a-z0-9_]*$'),
  label text not null,
  rank  integer not null,
  primary key (app, role)
);
-- The closed list (design.md §8.2): a name not here is unknown, and can() says no to it.
create table foundation.capabilities (
  app        text not null references foundation.apps (id),
  capability text not null check (capability ~ '^[a-z][a-z0-9_]*$'),
  label      text not null,
  primary key (app, capability)
);
create table foundation.role_capabilities (
  app        text not null,
  role       text not null,
  capability text not null,
  primary key (app, role, capability),
  foreign key (app, role) references foundation.roles (app, role),
  foreign key (app, capability) references foundation.capabilities (app, capability)
);

-- ── 3. Role assignments: one role per person per app ────────────────────────────────────────────────────
create table foundation.role_assignments (
  member_id uuid not null references foundation.members (id),
  app       text not null,
  role      text not null,
  set_at    timestamptz not null default now(),
  set_by    uuid references foundation.members (id),
  primary key (member_id, app),
  foreign key (app, role) references foundation.roles (app, role)
);
-- One App owner per app, handed over rather than shared (§5.1). The platform owner is the App owner of foundation.
create unique index one_app_owner on foundation.role_assignments (app) where role = 'app_owner';

-- ── The locks (design.md S14) ───────────────────────────────────────────────────────────────────────────
-- No rights for visitors or the server: these tables are reached only through the functions below. Row rules are
-- forced, so they bind even the tables' owner. Each table has ONE rule, for foundation_owner only, because that is
-- who owns the tables and the functions live (0007 is applied as foundation_owner, which can't skip row rules):
-- without it, every function below would read nothing and quietly answer no (the scratch suite shows exactly that).
-- Before the handover the owner is master, which skips row rules anyway.
alter table foundation.apps enable row level security;
alter table foundation.apps force row level security;
revoke all on foundation.apps from public, anon, authenticated, service_role;
create policy apps_owner_only on foundation.apps for all to foundation_owner using (true) with check (true);

alter table foundation.roles enable row level security;
alter table foundation.roles force row level security;
revoke all on foundation.roles from public, anon, authenticated, service_role;
create policy roles_owner_only on foundation.roles for all to foundation_owner using (true) with check (true);

alter table foundation.capabilities enable row level security;
alter table foundation.capabilities force row level security;
revoke all on foundation.capabilities from public, anon, authenticated, service_role;
create policy capabilities_owner_only on foundation.capabilities for all to foundation_owner using (true) with check (true);

alter table foundation.role_capabilities enable row level security;
alter table foundation.role_capabilities force row level security;
revoke all on foundation.role_capabilities from public, anon, authenticated, service_role;
create policy role_capabilities_owner_only on foundation.role_capabilities for all to foundation_owner using (true) with check (true);

alter table foundation.role_assignments enable row level security;
alter table foundation.role_assignments force row level security;
revoke all on foundation.role_assignments from public, anon, authenticated, service_role;
create policy role_assignments_owner_only on foundation.role_assignments for all to foundation_owner using (true) with check (true);

-- ── 4. Who is asking, and may they? ─────────────────────────────────────────────────────────────────────
-- The caller's member ID: a current guest (not a former one) with the caller's verified address. Else null.
-- The "left_at is null" here, and in may_read_member below, is defence in depth: a former guest's row has no email
-- (0003's former_guest_shape) and leaving deletes their sign-in, so nothing can match them anyway. The filters keep
-- that true if either of those two ever changed (the scratch suite proves each filter by lifting the shape rule).
create or replace function foundation.caller_member_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.id from foundation.members m where m.email = foundation.current_email() and m.left_at is null
$$;

-- The platform owner is the one App owner of the app foundation.
create or replace function foundation.is_platform_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from foundation.role_assignments r
                  where r.app = 'foundation' and r.role = 'app_owner' and r.member_id = foundation.caller_member_id())
$$;

-- The one question (§6.3). Yes only for a capability registered for an active app, and only if the caller is the
-- platform owner or holds a role there that has it ticked. Anything unknown, a retired app, a former guest (who has
-- no caller_member_id) or no sign-in: false, never null and never an error.
create or replace function foundation.can(app text, capability text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select exists (select 1 from foundation.apps a
                     join foundation.capabilities c on c.app = a.id
                    where a.id = $1 and a.status = 'active' and c.capability = $2)
       and (foundation.is_platform_owner()
            or exists (select 1 from foundation.role_assignments r
                         join foundation.role_capabilities rc on rc.app = r.app and rc.role = r.role
                        where r.member_id = foundation.caller_member_id() and r.app = $1 and rc.capability = $2))
  ), false)
$$;

create or replace function foundation.can_use(app text)
returns boolean language sql stable security definer set search_path = '' as $$
  select foundation.can($1, 'use')
$$;

revoke execute on function foundation.caller_member_id(), foundation.is_platform_owner(), foundation.can(text, text),
  foundation.can_use(text) from public, anon, authenticated, service_role;
-- The bridges (src/db/bridges.ts, BRIDGES_0007): each app's own functions and row rules ask these (§6.2b).
grant execute on function foundation.can(text, text), foundation.can_use(text) to palimpath_owner, vehiclecomparo_owner;

-- The public doorways: only public is reachable from the websites. Signed-in visitors and the apps; never anon.
create or replace function public.can(app text, capability text)
returns boolean language sql stable security definer set search_path = '' as $$
  select foundation.can($1, $2)
$$;
revoke execute on function public.can(text, text) from public, anon, service_role;
grant execute on function public.can(text, text) to authenticated, palimpath_owner, vehiclecomparo_owner;

create or replace function public.can_use(app text)
returns boolean language sql stable security definer set search_path = '' as $$
  select foundation.can_use($1)
$$;
revoke execute on function public.can_use(text) from public, anon, service_role;
grant execute on function public.can_use(text) to authenticated, palimpath_owner, vehiclecomparo_owner;

-- ── 5. members.role: a read-only copy of the person's foundation role ───────────────────────────────────
-- It stays until both apps have moved to can() (§6.2): my_member(), public.members and VehicleComparo's checks read it.
-- App owner of foundation reads "owner", Admin of foundation "admin", anything else "member".
create or replace function foundation.role_copy_for(member uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case (select r.role from foundation.role_assignments r where r.member_id = $1 and r.app = 'foundation')
           when 'app_owner' then 'owner' when 'admin' then 'admin' else 'member' end
$$;

-- The only writer: when a foundation square is added, changed or taken away, the copy follows, in the same
-- transaction. The flag tells the guard below that the write is this one; it is switched off again straight after.
-- Former guests are frozen (0003), and leaving already set their copy to "member": they are left alone.
create or replace function foundation.copy_member_role()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  was text := current_setting('foundation.role_sync', true);
begin
  foreach who in array array[case when tg_op in ('UPDATE', 'DELETE') and old.app = 'foundation' then old.member_id end,
                              case when tg_op in ('INSERT', 'UPDATE') and new.app = 'foundation' then new.member_id end] loop
    continue when who is null;
    perform pg_catalog.set_config('foundation.role_sync', 'on', true);
    update foundation.members m set role = foundation.role_copy_for(who)
     where m.id = who and m.left_at is null and m.role is distinct from foundation.role_copy_for(who);
    perform pg_catalog.set_config('foundation.role_sync', coalesce(was, ''), true);
  end loop;
  return null;
end $$;
create trigger role_assignments_copy_member_role after insert or update or delete on foundation.role_assignments
  for each row execute function foundation.copy_member_role();

-- The guard: any other write to members.role is refused, whoever makes it. Even with the flag on, the new value
-- must be what the squares say: the flag can't make a role up. Two writes need no flag: a new guest arrives as
-- "member" (they hold no square yet), and leaving resets the copy to "member" (their squares go with them, below).
create or replace function foundation.member_role_is_a_copy()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.role is not distinct from old.role then return new; end if;
  if tg_op = 'INSERT' and new.role = 'member' then return new; end if;
  if tg_op = 'UPDATE' and old.left_at is null and new.left_at is not null and new.role = 'member' then return new; end if;
  if coalesce(current_setting('foundation.role_sync', true), '') = 'on' and new.role = foundation.role_copy_for(new.id) then
    return new;
  end if;
  raise exception using errcode = '42501',
    message = 'members.role is a copy of the person''s role in the foundation app: change their role assignment instead (it needs manage_roles in foundation).';
end $$;
create trigger members_role_is_a_copy before insert or update on foundation.members
  for each row execute function foundation.member_role_is_a_copy();

-- ── 6. Leaving takes the person's squares with them (controller's ruling B) ────────────────────────────
-- So no former guest ever holds a square. An App owner can't leave, or be made to, until the app is handed over:
-- every app keeps exactly one App owner (§5.1). A table-level rule, so every way of leaving obeys it.
create or replace function foundation.app_owner_hands_over_first()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owned text;
begin
  if old.left_at is null and new.left_at is not null then
    select string_agg(r.app, ', ' order by r.app) into owned
      from foundation.role_assignments r where r.member_id = old.id and r.role = 'app_owner';
    if owned is not null then
      raise exception using errcode = '42501',
        message = 'An App owner can''t leave: hand the app over to someone else first (App owner of: ' || owned || ').';
    end if;
  end if;
  return new;
end $$;
create trigger members_app_owner_hands_over_first before update on foundation.members
  for each row execute function foundation.app_owner_hands_over_first();

create or replace function foundation.forget_squares()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.left_at is null and new.left_at is not null then
    delete from foundation.role_assignments r where r.member_id = old.id;
  end if;
  return null;
end $$;
create trigger members_forget_squares after update on foundation.members
  for each row execute function foundation.forget_squares();

revoke execute on function foundation.role_copy_for(uuid), foundation.copy_member_role(), foundation.member_role_is_a_copy(),
  foundation.app_owner_hands_over_first(), foundation.forget_squares() from public, anon, authenticated, service_role;

-- ── 7. Who may read a row of the guest list ─────────────────────────────────────────────────────────────
-- Yourself; the platform owner, every current guest; anyone with manage_people in an app the person has a role in.
-- A former guest (no email) is never readable by anyone. Replaces 0004's "owner or admin". Keeps its grant.
create or replace function foundation.may_read_member(member_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select member_email = foundation.current_email()
      or exists (select 1 from foundation.members t
                  where t.email = member_email and t.left_at is null
                    and (foundation.is_platform_owner()
                         or exists (select 1 from foundation.role_assignments theirs
                                     where theirs.member_id = t.id and foundation.can(theirs.app, 'manage_people'))))
$$;

-- ── Seeds: the three apps, exactly the ownership map ────────────────────────────────────────────────────
-- Held to db/roles/ownership.ts by the scratch suite (block access0007).
insert into foundation.apps (id, name, schemas, public_objects, ledger) values
  ('foundation', 'Foundation', '{foundation}',
   '{members,current_email,my_member,member_directory,hook_before_user_created,leave_guest_list,can,can_use,check_one_owner,guard_members,transfer_ownership,is_member,can_administer,can_manage_admins}',
   'foundation.applied_migrations'),
  ('palimpath', 'Palimpath', '{palimpath,palimpath_ops}', '{}', 'palimpath_ops.applied_migrations'),
  ('vehiclecomparo', 'VehicleComparo', '{ops}',
   '{ai_spend,comparison_vehicles,comparisons,fields,fill_jobs,settings,used_prices,value_history,variant_trees,vehicle_photos,vehicle_values,vehicles,can_edit_values,can_set_cap,log_value_change,stamp_author,guard_human_edits,spend_this_month,month_resets_at,keepalive}',
   'ops.applied_migrations');

insert into foundation.roles (app, role, label, rank)
select a.id, r.role, r.label, r.rank
  from foundation.apps a
 cross join (values ('app_owner', 'App owner', 100), ('admin', 'Admin', 50), ('member', 'Member', 10)) r (role, label, rank);

insert into foundation.capabilities (app, capability, label)
select a.id, c.capability, c.label
  from foundation.apps a
 cross join (values ('use', 'Use the app'), ('manage_people', 'Manage people'), ('manage_roles', 'Manage roles'),
                    ('read_log', 'Read the log')) c (capability, label);
insert into foundation.capabilities (app, capability, label) values
  ('foundation', 'manage_apps', 'Manage apps'),
  ('foundation', 'manage_guest_list', 'Manage the guest list');

-- The default ticks: Member uses; Admin also manages people and reads the log; App owner has every capability.
insert into foundation.role_capabilities (app, role, capability)
select c.app, 'member', c.capability from foundation.capabilities c where c.capability = 'use'
union all
select c.app, 'admin', c.capability from foundation.capabilities c where c.capability in ('use', 'manage_people', 'read_log')
union all
select c.app, 'app_owner', c.capability from foundation.capabilities c;

-- Day one (§5.1): owner → App owner of all three apps; admin → Admin and member → Member of the two apps, nothing in
-- foundation. Everyone's access stays exactly what it was. Two owners would stop here, at one_app_owner.
insert into foundation.role_assignments (member_id, app, role)
select m.id, a.id, case m.role when 'owner' then 'app_owner' when 'admin' then 'admin' else 'member' end
  from foundation.members m
 cross join foundation.apps a
 where m.left_at is null and (a.id <> 'foundation' or m.role = 'owner');
