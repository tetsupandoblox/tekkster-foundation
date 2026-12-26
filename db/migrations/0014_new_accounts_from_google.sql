-- 0014_new_accounts_from_google.sql — foundation 0.9.0: what the sign-up hook asks before a new account is made.
-- With this file, a new account comes only from a sign-in with a provider that counts, whose address is on the guest list.
-- Everyone else gets one refusal, word for word 0001's, whatever the reason.
-- The hook is asked about a new account, not about a sign-in added to one, and it doesn't decide who is recognised.
-- 0001-0012 never change. A migration made after this one takes a higher number.
-- SUNSET(leaving-supabase): the hook, its event and the role supabase_auth_admin are Supabase's (register entry 7), and so
-- are the API roles anon and authenticated (entry 6).

create or replace function foundation.hook_before_user_created(event jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', '') in ('google') -- THE PROVIDERS THAT COUNT
     and exists (select 1 from foundation.members m
                 where m.email = lower(trim(event -> 'user' ->> 'email'))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This account is not on the guest list.'));
end $$;
-- create or replace keeps a function's rights. They are given again, as 0001 has them, so this file says on its own who
-- may call it.
revoke execute on function foundation.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function foundation.hook_before_user_created(jsonb) to supabase_auth_admin;
