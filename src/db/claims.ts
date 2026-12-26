// The claims of a made-up signed-in visitor, shaped as a real session's token has them. Checks and rehearsals only: an app
// never sets who is asking. No imports, so that anything may use it.
// SUNSET(leaving-supabase): the role authenticated and the field amr (how this session began) are Supabase's (register entry 6).

// The sign-in providers that count.
export const COUNTED_PROVIDERS: readonly string[] = ['google'];

// methods: how the session began, and what was added since. A provider sign-in is 'oauth'.
export function claimsFor(id: string, email: string, methods: string[] = ['oauth']) {
  return { sub: id, email, role: 'authenticated', amr: methods.map((method) => ({ method, timestamp: 1 })) };
}
