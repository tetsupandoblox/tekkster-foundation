import { createBrowserClient } from '@supabase/ssr';
import { sharedCookieOptions } from '../cookie';

// Used inside the web page. Publishable key only — the database's row rules still apply.
// The env names stay literal, so Next inlines their values into the browser bundle.
// SUNSET(leaving-supabase): one door: the browser-side Supabase client factory (register entry 1).
export function createBrowserSupabase() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    // One sign-in for every tekkster.works app (tekkster-foundation/cookie).
    { cookieOptions: sharedCookieOptions(window.location.host) },
  );
}
