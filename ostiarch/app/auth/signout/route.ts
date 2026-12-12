import { NextResponse } from "next/server";
import { createServerSupabase } from "tekkster-foundation/supabase/server";

// Sign out (a button posts here), then back to the login page. 303 turns the POST into a GET.
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/login", request.url), 303);
}
