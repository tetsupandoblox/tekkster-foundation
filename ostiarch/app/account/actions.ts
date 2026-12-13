"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createServerSupabase } from "tekkster-foundation/supabase/server";
import { memberFor } from "tekkster-foundation/member";
import { OstiarchError, requestChange } from "@/lib/ostiarch";
import { leaveAppFor, stepDownFor } from "@/lib/account";
import { fail, type ChangeState } from "@/lib/change-state";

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

// "Step down to Member" in one app (0.8.0). The only thing taken from the browser is the app.
// Who is stepping down is read here, on the server (memberFor), and the role sent is always 'member'
// (lib/account.ts stepDownFor), so a forged post can't name someone else or another role. kind "set_role".
export async function stepDown(app: string): Promise<ChangeState> {
  let ownId: string | null = null;
  try {
    const { member } = await memberFor<{ id: string }>(await createServerSupabase());
    ownId = typeof member?.id === "string" ? member.id : null;
  } catch (e) { return fail(e); }
  const result = await stepDownFor(app, ownId, requestChange);
  if (result.done) {
    revalidatePath("/account");
    revalidatePath("/people");
  }
  return result;
}

// "Leave this app" (0.8.1): the caller's own role in one app goes; they stay on the guest list. kind "leave_app".
// The only thing taken from the browser is the app; who is leaving is the database's caller, never sent (lib/account.ts
// leaveAppFor). Leaving can take away the People & Roles tab and its count, so the layout is refreshed too (F16).
export async function leaveApp(app: string): Promise<ChangeState> {
  const result = await leaveAppFor(app, requestChange);
  if (result.done) {
    revalidatePath("/account");
    revalidatePath("/people");
    revalidatePath("/");
    revalidatePath("/", "layout");
  }
  return result;
}
