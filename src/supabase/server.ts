import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { sharedCookieOptions } from '../cookie';

// Talks to Supabase AS THE SIGNED-IN PERSON (their cookie), so the database's row rules apply.
// Create a fresh client in every function that needs one — never share one.
// SUNSET(leaving-supabase): one door: the server-side Supabase client factory (register entry 1).
export async function createServerSupabase() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      // One sign-in for every tekkster.works app (tekkster-foundation/cookie).
      cookieOptions: sharedCookieOptions((await headers()).get('host')),
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component, which can't set cookies.
            // Safe to ignore: the app's proxy.ts refreshes the session on every request.
          }
        },
      },
    },
  );
}
