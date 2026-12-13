-- 0010_app_addresses.sql — foundation 0.7.1: Ostiarch launches your apps (follow-up to Ostiarch phase 1, 13 Dec 2026).
-- 0007 gave every app an address column, seeded empty, and no change kind could fill it. So Ostiarch's "Your apps" could
-- only show each app's name as plain text: no way to click through to the app. This adds:
--   1. A new change kind on the one change path: request_change('set_app_address', app, {address}). The platform owner,
--      or that app's own App owner, may set or clear an app's address. Logged, one line, like every other change.
--   2. my_account() also says the caller's role KEY in each app (role), beside its label, so a screen can tell an App owner
--      without trusting a label (a custom role could be labelled "App owner").
--   3. Data: the foundation app is now called Ostiarch (its id stays foundation), and the three seed apps get their
--      addresses, but only where none is set yet.
-- 0007, 0008 and 0009 are applied live and never change: request_change and my_account are re-created here whole, with
-- everything they did before kept exactly, and the one new branch or key added.
-- Every check here is written so that "unknown" (null) refuses, as in 0008.
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. set_app_address {address} ────────────────────────────────────────────────────────────────────────
-- What counts as an address (the database is the lock; Ostiarch's lib/links.ts safeLink only decides what to show as a
-- link, and agrees with this). Null when the address is fine, else the plain words of the problem. The address is the
-- trimmed text; the caller turns an empty one into "clear it" before asking.
--   - at most 300 characters;
--   - only plain printable ASCII characters (! to ~): so no spaces, tabs or line breaks, and no accented, look-alike or
--     invisible characters anywhere (a right-to-left override or a zero-width space could make the shown text lie);
--   - no backslash, and no @ at all (so never a user@ part: a link that hides a different site behind a name before the @);
--   - either https:// and an internet name with at least one dot (an optional :port, then an optional path), or, for the
--     laptop, http://localhost:<port> or http://127.0.0.1:<port>. Nothing else: no javascript:, no plain http to anywhere.
--     The scheme, localhost and 127.0.0.1 are written in lower case; a site name may use capitals.
--   - a port, when given, is 1 to 65535.
-- Every character class below is a plain ASCII range (compared by code point), never a locale class such as [:space:],
-- so the answer is the same on every database whatever its locale: the function is truly immutable.
-- Ostiarch's lib/links.ts (addressProblem) applies the same rule; ostiarch/lib/address-cases.ts lists the cases both are
-- held to (its unit test, and block addresses0010 of the scratch suite against this function).
create or replace function foundation.app_address_problem(p_address text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  port text;
begin
  if p_address is null then
    return null;
  end if;
  if length(p_address) > 300 then
    return 'An app''s address is at most 300 characters.';
  end if;
  if p_address !~ '^[!-~]+$' then
    return 'An app''s address has no spaces, and only plain characters (no accented or invisible ones).';
  end if;
  if p_address ~ '[\\@]' then
    return 'An app''s address has no backslash and no at sign (never a name before the site).';
  end if;
  if not (p_address ~ '^https://([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(:[0-9]{1,5})?([/?#].*)?$'
          or p_address ~ '^http://(localhost|127\.0\.0\.1):[0-9]{1,5}([/?#].*)?$') then
    return 'An app''s address starts with https:// and a site name (or, on the laptop, http://localhost:<port> or http://127.0.0.1:<port>).';
  end if;
  port := substring(p_address from '^[A-Za-z]+://[^/:?#]+:([0-9]+)');
  if port is not null and not (port::integer between 1 and 65535) then
    return 'An app''s address has a port from 1 to 65535.';
  end if;
  return null;
end $$;

-- set_app_address {address}: the platform owner, or the App owner of that app (its app_owner square), and nobody else
-- (not an Admin, not the App owner of another app, not a Member), whatever capabilities a role is ticked with: an
-- address decides where everyone's "Your apps" link goes, so it stays with whoever owns the app.
-- Who may is asked FIRST, before the app is looked up, so someone who may not hears the same words whether or not the
-- app exists: nothing about other apps leaks. Then: the app must exist and be active (a retired app is refused, 22023).
-- address: text or null. Trimmed; empty or null clears it. Otherwise app_address_problem's rules, refused with 22023.
-- Setting the address it already has is REFUSED (22023, "nothing to change"), never logged: the log stays a list of
-- real changes (as transfer_app_owner refuses "already the App owner"). Refused the same way whether set or clear.
-- Logged as one line: kind set_app_address, the app, no subject, detail {address, from_address} (the new address and the
-- one before, each null when there was none).
create or replace function foundation.apply_set_app_address(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  allowed boolean;
  given text;
  was text;
  problem text;
begin
  allowed := me is not null and (coalesce(foundation.is_platform_owner(), false)
    or exists (select 1 from foundation.role_assignments r where r.app = p_app and r.role = 'app_owner' and r.member_id = me));
  if not coalesce(allowed, false) then
    -- Names a role, not a capability (review M10): no capability grants this, on purpose, so there is none to name.
    raise exception using errcode = '42501',
      message = 'Not allowed: only the App owner of ' || coalesce(p_app, '(no app named)') || ', or the platform owner, sets its address.';
  end if;
  perform foundation.require_details('set_app_address', p_detail, array['address']);
  if p_app is null or not exists (select 1 from foundation.apps a where a.id = p_app and a.status = 'active') then
    raise exception using errcode = '22023', message = 'set_app_address needs the id of an app that exists and is not retired.';
  end if;
  if jsonb_typeof(p_detail -> 'address') not in ('string', 'null') then
    raise exception using errcode = '22023', message = 'set_app_address''s address is text, or null to clear it.';
  end if;
  given := nullif(trim(p_detail ->> 'address'), '');
  problem := foundation.app_address_problem(given);
  if problem is not null then
    raise exception using errcode = '22023', message = problem;
  end if;
  select a.address into was from foundation.apps a where a.id = p_app;
  if given is not distinct from was then
    raise exception using errcode = '22023', message = 'That is already the address of ' || p_app || ': nothing to change.';
  end if;
  update foundation.apps a set address = given where a.id = p_app;
  return foundation.log_change('set_app_address', p_app, null, jsonb_build_object('address', given, 'from_address', was));
end $$;

-- ── The one change path, re-created with the new branch (0008's, every other line unchanged) ──────────────
-- Refuses other isolation levels, then strangers (before the lock, so nobody who isn't a guest can queue on it). Takes
-- the log's lock, so two changes never interleave; then hands the request to its kind. Setting values
-- are designed, not built (§5.10): refused. Any other kind: refused.
create or replace function foundation.request_change(kind text, app text, detail jsonb)
returns bigint language sql security definer set search_path = '' as $$
  select foundation.require_read_committed();
  select foundation.refuse_change('Not allowed: only a current guest can ask for a change.') where foundation.caller_member_id() is null;
  select pg_advisory_xact_lock(hashtext('foundation.change_log'));
  select case $1
    when 'whitelist' then foundation.apply_whitelist($2, $3)
    when 'set_role' then foundation.apply_set_role($2, $3)
    when 'remove_from_guest_list' then foundation.apply_remove_from_guest_list($2, $3)
    when 'leave' then foundation.apply_leave($2, $3)
    when 'new_role' then foundation.apply_new_role($2, $3)
    when 'role_capability' then foundation.apply_role_capability($2, $3)
    when 'add_app' then foundation.apply_add_app($2, $3)
    when 'transfer_app_owner' then foundation.apply_transfer_app_owner($2, $3)
    when 'set_app_address' then foundation.apply_set_app_address($2, $3)
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- ── 2. my_account(): the role key beside its label (0009's, otherwise unchanged) ─────────────────────────
-- The caller's own name and email, and the apps they can use (can(app, 'use')), each with their role there (role: its key,
-- such as app_owner; role_label: as shown; both null if they use it with no square of their own: the platform owner in an
-- app nobody gave them a role in), and whether they are the platform owner. Null for anyone who isn't a current guest.
create or replace function foundation.my_account()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', m.name, 'email', m.email, 'is_platform_owner', coalesce(foundation.is_platform_owner(), false), 'apps', coalesce((
           select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'address', a.address, 'role', r.role, 'role_label', ro.label) order by a.name, a.id)
             from foundation.apps a
             left join foundation.role_assignments r on r.app = a.id and r.member_id = m.id
             left join foundation.roles ro on ro.app = r.app and ro.role = r.role
            where coalesce(foundation.can(a.id, 'use'), false)), '[]'::jsonb))
    from foundation.members m
   where m.id = foundation.caller_member_id() and m.left_at is null
$$;

-- ── Who may call what ───────────────────────────────────────────────────────────────────────────────────
-- Nobody but their owner. (create or replace keeps a function's rights; they are taken back again anyway, so this file
-- says on its own who may call what.) public.request_change and public.my_account are 0008's and 0009's, unchanged.
revoke execute on function foundation.app_address_problem(text), foundation.apply_set_app_address(text, jsonb),
  foundation.request_change(text, text, jsonb), foundation.my_account() from public, anon, authenticated, service_role;

-- ── 3. Data: the platform's name, and the seed apps' addresses ──────────────────────────────────────────
-- Owner-approved (13 Dec 2026), in a migration like 0007's seed rows, and like them not written to the change log (the
-- migration ledger records it). The foundation app is shown as Ostiarch; its id stays foundation, which every rule names.
-- tekkster.works's own seed; the clean-install release turns this into a setting. Only an address nobody has set yet is
-- filled: one set through set_app_address (or by add_app) is never overwritten.
update foundation.apps set name = 'Ostiarch' where id = 'foundation';
update foundation.apps set address = 'https://ostiarch.tekkster.works' where id = 'foundation' and address is null;
update foundation.apps set address = 'https://palimpath.tekkster.works' where id = 'palimpath' and address is null;
update foundation.apps set address = 'https://vehiclecomparo.tekkster.works' where id = 'vehiclecomparo' and address is null;
