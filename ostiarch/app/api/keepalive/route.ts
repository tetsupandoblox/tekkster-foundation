import { createClient } from "@supabase/supabase-js";
import { handleKeepalive } from "@/lib/keepalive";

// SUNSET(supabase-paid): the daily keep-awake job (docs/sunset-register.md).
// Vercel calls this once a day (vercel.json) so the free Supabase project doesn't pause. Vercel sends
// "Authorization: Bearer <CRON_SECRET>" by itself. The door lets this exact address through (lib/door.ts):
// the route guards itself. The decisions live in lib/keepalive.ts.
export const dynamic = "force-dynamic"; // a remembered answer would wake nothing

export async function GET(request: Request) {
  // The client is made inside the call, so in this route missing settings answer 502 like any other failure. (On the
  // site the door needs the same two settings, and fails first.)
  // Signed out on purpose: the public key and no session. keepalive() is open to signed-out callers.
  return handleKeepalive(request, process.env.CRON_SECRET, async () => {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    return supabase.rpc("keepalive");
  });
}
