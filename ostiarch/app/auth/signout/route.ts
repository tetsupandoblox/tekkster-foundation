import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { handleSignOut } from "@/lib/signout-core";

// Sign out (a button posts here), then back to the login page. POST only: a link preview or prefetch (a GET)
// gets 405 and signs no one out. The rules live in lib/signout-core.ts (same-origin only, this browser only).
export async function POST(request: Request) {
  return handleSignOut(request, async () => (await createServerSupabase()).auth.signOut({ scope: "local" }));
}
