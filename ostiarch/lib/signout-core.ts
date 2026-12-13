// Signing out, as a plain function so a test can drive it without a browser or a database.
// The route (app/auth/signout/route.ts) only supplies the real sign-out call.

// Why the same-origin check: the sign-in cookie is shared across every *.tekkster.works address, so a page on a
// sibling site could send a POST here with the person's cookie attached. Only this site's own pages may sign out.
// Why scope "local": it ends THIS browser's session only. The person's sessions on other devices stay signed in.
// It does not unshare the cookie's domain: the shared cookie for *.tekkster.works is cleared in this browser, so
// the sibling apps in this browser see them as signed out too. Other devices and their own refresh tokens are untouched.
export async function handleSignOut(request: Request, signOutLocal: () => Promise<unknown>): Promise<Response> {
  const origin = request.headers.get('origin');
  // A missing Origin is let through: browsers always send Origin on a cross-origin POST, so only a same-site request
  // (or a non-browser client, which holds no one's cookie) arrives without one. Palimpath's sign-out does the same.
  if (origin && origin !== new URL(request.url).origin) return new Response('Forbidden', { status: 403 });
  await signOutLocal();
  return Response.redirect(new URL('/login', request.url), 303); // 303 turns the POST into a GET
}
