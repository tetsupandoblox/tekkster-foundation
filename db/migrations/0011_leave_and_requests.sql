-- 0011_leave_and_requests.sql — foundation 0.8.1: leave one app, ask for Admin rights (design: docs/superpowers/specs/
-- 2026-12-13-ostiarch-0.8.1-leave-requests-handover-design.md). Until now a guest could only leave the whole guest list,
-- and asking for more responsibility happened outside the system, by message. This adds:
--   1. Two locked tables: the requests (foundation.role_requests) and the abstentions (foundation.request_abstentions).
--      One waiting request per person and app, enforced by a unique rule, not only by the code.
--   2. The shared rules each kind and each read asks, so they can't disagree. The note rule (request_note_problem): a
--      short, one-line, plain-text note, with no direction marks. request_problem (may the caller ask now?),
--      request_still_needed (has the requester's place changed since they asked?) and take_request (find a request by
--      id and app, lock it, and refuse one already answered or no longer needed). Every refusal that names a time says
--      it in UTC, to the minute (when_words): the database can't know the reader's own time zone. And (2b) the deciding
--      rules: may_decide (the one "who decides" rule, held to set_role's), deciders_left and abstain_problem.
--   3. Five new change kinds on the one change path, each logged as one line, like every other change:
--        request_role   {role, note}  a guest ranked below Admin in an app asks to be its Admin. The note stays with the
--                                     request; the Log line carries only its SHA-256 fingerprint, never the text.
--        cancel_request {request}     the requester takes back their own waiting request.
--        leave_app      {}            a guest removes their own role in one app (not its App owner, who hands over first).
--        decide_request {request, decision}  someone who could give that role directly approves or declines. Approve
--                                     gives it through set_role's own rules, and its one line holds the role change.
--        abstain_request {request}    a decider steps out, for good. Never the platform owner (the final stop), and never
--                                     the last decider left ("It's on you"), so someone always decides.
--   4. Ostiarch's reads: ostiarch_requests() (a new public doorway: the waiting requests the signed-in person could
--      decide, with who abstained), and my_account() re-created with each app's request state (request, may_request).
--      Both ask the shared rules above, never a copy of them, so a screen and a refusal can't disagree.
-- 0001-0010 are applied live and never change: request_change and my_account are re-created here whole, with everything
-- they did before kept exactly, the five new branches added before 'setting', and the two new keys added.
-- Every check here is written so that "unknown" (null) refuses, as in 0008. Every new rule runs with its caller's
-- rights; the definers are the two reads (foundation.ostiarch_requests and its public doorway) and the two re-created
-- (request_change and my_account).
-- SUNSET(leaving-supabase): the grants and revokes name Supabase's API roles anon, authenticated and service_role (register entry 6).

-- ── 1. The tables, locked ───────────────────────────────────────────────────────────────────────────────
-- A request remembers the square it was asked from (from_role and square_set_at): if that square changes in any other
-- way (removed, made Admin directly, re-added, left the guest list), the request is no longer needed. That is computed
-- when a request is read, decided or asked again (request_still_needed), never stored by a trigger.
-- decided_at and decided_by: when it was answered and by whom (approved, declined), or cancelled and by whom; a request
-- closed as no longer needed has a time and no one.
-- Every time here is clock_timestamp(): the moment the row is written, inside request_change's lock, so the times follow
-- the real order of the changes. now() is when the transaction began, which can be before another change took the lock
-- first (and in one long transaction, such as the scratch suite, every now() is the same).
create table foundation.role_requests (
  id            bigint generated always as identity primary key,
  member_id     uuid not null references foundation.members (id),
  app           text not null,
  role          text not null,
  note          text,
  from_role     text not null,
  square_set_at timestamptz not null,
  status        text not null default 'waiting' check (status in ('waiting', 'approved', 'declined', 'cancelled', 'no_longer_needed')),
  asked_at      timestamptz not null default clock_timestamp(),
  decided_at    timestamptz,
  decided_by    uuid references foundation.members (id),
  foreign key (app, role) references foundation.roles (app, role)
);
-- One waiting request per person per app: the database's own rule behind request_problem's words.
create unique index one_waiting_request on foundation.role_requests (member_id, app) where status = 'waiting';

-- Who stepped out of deciding a request (Abstain): written by abstain_request, read by deciders_left and abstain_problem.
create table foundation.request_abstentions (
  request_id bigint references foundation.role_requests (id),
  member_id  uuid references foundation.members (id),
  at         timestamptz not null default clock_timestamp(),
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
--   - after a decline, ask again only 7 days after it was decided: exact time, compared as instants, never days. Compared
--     with now(), the asking transaction's start, which is never earlier than the boundary it is judged against.
-- Writes nothing. request_role raises with its answer; my_account asks it too (may_request), so the two can't disagree.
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
-- Returns the row. cancel_request uses it with p_mine; decide_request and abstain_request use it without, then ask their
-- own "who may" question (may_decide).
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

-- ── 2b. Who decides, and who may abstain ────────────────────────────────────────────────────────────────
-- Is this member the platform owner? 0007's is_platform_owner, asked for any member rather than the caller: the App owner
-- of the app foundation. Null-safe: an unknown member is false.
create or replace function foundation.member_is_platform_owner(p_member uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(exists (select 1 from foundation.role_assignments r
                           where r.app = 'foundation' and r.role = 'app_owner' and r.member_id = p_member), false)
$$;

-- Who could decide this request: the one rule, used by the checks here and by Ostiarch's reads, so they can't disagree.
-- The app is active (a retired app has no deciders: can() says no there, for everyone), and the member is a current
-- guest who is not the requester, and either the platform owner, or someone whose square in that app holds a role that:
--   - holds manage_people there;
--   - ranks at least the asked-for role (Admin), and at least the requester's current role;
--   - holds every capability the asked-for role holds there.
-- These are set_role's own rules (0008's put_square, with apply_set_role's manage_people), asked for any member rather
-- than the caller: whoever this says yes to could give that person the role directly today. It ignores abstentions (it
-- says who COULD decide; deciders_left and abstain_problem count those). An unknown member or request: false.
create or replace function foundation.may_decide(p_member uuid, p_request bigint)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((
    select exists (select 1 from foundation.apps a where a.id = q.app and a.status = 'active')
       and exists (select 1 from foundation.members m where m.id = p_member and m.left_at is null)
       and q.member_id is distinct from p_member
       and (foundation.member_is_platform_owner(p_member)
            or exists (
              select 1 from foundation.role_assignments mine
                join foundation.roles my_role on my_role.app = mine.app and my_role.role = mine.role
               where mine.member_id = p_member and mine.app = q.app
                 and exists (select 1 from foundation.role_capabilities rc
                              where rc.app = mine.app and rc.role = mine.role and rc.capability = 'manage_people')
                 and my_role.rank >= (select ro.rank from foundation.roles ro where ro.app = q.app and ro.role = q.role)
                 and my_role.rank >= coalesce((select ro.rank from foundation.role_assignments theirs
                                                 join foundation.roles ro on ro.app = theirs.app and ro.role = theirs.role
                                                where theirs.member_id = q.member_id and theirs.app = q.app), 0)
                 -- you can't give what you don't have: begin
                 and not exists (select 1 from foundation.role_capabilities need
                                  where need.app = q.app and need.role = q.role
                                    and not exists (select 1 from foundation.role_capabilities have
                                                     where have.app = mine.app and have.role = mine.role
                                                       and have.capability = need.capability))
                 -- you can't give what you don't have: end
            ))
      from foundation.role_requests q where q.id = p_request), false)
$$;

-- How many could still decide this request: current guests for whom may_decide says yes and who haven't abstained.
-- Only the platform owner and people with a square in the request's app can be among them, so only they are asked.
create or replace function foundation.deciders_left(p_request bigint)
returns integer language sql stable set search_path = '' as $$
  select count(*)::integer
    from foundation.members m
   where m.left_at is null
     and (exists (select 1 from foundation.role_assignments r
                   join foundation.role_requests q on q.app = r.app
                  where q.id = p_request and r.member_id = m.id)
          or foundation.member_is_platform_owner(m.id))
     and foundation.may_decide(m.id, p_request)
     and not exists (select 1 from foundation.request_abstentions a where a.request_id = p_request and a.member_id = m.id)
$$;

-- May this member abstain from this request now? Null when they may, else {code, words}. In this order:
--   - not someone who could decide (may_decide): the same words as a request that doesn't exist (take_request's), so
--     the answer tells nobody anything;
--   - already abstained: abstaining is final;
--   - the platform owner never abstains: the final stop, so someone can always decide even if every Admin leaves;
--   - the last decider who hasn't abstained can't: "It's on you". Asked inside request_change's lock, with the request
--     row locked (take_request), so two people can't both abstain and leave nobody.
-- Writes nothing. abstain_request raises with its answer; ostiarch_requests asks it too (may_abstain), so the two can't
-- disagree.
create or replace function foundation.abstain_problem(p_member uuid, p_request bigint)
returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if not coalesce(foundation.may_decide(p_member, p_request), false) then
    return jsonb_build_object('code', '42501', 'words', 'Not allowed: there is no such request here for you to act on.');
  end if;
  if exists (select 1 from foundation.request_abstentions a where a.request_id = p_request and a.member_id = p_member) then
    return jsonb_build_object('code', '42501',
      'words', 'You abstained from this request, and abstaining is final: the others who can decide will answer it.');
  end if;
  -- the platform owner never abstains: begin
  if coalesce(foundation.member_is_platform_owner(p_member), false) then
    return jsonb_build_object('code', '42501',
      'words', 'Not allowed: the platform owner can''t abstain: you are the final stop, so someone can always decide. Approve or decline it.');
  end if;
  -- the platform owner never abstains: end
  -- the last decider can't abstain: begin
  if not coalesce(foundation.deciders_left(p_request) > 1, false) then
    return jsonb_build_object('code', '42501',
      'words', 'It''s on you: you are the last person left who can decide this request, so you can''t abstain. Approve or decline it.');
  end if;
  -- the last decider can't abstain: end
  return null;
end $$;

-- ── 3. The five new kinds (each runs inside request_change, with its owner's rights) ────────────────────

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
    update foundation.role_requests q set status = 'no_longer_needed', decided_at = clock_timestamp(), decided_by = null where q.id = stale;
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
  update foundation.role_requests r set status = 'cancelled', decided_at = clock_timestamp(), decided_by = me where r.id = q.id;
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
  update foundation.role_requests q set status = 'cancelled', decided_at = clock_timestamp(), decided_by = me
   where q.member_id = me and q.app = p_app and q.status = 'waiting'
  returning q.id into cancelled;
  return foundation.log_change('leave_app', p_app, me, jsonb_build_object('from_role', was, 'cancelled', cancelled));
end $$;

-- decide_request {request, decision}: approve or decline someone's waiting request. In this order (pre-flight F4):
--   1. manage_people in the named app (require_capability). It says nothing about any request, and it gives "the decider
--      lost a power" its own reason;
--   2. the details;
--   3. take_request, not only the caller's own: the request by id and app, locked, then "Already answered" and "No longer
--      needed" (never repeated here, F9);
--   4. not someone who could decide (may_decide): the same words as a request that doesn't exist. After the stale check,
--      so a decider whose power changed because the request went stale (the requester was handed the app) still reads
--      "No longer needed";
--   5. already abstained: abstaining is final, so no Approve or Decline after it.
-- Approve then gives the role through put_square, set_role's own rules, so its refusals come through word for word; the
-- request ends approved. Decline ends it declined (the requester may ask again 7 days later: request_problem).
-- Logged as one line: kind decide_request, the app, the requester as subject. Approve: {request, decision, role,
-- from_role}, the line holding the role change too (no set_role line); Decline: {request, decision, role}.
create or replace function foundation.apply_decide_request(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  decision text;
  q foundation.role_requests;
  was text;
begin
  perform foundation.require_capability(p_app, 'manage_people');
  perform foundation.require_details('decide_request', p_detail, array['request', 'decision']);
  if jsonb_typeof(p_detail -> 'request') is distinct from 'number' or (p_detail ->> 'request') !~ '^[0-9]{1,18}$' then
    raise exception using errcode = '22023', message = 'decide_request names a request by its number.';
  end if;
  decision := p_detail ->> 'decision';
  if jsonb_typeof(p_detail -> 'decision') is distinct from 'string' or not coalesce(decision in ('approve', 'decline'), false) then
    raise exception using errcode = '22023', message = 'decide_request''s decision is approve or decline.';
  end if;
  q := foundation.take_request(p_app, (p_detail ->> 'request')::bigint, false);
  if not coalesce(foundation.may_decide(me, q.id), false) then
    raise exception using errcode = '42501', message = 'Not allowed: there is no such request here for you to act on.';
  end if;
  if exists (select 1 from foundation.request_abstentions a where a.request_id = q.id and a.member_id = me) then
    raise exception using errcode = '42501',
      message = 'You abstained from this request, and abstaining is final: the others who can decide will answer it.';
  end if;
  if decision = 'approve' then
    select r.role into was from foundation.role_assignments r where r.member_id = q.member_id and r.app = p_app;
    perform foundation.put_square(p_app, q.member_id, q.role, me);
    update foundation.role_requests r set status = 'approved', decided_at = clock_timestamp(), decided_by = me where r.id = q.id;
    return foundation.log_change('decide_request', p_app, q.member_id,
      jsonb_build_object('request', q.id, 'decision', 'approve', 'role', q.role, 'from_role', was));
  end if;
  update foundation.role_requests r set status = 'declined', decided_at = clock_timestamp(), decided_by = me where r.id = q.id;
  return foundation.log_change('decide_request', p_app, q.member_id,
    jsonb_build_object('request', q.id, 'decision', 'decline', 'role', q.role));
end $$;

-- abstain_request {request}: the caller steps out of deciding someone's waiting request, visibly and for good. Steps 1-3
-- as decide_request's; then abstain_problem (who could decide, already abstained, the platform owner, the last decider),
-- raised with its own code and words. The request stays waiting for the others.
-- Logged as one line: kind abstain_request, the app, the requester as subject, detail {request}.
create or replace function foundation.apply_abstain_request(p_app text, p_detail jsonb)
returns bigint language plpgsql set search_path = '' as $$
declare
  me uuid := foundation.caller_member_id();
  q foundation.role_requests;
  problem jsonb;
begin
  perform foundation.require_capability(p_app, 'manage_people');
  perform foundation.require_details('abstain_request', p_detail, array['request']);
  if jsonb_typeof(p_detail -> 'request') is distinct from 'number' or (p_detail ->> 'request') !~ '^[0-9]{1,18}$' then
    raise exception using errcode = '22023', message = 'abstain_request names a request by its number.';
  end if;
  q := foundation.take_request(p_app, (p_detail ->> 'request')::bigint, false);
  problem := foundation.abstain_problem(me, q.id);
  if problem is not null then
    raise exception using errcode = problem ->> 'code', message = problem ->> 'words';
  end if;
  insert into foundation.request_abstentions (request_id, member_id) values (q.id, me);
  return foundation.log_change('abstain_request', p_app, q.member_id, jsonb_build_object('request', q.id));
end $$;

-- ── 4. Ostiarch's reads ─────────────────────────────────────────────────────────────────────────────────
-- The requests the caller could decide: one row per waiting request that is still needed (request_still_needed) and
-- that may_decide says the caller could decide. A request they abstained from stays listed (so they see it is still
-- waiting), with i_abstained. Nobody else's: the requester never sees their own here (may_decide says no to them), and
-- someone with no power over it sees nothing. Oldest first.
--   app_name, requester_name: the app's name, and the requester's name as the screens show it (display_name).
--   note: the requester's note, or null. Only deciders read it: it is never in the Log.
--   abstained: who else abstained (never the caller), by display_name, in the order they abstained (then by name, for
--     two at the same moment). The caller's own abstention is i_abstained alone, so the screen never names them twice.
--   i_abstained: the caller abstained.
--   on_you: the caller hasn't abstained, and is the one decider left who hasn't (deciders_left = 1): "It's on you".
--   may_abstain: abstain_problem says yes for the caller now (the same rule abstain_request refuses with).
-- No new eyes: may_decide asks for the app to be active and for manage_people there (or the platform owner), and a
-- still-needed request's requester has a square there; so may_see_member(requester) is already true for every row's
-- caller. Each abstainer was a decider, with a square there, when they abstained; block requests0011 holds both, row by
-- row. An abstainer who later loses their place (removed, or left the app) still shows by name: names are kept in
-- history, as on the Log's lines (the owner's ruling of 11 Dec 2026), and display_name says "(left)" for a former guest.
-- That name may be one the caller can't otherwise see; it is nothing more than the Log already shows.
create or replace function foundation.ostiarch_requests()
returns table (id bigint, app text, app_name text, requester_name text, note text, asked_at timestamptz, abstained text[],
               i_abstained boolean, on_you boolean, may_abstain boolean)
language sql stable security definer set search_path = '' as $$
  with me as (select foundation.caller_member_id() as member_id),
  mine as (
    select q.id, q.app, a.name as app_name, q.member_id, q.note, q.asked_at,
           exists (select 1 from foundation.request_abstentions x where x.request_id = q.id and x.member_id = me.member_id) as i_abstained
      from foundation.role_requests q
      join foundation.apps a on a.id = q.app
     cross join me
     where me.member_id is not null
       and q.status = 'waiting'
       and coalesce(foundation.request_still_needed(q.id), false)
       -- only those who could decide it: begin
       and coalesce(foundation.may_decide(me.member_id, q.id), false)
       -- only those who could decide it: end
       )
  select r.id, r.app, r.app_name, foundation.display_name(r.member_id), r.note, r.asked_at,
         coalesce((select array_agg(foundation.display_name(x.member_id) order by x.at, foundation.display_name(x.member_id))
                     from foundation.request_abstentions x where x.request_id = r.id and x.member_id <> me.member_id), '{}'::text[]),
         r.i_abstained,
         not r.i_abstained and coalesce(foundation.deciders_left(r.id) = 1, false),
         foundation.abstain_problem(me.member_id, r.id) is null
    from mine r cross join me
   order by r.asked_at, r.id
$$;

-- my_account(): 0010's, unchanged, and two more keys on each app (0.8.1):
--   request: the caller's newest request there (the highest id), or null: {id, status, note, asked_at, decided_at,
--     ask_again_from}. status is the stored one, except a waiting request that is no longer needed reads no_longer_needed
--     (request_still_needed), so the screen never offers Cancel on one. ask_again_from: decided_at + 7 days for a
--     decline (exact time: request_problem's rule), else null. Every time is a timestamptz, so the JSON holds a full ISO
--     time with its offset, never a date string: the screen shows it in the reader's own zone.
--   may_request: request_problem says yes for Admin there now (the same rule request_role refuses with). Never for
--     foundation, never for the platform owner, never while a still-needed request waits or within 7 days of a decline.
create or replace function foundation.my_account()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', m.name, 'email', m.email, 'is_platform_owner', coalesce(foundation.is_platform_owner(), false), 'apps', coalesce((
           select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'address', a.address, 'role', r.role, 'role_label', ro.label,
                    'request', (select jsonb_build_object('id', q.id,
                                         'status', case when q.status = 'waiting' and not coalesce(foundation.request_still_needed(q.id), false)
                                                        then 'no_longer_needed' else q.status end,
                                         'note', q.note, 'asked_at', q.asked_at, 'decided_at', q.decided_at,
                                         'ask_again_from', case when q.status = 'declined' then q.decided_at + interval '7 days' end)
                                  from foundation.role_requests q where q.member_id = m.id and q.app = a.id
                                 order by q.id desc limit 1),
                    'may_request', foundation.request_problem(a.id, 'admin') is null) order by a.name, a.id)
             from foundation.apps a
             left join foundation.role_assignments r on r.app = a.id and r.member_id = m.id
             left join foundation.roles ro on ro.app = r.app and ro.role = r.role
            where coalesce(foundation.can(a.id, 'use'), false)), '[]'::jsonb))
    from foundation.members m
   where m.id = foundation.caller_member_id() and m.left_at is null
$$;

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
    when 'decide_request' then foundation.apply_decide_request($2, $3)
    when 'abstain_request' then foundation.apply_abstain_request($2, $3)
    when 'setting' then foundation.refuse_change('App settings can''t be changed yet: not yet (design §5.10).')
    else foundation.refuse_change('Not allowed: unknown kind of change.')
  end
$$;

-- ── Who may call what ───────────────────────────────────────────────────────────────────────────────────
-- Nobody but their owner. (create or replace keeps a function's rights; they are taken back again anyway, so this file
-- says on its own who may call what.) public.request_change and public.my_account are 0008's and 0009's, unchanged. No
-- bridge: no app calls any of these.
revoke execute on function foundation.request_note_problem(text), foundation.when_words(timestamptz),
  foundation.request_still_needed(bigint), foundation.request_problem(text, text), foundation.take_request(text, bigint, boolean),
  foundation.apply_request_role(text, jsonb), foundation.apply_cancel_request(text, jsonb), foundation.apply_leave_app(text, jsonb),
  foundation.member_is_platform_owner(uuid), foundation.may_decide(uuid, bigint), foundation.deciders_left(bigint),
  foundation.abstain_problem(uuid, bigint), foundation.apply_decide_request(text, jsonb), foundation.apply_abstain_request(text, jsonb),
  foundation.request_change(text, text, jsonb), foundation.ostiarch_requests(), foundation.my_account()
  from public, anon, authenticated, service_role;

-- ── The public doorway: signed-in visitors only (Ostiarch, with the person's own session), as 0009's ──────
-- Never anon, the server or the apps.
create or replace function public.ostiarch_requests()
returns table (id bigint, app text, app_name text, requester_name text, note text, asked_at timestamptz, abstained text[],
               i_abstained boolean, on_you boolean, may_abstain boolean)
language sql stable security definer set search_path = '' as $$
  select * from foundation.ostiarch_requests()
$$;
revoke execute on function public.ostiarch_requests() from public, anon, service_role;
grant execute on function public.ostiarch_requests() to authenticated;

-- ── The apps row: the foundation's public objects gain the doorway (as db/roles/ownership.ts does), as 0009 did ──
update foundation.apps
   set public_objects = public_objects || array(select d from unnest(array['ostiarch_requests']) d where not (d = any (public_objects)))
 where id = 'foundation';
