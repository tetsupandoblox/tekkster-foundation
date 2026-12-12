import { NextResponse } from "next/server";
import { createServerSupabase } from "tekkster-foundation/supabase/server";

// Google sends people back here with a one-time code. Swap it for a session.
// If Supabase refused (e.g. the guest-list hook turned a stranger away), it sends
// ?error=…&error_description=… instead of a code.
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}/`);
    return back(origin, "failed");
  }
  // The guest-list hook's refusal carries our own message; anything else is "other".
  const said = `${searchParams.get("error_description") ?? ""} ${searchParams.get("error") ?? ""}`;
  return back(origin, /guest list/i.test(said) ? "guest-list" : "other");
}

// Not signed in, so back to the login page. Only a short CODE travels in the address; the page shows fixed wording for it.
function back(origin: string, reason: "guest-list" | "failed" | "other") {
  const url = new URL("/login", origin);
  url.searchParams.set("reason", reason);
  return NextResponse.redirect(url);
}
