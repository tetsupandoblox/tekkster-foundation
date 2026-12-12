// The sign-in callback's decisions, as a plain function so a test can drive it without Google or a database.
// Google sends people back with a one-time code. Swap it for a session. If Supabase refused (e.g. the guest-list
// hook turned a stranger away), it sends ?error=...&error_description=... instead of a code.
// Only a short fixed CODE ever travels in an address; there is no `next` parameter, so there is no open redirect.
export type ExchangeResult = { error: unknown };

export async function handleCallback(request: Request, exchange: (code: string) => Promise<ExchangeResult>): Promise<Response> {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  if (code) {
    const { error } = await exchange(code);
    if (!error) return Response.redirect(`${origin}/`, 307);
    return back(origin, 'failed');
  }
  // The guest-list hook's refusal carries our own message; anything else is "other".
  const said = `${searchParams.get('error_description') ?? ''} ${searchParams.get('error') ?? ''}`;
  return back(origin, /guest list/i.test(said) ? 'guest-list' : 'other');
}

// Not signed in, so back to the login page, which shows fixed wording for the code.
function back(origin: string, reason: 'guest-list' | 'failed' | 'other') {
  const url = new URL('/login', origin);
  url.searchParams.set('reason', reason);
  return Response.redirect(url, 307);
}
