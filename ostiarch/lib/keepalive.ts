// The daily keep-awake job's decisions, as a plain function so a test can drive it without a database.
// The route (app/api/keepalive/route.ts) only supplies the password and the real database call.
// SUNSET(supabase-paid): only a free Supabase project pauses when nobody uses it (docs/sunset-register.md).
import { timingSafeEqual } from 'node:crypto';

export type PingResult = { data: unknown; error: { message: string } | null };

export async function handleKeepalive(request: Request, secret: string | undefined, ping: () => Promise<PingResult>): Promise<Response> {
  const given = request.headers.get('authorization') ?? '';
  // No password set on the server means nobody gets in, never everybody.
  // Said in the server's log: the 401 alone looks like a stranger's request.
  if (!secret) console.error('keepalive: CRON_SECRET is not set');
  if (!secret || !sameText(given, `Bearer ${secret}`)) return Response.json({ ok: false }, { status: 401 });
  try {
    const { data, error } = await ping();
    if (error) return failed(error.message);
    if (data !== 1) return failed('unexpected answer');
    return Response.json({ ok: true });
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
}

// The reason goes to the server's log only; the answer never carries the database's own words.
function failed(why: string): Response {
  console.error(`keepalive failed: ${why}`);
  return Response.json({ ok: false }, { status: 502 });
}

// Compare without leaking, through timing, how much of the password matched.
function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
