-- 0011_leave_and_requests.sql — foundation 0.8.1: leave one app, ask for Admin rights (design: docs/superpowers/specs/
-- 2026-12-13-ostiarch-0.8.1-leave-requests-handover-design.md). Until now a guest could only leave the whole guest list,
-- and asking for more responsibility happened outside the system, by message. This adds:
--   1. Two locked tables: the requests (foundation.role_requests) and the abstentions (foundation.request_abstentions).
--      One waiting request per person and app, enforced by a unique rule, not only by the code.
--   2. The note rule (request_note_problem): a short, one-line, plain-text note, with no direction marks.
--   3. Three new change kinds on the one change path, each logged as one line, like every other change:
--        request_role   {role, note}  a guest ranked below Admin in an app asks to be its Admin. The note stays with the
--                                     request; the Log line carries only its SHA-256 fingerprint, never the text.
--        cancel_request {request}     the requester takes back their own waiting request.
--        leave_app      {}            a guest removes their own role in one app (not its App owner, who hands over first).
--   4. The shared rules each kind and each read asks, so they can't disagree: request_problem (may the caller ask now?),
--      request_still_needed (has the requester's place changed since they asked?) and take_request (find a request by
--      id and app, lock it, and refuse one already answered or no longer needed). Every refusal that names a time says
--      it in UTC, to the minute (when_words): the database can't know the reader's own time zone.
-- 0001-0010 are applied live and never change: request_change is re-created here whole, with every kind it had kept
-- exactly, and the three new branches added before 'setting'.
-- Every check here is written so that "unknown" (null) refuses, as in 0008. Every new function runs with its caller's
-- rights; the only definer touched is request_change, re-created.
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The tables, locked ───────────────────────────────────────────────────────────────────────────────
-- A request remembers the square it was asked from (from_role and square_set_at): if that square changes in any other
-- way (removed, made Admin directly, re-added, left the guest list), the request is no longer needed. That is computed
-- when a request is read, decided or asked again (request_still_needed), never stored by a trigger.
-- decided_at and decided_by: when it was answered and by whom (approved, declined), or cancelled and by whom; a request
-- closed as no longer needed has a time and no one.
create table foundation.role_requests (
  id            bigint generated always as identity primary key,
  member_id     uuid not null references foundation.members (id),
  app           text not null,
  role          text not null,
  note          text,
  from_role     text not null,
  square_set_at timestamptz not null,
  status        text not null default 'waiting' check (status in ('waiting', 'approved', 'declined', 'cancelled', 'no_longer_needed')),
  asked_at      timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references foundation.members (id),
  foreign key (app, role) references foundation.roles (app, role)
);
-- One waiting request per person per app: the database's own rule behind request_problem's words.
create unique index one_waiting_request on foundation.role_requests (member_id, app) where status = 'waiting';

-- Who stepped out of deciding a request (Abstain). Written by 0.8.1's later kinds; made here with the requests table.
create table foundation.request_abstentions (
  request_id bigint references foundation.role_requests (id),
  member_id  uuid references foundation.members (id),
  at         timestamptz not null default now(),
  primary key (request_id, member_id)
);

-- Locked like 0007's and 0008's tables: no rights for anyone, forced row rules, one rule for foundation_owner (who owns
-- the tables and every function that writes them, live). They are reached only through the change path.
alter table foundation.role_requests enable row level security;
alter table foundation.role_requests force row level security;
revoke all on foundation.role_requests from public, anon, authenticated, service_role;
revoke all on sequence foundation.role_requests_id_seq from public, anon, authenticated, service_role;
create policy role_requests_owner_only on foundation.role_requests for all to foundation_owner using (true) with check (true);

alter table foundation.request_abstentions enable row level security;
alter table foundation.request_abstentions force row level security;
revoke all on foundation.request_abstentions from public, anon, authenticated, service_role;
create policy request_abstentions_owner_only on foundation.request_abstentions for all to foundation_owner using (true) with check (true);

-- ── 2. The shared rules ─────────────────────────────────────────────────────────────────────────────────
-- What counts as a note (the database is the lock; Ostiarch's lib/requests.ts noteProblem agrees with this). Null when the
-- note is fine (or there is none), else the plain words of the problem.
--   - trimmed first, of plain spaces (U+0020) only: btrim(note, ' '), never a trim that strips other characters, so
--     both sides trim exactly the same (pre-flight F5). Empty after trimming means no note;
--   - at most 280 characters, counted as characters (code points), so 280 emoji are 280;
--   - none of: U+0001-U+001F (U+0000 can't be stored), U+007F-U+009F, U+061C, U+200E-U+200F, U+2028-U+2029,
--     U+202A-U+202E, U+2066-U+2069. So a note is one line, and no direction mark can make the shown text lie.
-- Every character class below is a range of code points, never a locale class, so the answer is the same on every
-- database whatever its locale: the function is truly immutable (0010's rule).
-- ostiarch/lib/note-cases.ts lists the cases both sides are held to (block requests0011 of the scratch suite).
create or replace function foundation.request_note_problem(p_note text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  given text := btrim(p_note, ' ');
begin
  if given is null or given = '' then
    return null;
  end if;
  if char_length(given) > 280 then
    return 'A note is at most 280 characters.';
  end if;
  if given ~ '[\u0001-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]' then
    return 'A note is one line of plain text: no line breaks, tabs, control characters or direction marks.';
  end if;
  return null;
end $$;

-- A time in words, for refusals: UTC, to the minute, the zone named (e.g. 13 Dec 2026, 14:05 UTC). Screens show times in
-- the reader's own zone; the database can't know it, so it names its own. Every refusal that names a time uses this.
create or replace function foundation.when_words(p_at timestamptz)
returns text language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'UTC', 'FMDD Mon YYYY, HH24:MI "UTC"')
$$;

-- Is this request still needed? Only while it is waiting, its app is active, the requester is a current guest, and their
-- square in that app is still the one they asked from (the same role, set at the same moment). Anything else reads as
-- no longer needed: false. An unknown request: false.
create or replace function foundation.request_still_needed(p_request bigint)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select q.status = 'waiting'
       and exists (select 1 from foundation.apps a where a.id = q.app and a.status = 'active')
       and exists (select 1 from foundation.members m where m.id = q.member_id and m.left_at is null)
       and exists (select 1 from foundation.role_assignments r
                    where r.member_id = q.member_id and r.app = q.app and r.role = q.from_role and r.set_at = q.square_set_at)
      from foundation.role_requests q where q.id = p_request), false)
$$;

-- May the caller ask for this role in this app now? Null when they may, else {code, words}: the refusal's error code and
-- its plain words. The rules about the ASKER, in this order (the details and the note are about the ask, and are
-- request_role's own):
--   - only Admin is asked for (the record keeps the role, so this can widen later);
--   - never for foundation (Ostiarch itself): its Admin is a platform-level role, appointed directly, on every install;
--   - the app exists and is active;
--   - the caller ranks below the app's Admin role there (so the platform owner, rank 100 everywhere, never asks), and
--     holds a square there (asking to join an app is not this);
--   - one waiting request per person and app: a still-needed waiting one is refused, naming when it was asked;
--   - after a decline, ask again only 7 days after it was decided: exact time, compared as instants, never days.
-- Writes nothing. request_role raises with its answer; my_account asks it too (0.8.1, later), so the two can't disagree.
create or replace function foundation.request_problem(p_app text, p_role text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  admin_rank integer;
  waiting_since timestamptz;
  declined_at timestamptz;
begin
  if me is null then
    return jsonb_build_object('code', '42501', 'words', 'Not allowed: only a current guest can ask for a change.');
  end if;
  if not coalesce(p_role = 'admin', false) then
    return jsonb_build_object('code', '22023', 'words', 'Only Admin rights can be asked for: request_role takes the role admin.');
  end if;
  -- foundation is never asked for: begin
  if coalesce(p_app = 'foundation', false) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: Ostiarch''s Admin is appointed directly by the platform owner, never asked for.');
  end if;
  -- foundation is never asked for: end
  if p_app is null or not exists (select 1 from foundation.apps a where a.id = p_app and a.status = 'active') then
    return jsonb_build_object('code', '22023', 'words', 'request_role needs the id of an app that exists and is not retired.');
  end if;
  select ro.rank into admin_rank from foundation.roles ro where ro.app = p_app and ro.role = 'admin';
  if not coalesce(foundation.caller_rank(p_app) < admin_rank, false) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: only someone whose role in ' || p_app || ' ranks below Admin can ask to be its Admin.');
  end if;
  if not exists (select 1 from foundation.role_assignments r where r.member_id = me and r.app = p_app) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: you can ask for Admin rights only in an app you have a role in.');
  end if;
  -- one waiting request: begin
  select q.asked_at into waiting_since from foundation.role_requests q
   where q.member_id = me and q.app = p_app and q.status = 'waiting' and foundation.request_still_needed(q.id);
  if waiting_since is not null then
    return jsonb_build_object('code', '22023',
      'words', 'You already asked on ' || coalesce(foundation.when_words(waiting_since), 'an unknown date') || '; it''s waiting.');
  end if;
  -- one waiting request: end
  select q.decided_at into declined_at from foundation.role_requests q
   where q.member_id = me and q.app = p_app and q.status = 'declined'
   order by q.decided_at desc nulls last, q.id desc limit 1;
  if coalesce(declined_at + interval '7 days' > now(), false) then
    return jsonb_build_object('code', '22023',
      'words', 'Your request was declined on ' || coalesce(foundation.when_words(declined_at), 'an unknown date')
        || '. You can ask again from ' || coalesce(foundation.when_words(declined_at + interval '7 days'), 'an unknown date') || '.');
  end if;
  return null;
end $$;

-- Find a request to act on, and lock it: by its id AND its app (and, when p_mine, only the caller's own), for update, so
-- the first answer wins. Refused, in this order:
--   - none found: 42501, one set of words whether the id doesn't exist, names another app, or (p_mine) is someone else's:
--     so a request id tells nobody anything (pre-flight F9);
--   - not waiting: "Already answered", saying how and when;
--   - no longer needed (request_still_needed).
-- Returns the row. cancel_request uses it with p_mine; 0.8.1's decide and abstain use it without, then ask their own
-- "who may" question.
create or replace function foundation.take_request(p_app text, p_request bigint, p_mine boolean)
returns foundation.role_requests language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  q foundation.role_requests;
begin
  select * into q from foundation.role_requests r
   where r.id = p_request and r.app = p_app and (not coalesce(p_mine, true) or r.member_id = me)
   for update;
  if q.id is null then
    raise exception using errcode = '42501', message = 'Not allowed: there is no such request here for you to act on.';
  end if;
  if q.status is distinct from 'waiting' then
    raise exception using errcode = '22023', message = 'Already answered: this request was '
      || case q.status when 'no_longer_needed' then 'closed as no longer needed' else q.status end
      || ' on ' || coalesce(foundation.when_words(q.decided_at), 'an unknown date') || '.';
  end if;
  if not coalesce(foundation.request_still_needed(q.id), false) then
    raise exception using errcode = '22023',
      message = 'No longer needed: the requester''s place in ' || q.app || ' has changed since they asked, so this request has closed.';
  end if;
  return q;
end $$;

-- ── 3. The three new kinds (each runs inside request_change, with its owner's rights) ───────────────────

-- request_role {role, note}: the caller asks to be the app's Admin. In this order: the details; request_problem (who may
-- ask, and when); the note rule; then any waiting request of theirs that is no longer needed is closed for good
-- (no_longer_needed), and its id kept as the line's "closed"; then the request, with the square it was asked from.
-- A still-needed waiting one was refused by request_problem; if that check were ever cut, the insert below would hit
-- one_waiting_request (23505): the database's rule stands behind the words.
-- note: text or null. Trimmed of plain spaces; empty means none. Kept with the request, never in the Log: the line has
-- note_sha256, the fingerprint of the stored note (null when there is none), so anyone who reads the Log sees that a note
-- existed and can prove later it never changed, and only the right people read the words.
-- Logged as one line: kind request_role, the app, the caller as subject, detail {request, role, note_sha256, closed}.
create or replace function foundation.apply_request_role(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  problem jsonb;
  given text;
  note_words text;
  stale bigint;
  closed bigint;
  made bigint;
begin
  perform foundation.require_details('request_role', p_detail, array['role', 'note']);
  problem := foundation.request_problem(p_app, p_detail ->> 'role');
  if problem is not null then
    raise exception using errcode = problem ->> 'code', message = problem ->> 'words';
  end if;
  if jsonb_typeof(p_detail -> 'note') not in ('string', 'null') then
    raise exception using errcode = '22023', message = 'request_role''s note is text, or null for none.';
  end if;
  given := nullif(btrim(p_detail ->> 'note', ' '), '');
  note_words := foundation.request_note_problem(given);
  if note_words is not null then
    raise exception using errcode = '22023', message = note_words;
  end if;
  select q.id into stale from foundation.role_requests q where q.member_id = me and q.app = p_app and q.status = 'waiting' for update;
  if stale is not null and not coalesce(foundation.request_still_needed(stale), false) then
    update foundation.role_requests q set status = 'no_longer_needed', decided_at = now(), decided_by = null where q.id = stale;
    closed := stale;
  end if;
  insert into foundation.role_requests (member_id, app, role, note, from_role, square_set_at)
  select me, p_app, 'admin', given, r.role, r.set_at
    from foundation.role_assignments r where r.member_id = me and r.app = p_app
  returning id into made;
  if made is null then
    raise exception using errcode = '42501', message = 'Not allowed: you can ask for Admin rights only in an app you have a role in.';
  end if;
  return foundation.log_change('request_role', p_app, me, jsonb_build_object('request', made, 'role', 'admin',
    'note_sha256', case when given is null then null else encode(sha256(convert_to(given, 'UTF8')), 'hex') end, 'closed', closed));
end $$;

-- cancel_request {request}: the requester takes back their own waiting request (take_request with p_mine: someone else's
-- request reads as no such request, before "Already answered" is ever said). It ends as cancelled, by them.
-- Logged as one line: kind cancel_request, the app, the requester as subject, detail {request}.
create or replace function foundation.apply_cancel_request(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  q foundation.role_requests;
begin
  perform foundation.require_details('cancel_request', p_detail, array['request']);
  if jsonb_typeof(p_detail -> 'request') is distinct from 'number' or (p_detail ->> 'request') !~ '^[0-9]{1,18}$' then
    raise exception using errcode = '22023', message = 'cancel_request names a request by its number.';
  end if;
  q := foundation.take_request(p_app, (p_detail ->> 'request')::bigint, true);
  update foundation.role_requests r set status = 'cancelled', decided_at = now(), decided_by = me where r.id = q.id;
  return foundation.log_change('cancel_request', p_app, me, jsonb_build_object('request', q.id));
end $$;

-- leave_app {}: the caller removes their own role in one app, and only their own. They stay on the guest list. Its App
-- owner can't (they hand the app over first, and may then leave as its Admin); that includes the platform owner and
-- foundation. The square is removed here directly: put_square refuses removing your own square, on purpose (there,
-- "ask someone else"); this kind is the one way to do it, logged as itself. Their waiting request for that app, if any,
-- ends as cancelled. A foundation square's members.role copy follows, as for every square (0007's trigger).
-- Logged as one line: kind leave_app, the app, the leaver as subject, detail {from_role, cancelled}.
create or replace function foundation.apply_leave_app(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  was text;
  cancelled bigint;
begin
  if p_detail is distinct from '{}'::jsonb then
    raise exception using errcode = '22023', message = 'leave_app takes no details: it is always you who leaves.';
  end if;
  select r.role into was from foundation.role_assignments r where r.member_id = me and r.app = p_app;
  if was is null then
    raise exception using errcode = '22023', message = 'You have no role in ' || coalesce(p_app, '(no app named)') || ' to leave.';
  end if;
  if was = 'app_owner' then
    raise exception using errcode = '42501',
      message = 'Not allowed: the App owner can''t leave ' || p_app || ': hand it over to someone else first, then leave as its Admin.';
  end if;
  delete from foundation.role_assignments r where r.member_id = me and r.app = p_app;
  update foundation.role_requests q set status = 'cancelled', decided_at = now(), decided_by = me
   where q.member_id = me and q.app = p_app and q.status = 'waiting'
  returning q.id into cancelled;
  return foundation.log_change('leave_app', p_app, me, jsonb_build_object('from_role', was, 'cancelled', cancelled));
end $$;

-- ── The one change path, re-created with the new branches (0010's, every other line unchanged) ─────────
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
    when 'request_role' then foundation.apply_request_role($2, $3)
    when 'cancel_request' then foundation.apply_cancel_request($2, $3)
    when 'leave_app' then foundation.apply_leave_app($2, $3)
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- ── Who may call what ───────────────────────────────────────────────────────────────────────────────────
-- Nobody but their owner. (create or replace keeps a function's rights; they are taken back again anyway, so this file
-- says on its own who may call what.) public.request_change is 0008's, unchanged. No bridge: no app calls any of these.
revoke execute on function foundation.request_note_problem(text), foundation.when_words(timestamptz),
  foundation.request_still_needed(bigint), foundation.request_problem(text, text), foundation.take_request(text, bigint, boolean),
  foundation.apply_request_role(text, jsonb), foundation.apply_cancel_request(text, jsonb), foundation.apply_leave_app(text, jsonb),
  foundation.request_change(text, text, jsonb) from public, anon, authenticated, service_role;
