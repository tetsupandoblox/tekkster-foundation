// The door. Runs before every page request. The decision itself lives in lib/door.ts (pure, tested);
// this file only asks the foundation who is there and carries out the answer.
// A convenience, not the lock: pages re-check, and the database's own rules are the real lock.
import { NextResponse, type NextRequest } from "next/server";
import { proxySession } from "tekkster-foundation/proxy";
import { memberFor } from "tekkster-foundation/member";
import { decide, isManagerPath, redirectStatus } from "@/lib/door";

export async function proxy(request: NextRequest) {
  // A fresh sign-in-aware client per request, with the shared cookie for every tekkster.works app.
  const session = proxySession(request);

  // Nothing may run between proxySession and getClaims (inside memberFor):
  // that call refreshes the session. Skipping it logs people out at random.
  const { signedIn, member } = await memberFor<{ id: string }>(session.supabase);

  const path = request.nextUrl.pathname;
  const isGuest = !!member;
  // Only the manager pages (/people, /settings and below) need to know whether this person manages any app:
  // no apps means they go back to Apps (/). Every other path skips the question.
  let hasApps = false;
  if (signedIn && isGuest && isManagerPath(path)) {
    const { data } = await session.supabase.rpc("ostiarch_apps");
    hasApps = Array.isArray(data) && data.length > 0; // an error counts as none: fails toward Apps
  }

  const verdict = decide({ path, signedIn, isGuest, hasApps });
  if (verdict.action !== "redirect") return session.next();
  const redirect = session.redirect(verdict.to); // carries any refreshed sign-in cookies in its headers
  // A non-GET (a signed-out POST to /auth/signout) must be answered 303, or the browser re-sends the POST to /login.
  return redirectStatus(request.method) === 303 ? new NextResponse(null, { status: 303, headers: redirect.headers }) : redirect;
}

export const config = {
  // Every path except Next.js's own build folders (/_next/static/…, /_next/image…)
  // and exactly /favicon.ico. Paths that merely END in .png etc. are NOT skipped.
  matcher: ["/((?!_next/static/|_next/image|favicon\\.ico$).*)"],
};
