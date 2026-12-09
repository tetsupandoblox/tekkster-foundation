-- 0006_signin_chokepoints_and_bridges.sql — migration safety, live step L2 (design §5.7, §5.2, §8).
-- Two changes. Behaviour is identical: only the route changes.
--   1. "Who am I" and leaving go through the master-owned sign-in chokepoints (§5.7, the owner's choice (A)).
--      Why: Supabase's sign-in tables have row rules on, and master may not pass on the right to delete from them.
--      So once foundation_owner owns these two functions (the handover, L3), they could no longer read or delete
--      sign-in records themselves: everyone would be locked out, and leaving would stop forgetting. The
--      chokepoints stay master's (db:roles made them, db/signin/chokepoints.sql); only foundation_owner may run them.
--      Each function keeps its signature, result, security mode, owner and grants: only its body changes.
--   2. The bridges onto the foundation's own objects (§5.2), granted here so the foundation decides who may
--      reference or call it: usage on the schema for both app owners, references on the guest list for
--      VehicleComparo (its member-ID foreign keys), and execute on the foundation functions the apps call.
--      Reading the guest list is no bridge: no app sees another person's email.
-- Applied the old way, as master, after db:roles setup and before the handover (§8: L1, then this, then L3).
-- SUNSET(leaving-supabase): on a database we control fully, the chokepoints fold back into these two functions
-- (docs/sunset-register.md).

-- ── 0. Refuse to start until db:roles has made the chokepoints ────────────────────────────────────────
do $check$
begin
  if to_regprocedure('foundation_signin.my_verified_email()') is null
     or to_regprocedure('foundation_signin.forget_sign_in_records(uuid, text)') is null then
    raise exception 'the sign-in chokepoints (foundation_signin) do not exist: run db:roles first (migration-safety design §8, step L1)';
  end if;
end $check$;

-- ── 1. Who am I: the caller's own verified address, from the chokepoint ──────────────────────────────
-- Exactly what 0001's body returned: the chokepoint's body is that body, moved in unchanged.
create or replace function foundation.current_email()
returns text language sql stable security definer set search_path = '' as $$
  select foundation_signin.my_verified_email()
$$;

-- ── 1. Leaving: the chokepoint forgets the leaver's sign-in records ──────────────────────────────────
-- The two deletes from 0005 now live in the chokepoint, unchanged, with old.email as its checked argument. It
-- re-checks that this member has left and that the address is on no current guest's row: both always hold here
-- (the row has just left, and an address is on one row only, so nobody else holds it).
create or replace function foundation.forget_sign_in()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.left_at is null and new.left_at is not null then
    perform foundation_signin.forget_sign_in_records(old.id, old.email);
  end if;
  return null;
end $$;

-- ── 2. The bridges for the app owners ────────────────────────────────────────────────────────────────
grant usage on schema foundation to palimpath_owner, vehiclecomparo_owner;
grant references on foundation.members to vehiclecomparo_owner;
grant execute on function foundation.is_member(), foundation.my_member(), foundation.current_email(), foundation.directory()
  to palimpath_owner, vehiclecomparo_owner;
-- The public wrappers: VehicleComparo's own functions call them (Palimpath's don't). Only signed-in visitors may
-- run them otherwise (0001).
grant execute on function public.current_email(), public.my_member() to vehiclecomparo_owner;
-- The adopted guest-list functions (public.is_member(), public.can_administer()) are VehicleComparo-born: they
-- don't exist on an empty database, so their bridge is granted by db:roles' handover, as their new owner
-- (src/db/roles.ts), not here.
