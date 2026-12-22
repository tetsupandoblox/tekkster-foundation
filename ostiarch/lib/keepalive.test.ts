// The daily keep-awake job (0.8.2), driven as a plain function with a stand-in for the database call, plus what
// vercel.json and the route file say. Made-up password throughout.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { EXACT_PUBLIC_PATHS } from './door.ts';
import { handleKeepalive, type PingResult } from './keepalive.ts';

const SECRET = 'made-up-password';
const ask = (authorization?: string) =>
  new Request('https://ostiarch.example.invalid/api/keepalive', { headers: authorization === undefined ? {} : { authorization } });
// A stand-in database: counts its calls, and answers (or throws) as told.
function database(answer: PingResult | Error) {
  const db = { calls: 0, ping: async () => { db.calls++; if (answer instanceof Error) throw answer; return answer; } };
  return db;
}
const awake: PingResult = { data: 1, error: null };
// What the job wrote to the server's log (and nothing reaches the test's own output).
function serverLog(t: TestContext) {
  const log = t.mock.method(console, 'error', () => {});
  return () => log.mock.calls.map((c) => c.arguments.join(' ')).join('\n');
}

test('keepalive: no password set on the server is 401 for everyone, the log says so, and the database is not called', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const unset of [undefined, '']) for (const given of [undefined, '', 'Bearer ', 'Bearer undefined', `Bearer ${SECRET}`]) {
    const db = database(awake);
    log.mock.resetCalls();
    const res = await handleKeepalive(ask(given), unset, db.ping);
    assert.equal(res.status, 401, `${unset} / ${given}`);
    assert.deepEqual(await res.json(), { ok: false });
    assert.equal(db.calls, 0);
    assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['keepalive: CRON_SECRET is not set']]);
  }
});
test('keepalive: no header, or a wrong password (same length, shorter, longer, no "Bearer"), is 401, nothing is logged, and the database is not called', async (t) => {
  const logged = serverLog(t);
  for (const given of [undefined, '', 'Bearer made-up-passworD', 'Bearer made-up', `Bearer ${SECRET}x`, SECRET]) {
    const db = database(awake);
    const res = await handleKeepalive(ask(given), SECRET, db.ping);
    assert.equal(res.status, 401, String(given));
    assert.deepEqual(await res.json(), { ok: false });
    assert.equal(db.calls, 0, String(given));
  }
  assert.equal(logged(), '');
});
test('keepalive: the right password and the answer 1 is 200 { ok: true }, with one database call', async () => {
  const db = database(awake);
  const res = await handleKeepalive(ask(`Bearer ${SECRET}`), SECRET, db.ping);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(db.calls, 1);
});
test('keepalive: a database error is 502; its message goes to the server log, never into the answer', async (t) => {
  const logged = serverLog(t);
  const res = await handleKeepalive(ask(`Bearer ${SECRET}`), SECRET, database({ data: null, error: { message: 'inner detail' } }).ping);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { ok: false });
  assert.match(logged(), /inner detail/);
});
test('keepalive: an error is 502 even when an answer of 1 comes with it', async (t) => {
  serverLog(t);
  assert.equal((await handleKeepalive(ask(`Bearer ${SECRET}`), SECRET, database({ data: 1, error: { message: 'x' } }).ping)).status, 502);
});
test('keepalive: any answer but 1 is 502, and the log says so', async (t) => {
  const logged = serverLog(t);
  for (const data of [null, undefined, 0, 2, '1', true, [1]]) {
    const res = await handleKeepalive(ask(`Bearer ${SECRET}`), SECRET, database({ data, error: null }).ping);
    assert.equal(res.status, 502, String(data));
    assert.deepEqual(await res.json(), { ok: false });
  }
  assert.match(logged(), /unexpected answer/);
});
test('keepalive: a thrown error (network, missing settings) is 502, logged and not told', async (t) => {
  const logged = serverLog(t);
  const res = await handleKeepalive(ask(`Bearer ${SECRET}`), SECRET, database(new Error('inner detail')).ping);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { ok: false });
  assert.match(logged(), /inner detail/);
});

test('vercel.json: exactly one cron, daily, at an address the door opens exactly', () => {
  const { crons } = JSON.parse(readFileSync('ostiarch/vercel.json', 'utf8'));
  assert.deepEqual(crons, [{ path: '/api/keepalive', schedule: '0 15 * * *' }]);
  assert.ok((EXACT_PUBLIC_PATHS as readonly string[]).includes(crons[0].path));
});

// What only the source can show: the test above passes its own stand-in, so these pin the real call.
test('the route: never cached, asks keepalive() with the public key, and makes its client inside the guarded call', () => {
  const route = readFileSync('ostiarch/app/api/keepalive/route.ts', 'utf8');
  assert.match(route, /export const dynamic = "force-dynamic";/);
  assert.match(route, /handleKeepalive\(request, process\.env\.CRON_SECRET, async \(\) => \{[^]*createClient\([^]*\.rpc\("keepalive"\)/);
  assert.match(route, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  assert.match(route, /persistSession: false/);
});
test('the password is compared in constant time', () => {
  assert.match(readFileSync('ostiarch/lib/keepalive.ts', 'utf8'), /timingSafeEqual\(x, y\)/);
});
