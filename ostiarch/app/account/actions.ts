"use server";
import { redirect } from "next/navigation";
import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { OstiarchError, requestChange } from "@/lib/ostiarch";

export type LeaveState = { error: string | null };

// "Leave the guest list": leaving goes through the one change path (kind "leave"), then sign out.
// If the database refuses (an App owner can't leave until they hand the app over), its own words are shown.
export async function leaveAccount(): Promise<LeaveState> {
  try {
    await requestChange("leave", null, {});
  } catch (e) {
    if (e instanceof OstiarchError) return { error: e.message };
    return { error: "Something went wrong. Nothing was changed." };
  }
  // The person HAS left. If signing out then fails (a network blip), that must not look like a failure:
  // try once more to clear this browser's session, and either way show "You've left the guest list".
  // (Leaving already removed their access; the door sends a non-guest away from every page but /not-invited.)
  try {
    await (await createServerSupabase()).auth.signOut({ scope: "local" });
  } catch {
    try { await (await createServerSupabase()).auth.signOut({ scope: "local" }); } catch { /* nothing more to clear */ }
  }
  redirect("/login?reason=left");
}
