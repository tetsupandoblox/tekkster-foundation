"use server";
import { redirect } from "next/navigation";
import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { OstiarchError, requestChange } from "@/lib/ostiarch";

export type LeaveState = { error: string | null };

// "Delete my account": leaving goes through the one change path (kind "leave"), then sign out.
// If the database refuses (an App owner can't leave until they hand the app over), its own words are shown.
export async function leaveAccount(): Promise<LeaveState> {
  try {
    await requestChange("leave", null, {});
  } catch (e) {
    if (e instanceof OstiarchError) return { error: e.message };
    return { error: "Something went wrong. Nothing was changed." };
  }
  await (await createServerSupabase()).auth.signOut();
  redirect("/login");
}
