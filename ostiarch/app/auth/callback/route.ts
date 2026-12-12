import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { handleCallback } from "@/lib/callback-core";

// Google sends people back here with a one-time code. The decisions live in lib/callback-core.ts.
export async function GET(request: Request) {
  return handleCallback(request, async (code) => (await createServerSupabase()).auth.exchangeCodeForSession(code));
}
