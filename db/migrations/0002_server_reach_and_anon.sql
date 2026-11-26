-- 0002_server_reach_and_anon.sql — foundation 0.2.1 (from the final review of step 2a).
--
-- 1. The server (service_role, the secret-key role) could read and change the guest list through the API
--    while it was a table in public. After 0001 the API reaches it only through the public.members view, and
--    the view never got that grant. Nothing calls it today; this restores what the server had before the move.
grant select, insert, update, delete on public.members to service_role;

-- 2. Signed-out visitors (anon) may still hold old table privileges on the guest list from before the move.
--    Only the missing schema usage kept them out: one layer, on the table that holds the emails. Take the
--    privileges away too, on the table and the view.
revoke all on foundation.members from public, anon;
revoke all on public.members from public, anon;
