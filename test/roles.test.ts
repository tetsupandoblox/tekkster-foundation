// db:roles (migration-safety design §5.1, §5.2, §5.7, §8 L1): the pure parts. The SQL builders and the ownership
// map are checked here; the database path (setup twice, handover, undo) is rehearsed on scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// pg's own SCRAM client: the verifier passwordSql stores must accept the proof pg computes from the password.
import { createRequire } from 'node:module';
type ScramSession = { clientNonce: string; response: string; serverSignature?: string };
const sasl = createRequire(import.meta.url)('pg/lib/crypto/sasl.js') as {
  startSession(mechanisms: string[]): ScramSession;
  continueSession(session: ScramSession, password: string, serverData: string): Promise<void>;
};
import {
  CHOKEPOINTS_FILE, CLOSING_SQL, confirmLiveProblem, fingerprintRows, handoverSql, LEDGER_OWNER_SQL, newPasswordProblem, onSupabaseProblem, OWNERS, parseRolesArgs, passwordSql, runAsOneTransaction, setupSql, signInRuleStop, splitSql, undoSql, type OwnershipMap, type RolesArgs,
} from '../src/db/roles.ts';
import { runRolesCommand } from '../src/db/roles-cli.ts';
import { compareSignInFunctions, signInBodies } from '../src/db/sign-in-functions.ts';
import { describeDbError, FOUNDATION_DIR } from '../src/db/connect.ts';
import { OWNERSHIP } from '../db/roles/ownership.ts';
import { TAKEN_BACK } from '../src/db/bridges.ts';
import { ADOPTED_PUBLIC, PUBLIC_WRAPPERS } from '../src/db/fence.ts';

const SETUP = setupSql();
const ALL = SETUP.join(';\n');
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

// ---- setupSql ----

test('the owners are the three agreed ones', () => {
  assert.deepEqual([...OWNERS], ['foundation', 'palimpath', 'vehiclecomparo']);
});

test('setup creates each owner role (no login, no inherit, no row-rule skipping) only if it does not exist', () => {
  for (const o of OWNERS) {
    const stmt = SETUP.find((s) => s.includes(`create role ${o}_owner `));
    assert.ok(stmt, `${o}_owner is created`);
    assert.match(stmt!, new RegExp(`create role ${o}_owner nologin noinherit nobypassrls;`));
    assert.match(stmt!, new RegExp(`if not exists \\(select 1 from pg_roles where rolname = '${o}_owner'\\)`));
  }
});

test('setup creates each deploy login (login, no inherit, no row-rule skipping) only if it does not exist', () => {
  for (const o of OWNERS) {
    const stmt = SETUP.find((s) => s.includes(`create role ${o}_deploy `));
    assert.ok(stmt, `${o}_deploy is created`);
    assert.match(stmt!, new RegExp(`create role ${o}_deploy login noinherit nobypassrls;`));
    assert.match(stmt!, new RegExp(`if not exists \\(select 1 from pg_roles where rolname = '${o}_deploy'\\)`));
  }
});

test('an existing role with the wrong powers is refused, not silently kept', () => {
  for (const o of OWNERS) {
    const stmt = SETUP.find((s) => s.includes(`create role ${o}_owner `))!;
    assert.match(stmt, /rolsuper/);
    assert.match(stmt, /rolbypassrls/);
    assert.match(stmt, /raise exception/);
  }
});

test('each deploy login may only step into its own owner; master may step in too; neither inherits', () => {
  for (const o of OWNERS) {
    assert.ok(SETUP.includes(`grant ${o}_owner to ${o}_deploy with inherit false, set true`), `${o}_deploy → ${o}_owner`);
    assert.ok(SETUP.includes(`grant ${o}_owner to postgres with set true, inherit false`), `postgres → ${o}_owner`);
  }
  // No deploy login is granted anything else: no other role, no object right.
  for (const m of ALL.matchAll(/grant\s+([\w ,]+?)\s+to\s+(\w+_deploy)\b/g)) {
    assert.equal(m[1], m[2].replace(/_deploy$/, '_owner'), `only its own owner is granted to ${m[2]} (saw: grant ${m[1]})`);
  }
  for (const m of ALL.matchAll(/\bon\b[^;]*?\bto\s+([\w, ]*_deploy\b)/g)) assert.fail(`an object right is granted to a deploy login: ${m[0]}`);
});

test('setup holds no password anywhere', () => {
  assert.doesNotMatch(ALL, /password/i);
});

test('each owner role starts locked: new functions are not runnable by everyone', () => {
  for (const o of OWNERS) {
    const at = SETUP.indexOf(`alter default privileges for role ${o}_owner revoke execute on functions from public`);
    assert.ok(at > 0, `${o}_owner's default`);
    // Run as the owner itself: master can't change another role's defaults without inheriting it.
    assert.equal(SETUP[at - 1], `set role ${o}_owner`);
    assert.equal(SETUP[at + 1], 'reset role');
  }
});

test('create on schema public goes to foundation_owner, and to vehiclecomparo_owner only while it owns nothing there', () => {
  const got = [...ALL.matchAll(/grant create on schema public to ([\w, ]+)/g)].flatMap((m) => m[1].split(/\s*,\s*/)).sort();
  assert.deepEqual(got, ['foundation_owner', 'vehiclecomparo_owner']);
  assert.ok(SETUP.includes('grant create on schema public to foundation_owner'));
  const vc = SETUP.filter((s) => s.includes('grant create on schema public to vehiclecomparo_owner'));
  assert.equal(vc.length, 1);
  // The grant stands behind one question per kind of thing it may own there: tables, functions, types.
  for (const [cat, ns, owner] of [['pg_class', 'relnamespace', 'relowner'], ['pg_proc', 'pronamespace', 'proowner'], ['pg_type', 'typnamespace', 'typowner']])
    assert.ok(vc[0].includes(`not exists (select 1 from pg_catalog.${cat} where ${ns} = 'public'::pg_catalog.regnamespace and ${owner} = pg_catalog.to_regrole('vehiclecomparo_owner'))`), cat);
  assert.doesNotMatch(ALL, /grant [\w, ]*create[\w, ]* on schema public to [\w, ]*palimpath/);
});

test('the closing takes back exactly two rights, and setup takes back the one everyone has', () => {
  const all = CLOSING_SQL.join('\n');
  assert.equal(CLOSING_SQL.length, 2);
  assert.deepEqual([...all.matchAll(/\brevoke\b[^;']*/g)].map((m) => m[0]), ['revoke temporary on database %I from public', 'revoke create on schema public from vehiclecomparo_owner']);
  assert.doesNotMatch(all, /\bgrant\b/);
  assert.ok(SETUP.includes(CLOSING_SQL[0]), 'a fresh install takes the temporary right from everyone too');
  assert.doesNotMatch(ALL, /grant [^;]*\btemp(orary)?\b/i);
  // The right the check stops expecting is the one the closing takes back.
  assert.deepEqual(TAKEN_BACK, { grantee: 'vehiclecomparo_owner', kind: 'schema', object: 'public', privilege: 'CREATE' });
});

test("each owner's ledger exists with fingerprint and applied_by, and the owner may read and add to it (nothing else)", () => {
  for (const o of OWNERS) {
    const ledger = OWNERSHIP.ledgers[o];
    const [schema] = ledger.split('.');
    assert.ok(SETUP.some((s) => s.includes(`create schema if not exists ${schema}`)), `${schema} schema`);
    assert.ok(SETUP.some((s) => s.includes(`create table ${ledger} (`)), `${ledger} created if missing`);
    for (const col of ['fingerprint', 'applied_by'])
      assert.ok(SETUP.some((s) => s.includes(`alter table ${ledger} add column ${col} text`)), `${ledger}.${col}`);
    assert.ok(SETUP.some((s) => s.includes(`grant usage on schema ${schema} to ${o}_owner`)), `usage on ${schema}`);
    assert.ok(SETUP.some((s) => s.includes(`grant select, insert on ${ledger} to ${o}_owner`)), `select, insert on ${ledger}`);
  }
  assert.doesNotMatch(ALL, /grant [^;]*\b(update|delete|truncate|all)\b[^;]* on [\w.]*applied_migrations/);
});

test('the ledgers are those the runners read', () => {
  assert.deepEqual(OWNERSHIP.ledgers, {
    foundation: 'foundation.applied_migrations', palimpath: 'palimpath_ops.applied_migrations', vehiclecomparo: 'ops.applied_migrations',
  });
});

test('setup includes the sign-in chokepoints, master-owned, runnable by foundation_owner only', () => {
  assert.ok(SETUP.some((s) => /^create schema if not exists foundation_signin/.test(s)));
  assert.ok(SETUP.some((s) => /^create or replace function foundation_signin\.my_verified_email\(\)\s+returns text/.test(s)));
  assert.ok(SETUP.some((s) => /^create or replace function foundation_signin\.forget_sign_in_records\(member uuid, email text\)\s+returns void/.test(s)));
  for (const fn of ['my_verified_email()', 'forget_sign_in_records(uuid, text)']) {
    assert.ok(SETUP.includes(`revoke all on function foundation_signin.${fn} from public, anon, authenticated, service_role`), `${fn} revoked`);
    assert.ok(SETUP.includes(`grant execute on function foundation_signin.${fn} to foundation_owner`), `${fn} granted`);
  }
  const execGrants = [...ALL.matchAll(/grant execute on function foundation_signin\.[^;]*? to ([\w, ]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(execGrants)], ['foundation_owner']);
  // Both run as their owner with an empty search path, and say why they exist.
  for (const s of SETUP.filter((x) => /^create or replace function foundation_signin\./.test(x))) {
    assert.match(s, /security definer set search_path = ''/);
  }
});

test("the chokepoints file says why it exists, at the top and at each function (SUNSET(leaving-supabase))", () => {
  const file = readFileSync(CHOKEPOINTS_FILE, 'utf8');
  const header = file.slice(0, file.indexOf('create schema'));
  assert.match(header, /SUNSET\(leaving-supabase\)/, 'in the header');
  for (const fn of ['my_verified_email', 'forget_sign_in_records']) {
    const at = file.indexOf(`create or replace function foundation_signin.${fn}`);
    const before = file.slice(file.lastIndexOf('── ', at), at);
    assert.match(before, /SUNSET\(leaving-supabase\)/, `beside ${fn}`);
  }
});

test("the chokepoints' schema must be master's: setup stops if it exists with another owner", () => {
  const at = SETUP.indexOf('create schema if not exists foundation_signin');
  assert.ok(at >= 0);
  assert.match(SETUP[at + 1], /^do /);
  assert.match(SETUP[at + 1], /nspname = 'foundation_signin' and nspowner = 'postgres'::regrole/);
  assert.match(SETUP[at + 1], /raise exception/);
});

// After the handover master has no rights on the app schemas (only Supabase's pg_read_all_data, which db:roles
// must not lean on), and naming schema.table needs usage on the schema. So setup and fingerprint find ledgers
// through the catalog (no rights needed) and check rights by OID.
const QUALIFIED_LOOKUP = /'[a-z_]+\.[a-z_]+'::regclass|to_regclass\(|has_table_privilege\([^)]*'[a-z_]+\.[a-z_]+'/;
test('setup and fingerprint never resolve a ledger by its schema-qualified name to look at it', () => {
  for (const s of SETUP) assert.doesNotMatch(s, QUALIFIED_LOOKUP, s.slice(0, 120));
  assert.doesNotMatch(LEDGER_OWNER_SQL, QUALIFIED_LOOKUP);
  assert.match(LEDGER_OWNER_SQL, /pg_class[\s\S]*pg_namespace/);
  for (const o of OWNERS) {
    const [schema, table] = OWNERSHIP.ledgers[o].split('.');
    assert.ok(SETUP.some((s) => s.includes(`n.nspname = '${schema}' and c.relname = '${table}'`)), `${o}: found through the catalog`);
  }
});

test('the chokepoints come after the roles they grant to', () => {
  const role = SETUP.findIndex((s) => s.includes('create role foundation_owner '));
  const grant = SETUP.findIndex((s) => s.startsWith('grant execute on function foundation_signin.'));
  assert.ok(role >= 0 && grant > role);
});

test('setup is idempotent by construction: every statement is guarded, create-or-replace, or idempotent by nature', () => {
  const byNature = /^(grant |revoke |alter default privileges |set role \w+$|reset role$)/;
  // A do block that only takes a right back, written for whatever this database is called.
  const takesBack = /^do \$closing\$\s+begin\s+execute pg_catalog\.format\('revoke [^;']*', pg_catalog\.current_database\(\)\);\s+end \$closing\$$/;
  for (const s of SETUP) {
    if (takesBack.test(s)) continue;
    const guarded = /\bif not (exists\b|has_)/.test(s) || /^create or replace /.test(s) || byNature.test(s);
    assert.ok(guarded, `not idempotent by construction: ${s.slice(0, 120)}`);
    // A bare create (table, schema, role, function) would fail the second time.
    if (/^create /.test(s)) assert.match(s, /^create (or replace|schema if not exists) /, s.slice(0, 120));
    if (/^do /.test(s)) assert.match(s, /\bif not (exists\b|has_)/, s.slice(0, 120));
  }
});

// ---- splitSql (the chokepoints file is one file, run as statements) ----

test('splitSql splits on top-level semicolons only, and drops comments', () => {
  assert.deepEqual(splitSql(`-- a note; with a semicolon
create function f() returns text language sql as $$ select 'a;b' $$;
select 'x;y'; -- trailing; note
do $d$ begin perform 1; end $d$;`), [
    `create function f() returns text language sql as $$ select 'a;b' $$`,
    `select 'x;y'`,
    `do $d$ begin perform 1; end $d$`,
  ]);
});

// ---- the ownership map ----

const owned = (m: OwnershipMap) => OWNERS.flatMap((o) => [...m.schemas[o].map((s) => `schema ${s}`), ...m.publicObjects[o].map((n) => `public.${n}`)]);

test('the ownership map: the foundation owns its schema, its wrappers and the adopted rules', () => {
  assert.deepEqual(OWNERSHIP.schemas.foundation, ['foundation']);
  assert.deepEqual([...OWNERSHIP.publicObjects.foundation].sort(), [...PUBLIC_WRAPPERS, ...ADOPTED_PUBLIC].sort());
});

test('the ownership map: Palimpath owns its two schemas and nothing in public', () => {
  assert.deepEqual(OWNERSHIP.schemas.palimpath, ['palimpath', 'palimpath_ops']);
  assert.deepEqual(OWNERSHIP.publicObjects.palimpath, []);
});

test('the ownership map: VehicleComparo owns ops, its 12 tables and its 8 functions in public', () => {
  assert.deepEqual(OWNERSHIP.schemas.vehiclecomparo, ['ops']);
  const tables = ['ai_spend', 'comparison_vehicles', 'comparisons', 'fields', 'fill_jobs', 'settings', 'used_prices', 'value_history',
    'variant_trees', 'vehicle_photos', 'vehicle_values', 'vehicles'];
  const fns = ['can_edit_values', 'can_set_cap', 'log_value_change', 'stamp_author', 'guard_human_edits', 'spend_this_month', 'month_resets_at', 'keepalive'];
  assert.deepEqual([...OWNERSHIP.publicObjects.vehiclecomparo].sort(), [...tables, ...fns].sort());
});

test('the ownership map: nothing has two owners, and nothing master-owned or Supabase-owned is in it', () => {
  const all = owned(OWNERSHIP);
  assert.equal(new Set(all).size, all.length);
  for (const bad of ['schema public', 'schema auth', 'schema foundation_signin', 'schema storage', 'schema extensions'])
    assert.ok(!all.includes(bad), bad);
});

// ---- handoverSql / undoSql ----

test('handover names every entry of the map exactly once, each handed to its owner', () => {
  const sql = handoverSql(OWNERSHIP).join(';\n');
  for (const o of OWNERS) {
    for (const s of OWNERSHIP.schemas[o]) assert.equal(count(sql, `'${s}'`), 1, `schema ${s}`);
    for (const n of OWNERSHIP.publicObjects[o]) assert.equal(count(sql, `'${n}'`), 1, `public.${n}`);
  }
  // One statement per entry, each naming its owner as the target.
  const stmts = handoverSql(OWNERSHIP).filter((x) => x.startsWith('do $handover$'));
  assert.equal(stmts.length, owned(OWNERSHIP).length);
  for (const o of OWNERS)
    for (const n of [...OWNERSHIP.schemas[o], ...OWNERSHIP.publicObjects[o]]) {
      const s = stmts.find((x) => x.includes(`'${n}'`))!;
      assert.match(s, new RegExp(`target constant text := '${o}_owner'`), n);
    }
});

test('handover resolves names at run time and refuses a name that matches no object, or more than one', () => {
  const stmts = handoverSql(OWNERSHIP);
  const pub = stmts.find((s) => s.includes(`'stamp_author'`))!;
  assert.match(pub, /pg_proc/);
  assert.match(pub, /matches no object/);
  assert.match(pub, /matches % objects/);
  assert.match(pub, /regprocedure/);   // functions by their full signature
  const sch = stmts.find((s) => s.includes(`'palimpath_ops'`))!;
  assert.match(sch, /does not exist/);
  assert.match(sch, /alter schema %I owner to %I/);
});

test('undo mirrors the handover: the same entries, in the same order, back to postgres', () => {
  const h = handoverSql(OWNERSHIP).filter((s) => s.startsWith('do $handover$')), u = undoSql(OWNERSHIP);
  const entries = u.filter((s) => s.startsWith('do $handover$'));
  assert.equal(entries.length, h.length);
  entries.forEach((s, i) => assert.equal(s, h[i].replace(/target constant text := '\w+_owner'/, "target constant text := 'postgres'")));
  assert.doesNotMatch(entries.join('\n'), /target constant text := '\w+_owner'/);
});

test('undo lets master act as each owner only for its own transaction, and takes it back after', () => {
  const u = undoSql(OWNERSHIP);
  for (const o of OWNERS) {
    const on = u.indexOf(`grant ${o}_owner to postgres with inherit true`);
    const off = u.indexOf(`grant ${o}_owner to postgres with inherit false`);
    const firstEntry = u.findIndex((s) => s.startsWith('do $handover$'));
    const lastEntry = u.length - 1 - [...u].reverse().findIndex((s) => s.startsWith('do $handover$'));
    assert.ok(on >= 0 && on < firstEntry, `${o}: on before the entries`);
    assert.ok(off > lastEntry, `${o}: off after the entries`);
  }
});

// Found on scratch (Task 4 Step 5): an owner's own rights on its ledger fold into its owner rights at the
// handover, and those go back to master with undo. So undo gives them back, exactly as setup grants them.
test("undo gives each owner its ledger rights back after ownership returns to master, exactly as setup grants them", () => {
  const u = undoSql(OWNERSHIP), s = setupSql();
  const lastEntry = u.length - 1 - [...u].reverse().findIndex((x) => x.startsWith('do $handover$'));
  for (const o of OWNERS) {
    const [schema] = OWNERSHIP.ledgers[o].split('.');
    const grant = s.find((x) => x.includes(`grant usage on schema ${schema} to ${o}_owner`) && x.includes(`grant select, insert on ${OWNERSHIP.ledgers[o]} to ${o}_owner`));
    assert.ok(grant, `${o}: setup's ledger grant found`);
    const at = u.indexOf(grant!);
    assert.ok(at > lastEntry, `${o}: in undo, after every entry has gone back`);
  }
});

// The chokepoints (master-owned) re-check the guest list; after the handover master no longer owns it, so the
// foundation's owner grants master exactly that read, named as the chokepoints' bridge.
const BRIDGE = ['set role foundation_owner', 'grant usage on schema foundation to postgres', 'grant select on foundation.members to postgres', 'reset role'];

const indexOfRun = (list: string[], run: string[]) => list.findIndex((_, i) => run.every((r, j) => list[i + j] === r));

test("handover grants the chokepoints' bridge, as the guest list's new owner, after the foundation has moved", () => {
  const h = handoverSql(OWNERSHIP);
  const at = indexOfRun(h, BRIDGE);
  assert.ok(at > 0, 'the bridge is there, granted as foundation_owner');
  const lastFoundation = Math.max(...OWNERSHIP.schemas.foundation.concat(OWNERSHIP.publicObjects.foundation).map((n) => h.findIndex((s) => s.includes(`entry constant text := '${n}'`))));
  assert.ok(at > lastFoundation, 'after every foundation entry');
  assert.equal(h.filter((s) => / to postgres$/.test(s)).length, 2, 'master is granted nothing else');
});

test('undo revokes exactly the bridge the handover granted, before ownership goes back, and only if it was handed over', () => {
  const u = undoSql(OWNERSHIP);
  const at = u.findIndex((s) => s.startsWith('do $unbridge$'));
  assert.ok(at >= 0, 'the bridge is revoked');
  const un = u[at];
  assert.match(un, /revoke select on foundation\.members from postgres;/);
  assert.match(un, /revoke usage on schema foundation from postgres;/);
  assert.equal((un.match(/\brevoke\b/g) ?? []).length, 2, 'only what the handover granted');
  // Only while foundation_owner owns the guest list (found through the catalog): undo before any handover, or twice, is a no-op.
  assert.match(un, /if exists \(select 1 from pg_class c join pg_namespace n on n\.oid = c\.relnamespace\s+where n\.nspname = 'foundation' and c\.relname = 'members' and c\.relowner = to_regrole\('foundation_owner'\)\)/);
  assert.ok(at > u.lastIndexOf('grant foundation_owner to postgres with inherit true'), 'after master may act as foundation_owner');
  assert.ok(at < u.findIndex((s) => s.startsWith('do $handover$')), 'before the entries');
});

test('handover refuses a map with an unsafe name, a shared entry, or a reserved schema', () => {
  const base = (): OwnershipMap => JSON.parse(JSON.stringify(OWNERSHIP));
  const m1 = base(); m1.publicObjects.palimpath = ["x'; drop table y; --"];
  assert.throws(() => handoverSql(m1), /plain/);
  const m2 = base(); m2.publicObjects.palimpath = ['stamp_author'];
  assert.throws(() => handoverSql(m2), /two owners/);
  for (const bad of ['public', 'auth', 'foundation_signin', 'pg_catalog', 'storage']) {
    const m3 = base(); m3.schemas.palimpath = [...m3.schemas.palimpath, bad];
    assert.throws(() => handoverSql(m3), /can't be handed over/, bad);
  }
  assert.throws(() => undoSql(m1), /plain/);
});

// ---- passwordSql ----

function proofAccepted(verifier: string, password: string): Promise<boolean> {
  // A whole SCRAM-SHA-256 exchange, the server side played from the stored verifier only.
  const m = verifier.match(/^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):(.+)$/);
  if (!m) return Promise.resolve(false);
  const [, iter, salt, storedB64, serverB64] = m;
  const session = sasl.startSession(['SCRAM-SHA-256']);
  const serverFirst = `r=${session.clientNonce}servernonce,s=${salt},i=${iter}`;
  return sasl.continueSession(session, password, serverFirst).then(() => {
    const final = session.response as string;
    const proof = Buffer.from(final.match(/,p=(.+)$/)![1], 'base64');
    const authMessage = `n=*,r=${session.clientNonce},${serverFirst},${final.replace(/,p=.+$/, '')}`;
    const stored = Buffer.from(storedB64, 'base64');
    const clientSignature = createHmac('sha256', stored).update(authMessage).digest();
    const clientKey = Buffer.from(proof.map((b, i) => b ^ clientSignature[i]));
    const serverSignature = createHmac('sha256', Buffer.from(serverB64, 'base64')).update(authMessage).digest('base64');
    return createHash('sha256').update(clientKey).digest().equals(stored) && serverSignature === session.serverSignature;
  });
}

const PW = 'a'.repeat(32) + '0123456789abcdef0123456789abcdef';

test('passwordSql stores only a SCRAM verifier, never the password itself', async () => {
  const sql = passwordSql('palimpath_deploy', PW);
  assert.ok(!sql.includes(PW));
  const v = sql.match(/password '([^']+)'/)![1];
  assert.match(sql, /^alter role palimpath_deploy with login password 'SCRAM-SHA-256\$4096:/);
  assert.ok(await proofAccepted(v, PW), 'pg logs in with the password against this verifier');
  assert.ok(!(await proofAccepted(v, PW.replace(/^a/, 'b'))), 'and not with another password');
  assert.notEqual(passwordSql('palimpath_deploy', PW), sql, 'a fresh salt every time');
});

test('passwordSql: deploy logins only, 32-byte hex passwords only', () => {
  for (const o of OWNERS) assert.doesNotThrow(() => passwordSql(`${o}_deploy`, PW));
  for (const r of ['postgres', 'palimpath_owner', 'anon', 'other_deploy', "palimpath_deploy'; --"])
    assert.throws(() => passwordSql(r, PW), /deploy login/, r);
  for (const p of ['short', PW + '0', PW.toUpperCase(), "x'".repeat(32)]) assert.throws(() => passwordSql('palimpath_deploy', p), /32 random bytes/);
});

test('new-password: on live, only in a terminal a person reads; a rehearsal prints nothing secret', () => {
  assert.equal(newPasswordProblem({ scratch: false, isTTY: true }), null);
  assert.match(newPasswordProblem({ scratch: false, isTTY: false }) ?? '', /run it in your own terminal/);
  assert.match(newPasswordProblem({ scratch: false, isTTY: undefined }) ?? '', /run it in your own terminal/);
  assert.equal(newPasswordProblem({ scratch: true, isTTY: false }), null);
});

test("a live db:roles command asks for go only from a person at a keyboard: no terminal (a ! line, a pipe, an agent) is refused up front", () => {
  assert.equal(confirmLiveProblem({ stdinIsTTY: true }), null);
  for (const stdinIsTTY of [false, undefined])
    assert.match(confirmLiveProblem({ stdinIsTTY }) ?? '', /^nothing written: .*type go.*own terminal/);
});

// ---- onSupabaseProblem ----

const fakeDb = (row: Record<string, boolean>) => ({ query: async () => ({ rows: [row] }) }) as never;

test('onSupabaseProblem: null on Supabase (auth schema, auth.identities, its sign-in service account)', async () => {
  assert.equal(await onSupabaseProblem(fakeDb({ auth_schema: true, identities: true, auth_admin: true })), null);
});

test('onSupabaseProblem: anything missing → refuse, naming the register and the condition', async () => {
  for (const missing of ['auth_schema', 'identities', 'auth_admin']) {
    const row = { auth_schema: true, identities: true, auth_admin: true, [missing]: false };
    const p = await onSupabaseProblem(fakeDb(row));
    assert.equal(p, "This database isn't Supabase. Before going on, read docs/sunset-register.md, condition leaving-supabase: every entry there was built for Supabase and must be re-addressed.", missing);
  }
});

// ---- every write is exactly one transaction (Review Focus 5) ----

// A stub client that records every statement it is sent; `failAt` throws on that statement (1-based, counting begin).
function recorder(failAt?: number) {
  const calls: string[] = [];
  return { calls, db: { query: async (sql: string) => { calls.push(sql); if (failAt === calls.length) throw new Error('boom'); return { rows: [] }; } } as never };
}
const OPTS = (rollbackAtEnd: boolean) => ({ rollbackAtEnd, describe: (i: number) => `statement ${i + 1}`, failed: (what: string, e: unknown) => new Error(`${what} failed: ${(e as Error).message}`) });
const WRITES: [string, string[]][] = [
  ['setup', setupSql()], ['handover', handoverSql(OWNERSHIP)], ['undo', undoSql(OWNERSHIP)], ['new-password', [passwordSql('palimpath_deploy', 'ab'.repeat(32))]],
];
const control = (calls: string[], word: string) => calls.filter((c) => c === word).length;

for (const [name, sql] of WRITES) {
  test(`db:roles ${name} is sent as exactly one begin...commit, every statement between`, async () => {
    const r = recorder();
    const out = await runAsOneTransaction(r.db, async () => ({ sql }), OPTS(false));
    assert.equal(out.done, sql.length);
    assert.equal(r.calls[0], 'begin');
    assert.equal(r.calls[1], "set local search_path = ''");
    assert.deepEqual(r.calls.slice(2, -1), sql);
    assert.equal(r.calls.at(-1), 'commit');
    assert.equal(control(r.calls, 'begin'), 1);
    assert.equal(control(r.calls, 'commit'), 1);
    assert.equal(control(r.calls, 'rollback'), 0);
  });

  test(`db:roles ${name}: an error part-way rolls back and commits nothing`, async () => {
    // Fail on the last statement: begin, search_path, then n statements, so the last statement is call n + 2 (commit
    // would be n + 3).
    const r = recorder(sql.length + 2);
    await assert.rejects(runAsOneTransaction(r.db, async () => ({ sql }), OPTS(false)), /boom/);
    assert.equal(control(r.calls, 'commit'), 0, 'nothing committed');
    assert.equal(r.calls.at(-1), 'rollback', 'the last thing sent is the rollback');
    assert.equal(control(r.calls, 'begin'), 1);
  });
}

test('a failure at the first statement, and a failure while planning, also roll back with nothing committed', async () => {
  const first = recorder(3);
  await assert.rejects(runAsOneTransaction(first.db, async () => ({ sql: setupSql() }), OPTS(false)), /statement 1 failed/);
  assert.deepEqual([first.calls.filter((c) => c === 'commit').length, first.calls.at(-1)], [0, 'rollback']);
  const planning = recorder();
  await assert.rejects(runAsOneTransaction(planning.db, async () => { throw new Error('no ledger'); }, OPTS(false)), /no ledger/);
  assert.deepEqual([planning.calls.filter((c) => c === 'commit').length, planning.calls.at(-1)], [0, 'rollback']);
});

test('the scratch rehearsal runs everything and then rolls back, never commits', async () => {
  const r = recorder();
  const out = await runAsOneTransaction(r.db, async () => ({ sql: ['select 1', 'select 2'], secret: 's' }), OPTS(true));
  assert.deepEqual([out.done, out.secret], [2, 's']);
  assert.deepEqual(r.calls, ['begin', "set local search_path = ''", 'select 1', 'select 2', 'rollback']);
});

test('a failed statement is described by the caller, so a password statement is never repeated', async () => {
  const r = recorder(3);
  const pw = passwordSql('palimpath_deploy', 'ab'.repeat(32));
  await assert.rejects(runAsOneTransaction(r.db, async () => ({ sql: [pw] }), { ...OPTS(false), describe: () => 'the password statement' }),
    (e: Error) => /^the password statement failed/.test(e.message) && !e.message.includes('ab'.repeat(32)) && !e.message.includes('SCRAM'));
});

// ---- fingerprint ----

test('fingerprintRows: fingerprints only the unfingerprinted ledger rows, from the files on disk', () => {
  const d = mkdtempSync(join(tmpdir(), 'tf-roles-'));
  writeFileSync(join(d, '0001_a.sql'), 'select 1;');
  writeFileSync(join(d, '0002_b.sql'), 'select 2;');
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  assert.deepEqual(fingerprintRows(d, [{ filename: '0001_a.sql', fingerprint: sha('select 1;') }, { filename: '0002_b.sql', fingerprint: null }]),
    { rows: [{ filename: '0002_b.sql', sha256: sha('select 2;') }] });
});

test('fingerprintRows: refuses when an applied file is missing, or an existing fingerprint no longer matches', () => {
  const d = mkdtempSync(join(tmpdir(), 'tf-roles-'));
  writeFileSync(join(d, '0001_a.sql'), 'select 1;');
  const r1 = fingerprintRows(d, [{ filename: '0009_gone.sql', fingerprint: null }]);
  assert.ok('refuse' in r1 && /0009_gone\.sql/.test(r1.refuse));
  const r2 = fingerprintRows(d, [{ filename: '0001_a.sql', fingerprint: 'f'.repeat(64) }]);
  assert.ok('refuse' in r2 && /0001_a\.sql has changed/.test(r2.refuse));
});

// ---- the command line ----

test('parseRolesArgs: the five commands, --scratch, and new-password names a deploy login', () => {
  assert.deepEqual(parseRolesArgs(['setup']), { command: 'setup', scratch: false });
  assert.deepEqual(parseRolesArgs(['handover', '--scratch']), { command: 'handover', scratch: true, apps: [] });
  assert.deepEqual(parseRolesArgs(['handover', '.', '../MapsInteractiveFun']), { command: 'handover', scratch: false, apps: ['.', '../MapsInteractiveFun'] });
  assert.deepEqual(parseRolesArgs(['--scratch', 'undo']), { command: 'undo', scratch: true });
  assert.deepEqual(parseRolesArgs(['fingerprint', 'palimpath']), { command: 'fingerprint', owner: 'palimpath', scratch: false });
  assert.deepEqual(parseRolesArgs(['new-password', 'vehiclecomparo_deploy']), { command: 'new-password', role: 'vehiclecomparo_deploy', scratch: false });
  for (const bad of [[], ['drop'], ['new-password'], ['new-password', 'postgres'], ['fingerprint'], ['fingerprint', 'other'], ['setup', 'extra'], ['setup', '--live'],
    ['fingerprint', 'palimpath', 'extra'], ['new-password', 'palimpath_deploy', '--live'], ['handover', '--scratch', '--force']])
    assert.ok('problem' in parseRolesArgs(bad), JSON.stringify(bad));
});

// The adopted guest-list functions the apps call (design §5.2, §5.3): VehicleComparo wrote them, so no foundation
// migration can grant on them (they don't exist on an empty database). Their new owner grants the bridge in the
// handover, right after adopting them; skipped where they don't exist.
const ADOPTED_CALLED = ['is_member', 'can_administer'];

test('the adopted functions the apps call are adopted ones (ADOPTED_PUBLIC), and named by their full signature', () => {
  for (const f of ADOPTED_CALLED) assert.ok(ADOPTED_PUBLIC.includes(f), f);
  const at = handoverSql(OWNERSHIP).findIndex((s) => s.startsWith('do $adopted$'));
  const a = handoverSql(OWNERSHIP)[at];
  for (const f of ADOPTED_CALLED) assert.match(a, new RegExp(`'public\\.${f}\\(\\)'`));
});

test('handover grants execute on the adopted functions to both app owners, as foundation_owner, after they have moved', () => {
  const h = handoverSql(OWNERSHIP);
  const at = h.findIndex((s) => s.startsWith('do $adopted$'));
  assert.ok(at > 0, 'the adopted bridge is there');
  assert.equal(h[at - 1], 'set role foundation_owner', 'granted as the new owner');
  assert.equal(h[at + 1], 'reset role');
  const a = h[at];
  assert.match(a, /grant execute on function %s to palimpath_owner, vehiclecomparo_owner/);
  assert.equal((a.match(/\bgrant\b/g) ?? []).length, 1, 'nothing else is granted');
  // Skipped where the function doesn't exist (an empty database), or isn't foundation_owner's yet; idempotent.
  assert.match(a, /to_regprocedure\(f\) is not null/);
  assert.match(a, /proowner = to_regrole\('foundation_owner'\)/);
  assert.match(a, /not \(has_function_privilege\('palimpath_owner', p, 'execute'\) and has_function_privilege\('vehiclecomparo_owner', p, 'execute'\)\)/);
  const lastFoundation = Math.max(...OWNERSHIP.publicObjects.foundation.map((n) => h.findIndex((s) => s.includes(`entry constant text := '${n}'`))));
  assert.ok(at > lastFoundation, 'after every adopted entry has moved');
});

test('undo revokes exactly the adopted bridge, before ownership goes back, and only where it was handed over', () => {
  const u = undoSql(OWNERSHIP);
  const at = u.findIndex((s) => s.startsWith('do $unadopted$'));
  assert.ok(at >= 0, 'the adopted bridge is revoked');
  const un = u[at];
  assert.match(un, /revoke execute on function %s from palimpath_owner, vehiclecomparo_owner/);
  assert.equal((un.match(/\brevoke\b/g) ?? []).length, 1, 'only what the handover granted');
  for (const f of ADOPTED_CALLED) assert.match(un, new RegExp(`'public\\.${f}\\(\\)'`));
  assert.match(un, /to_regprocedure\(f\) is not null/);
  assert.match(un, /proowner = to_regrole\('foundation_owner'\)/);
  assert.ok(at > u.lastIndexOf('grant foundation_owner to postgres with inherit true'), 'after master may act as foundation_owner');
  assert.ok(at < u.findIndex((s) => s.startsWith('do $handover$')), 'before the entries');
});

// ---- the real command door: every write command goes through runAsOneTransaction ----

// A client that answers the fingerprint command's two reads (who owns the ledger, what rows it holds) and records the rest.
function ledgerRecorder(failOnWrite?: number) {
  const calls: string[] = [];
  const files = readdirSync(FOUNDATION_DIR).filter((f) => f.endsWith('.sql')).sort();
  return { calls, db: { query: async (sql: string) => {
    calls.push(sql);
    if (failOnWrite !== undefined && calls.length === failOnWrite) throw new Error('boom');
    if (sql === LEDGER_OWNER_SQL) return { rows: [{ o: 'postgres' }] };
    if (/^select filename, fingerprint from /.test(sql)) return { rows: files.map((filename) => ({ filename, fingerprint: null })) };
    return { rows: [] };
  } } as never };
}
const COMMANDS: RolesArgs[] = [
  { command: 'setup', scratch: false }, { command: 'handover', scratch: false, apps: [] }, { command: 'undo', scratch: false },
  { command: 'new-password', role: 'palimpath_deploy', scratch: false }, { command: 'fingerprint', owner: 'foundation', scratch: false },
];
// The handover's check is given stand-in probes for all three owners (each answers the same before and after), and
// fingerprint is run as if from an app folder whose files match git (its folder and git guards have their own tests).
const STAND_IN = (owner: 'foundation' | 'palimpath' | 'vehiclecomparo') => ({ owner, people: { owner: 'o@x.example.com', admin: 'a@x.example.com', member: 'm@x.example.com', stranger: 's@x.example.com' },
  world: async () => {}, probes: [{ name: `${owner} probe`, visitor: 'server' as const, sql: 'select 1' }] });
const DISPATCH_OPTS = { suites: [STAND_IN('foundation'), STAND_IN('palimpath'), STAND_IN('vehiclecomparo')], snapshotFn: async () => ({ p: [{ r: true }] }),
  cwdPackage: 'vehiclecomparo', git: () => '' };
for (const args of COMMANDS) {
  test(`db:roles ${args.command}, through its real dispatch, is one begin...commit with every write inside`, async () => {
    const r = ledgerRecorder();
    const out = await runRolesCommand(args, r.db, DISPATCH_OPTS);
    // Repeatable read (final re-review N2): one picture of other people's data for the whole command.
    const begin = r.calls.indexOf('begin isolation level repeatable read');
    const commit = r.calls.lastIndexOf('commit');
    assert.equal(begin, 0, 'begin is the first thing sent');
    assert.equal(commit, r.calls.length - 1, 'commit is the last thing sent');
    assert.equal(r.calls.filter((c) => /^begin\b/.test(c)).length, 1);
    assert.equal(control(r.calls, 'commit'), 1);
    assert.equal(control(r.calls, 'rollback'), 0);
    assert.ok(out.done > 0, 'at least one statement ran');
    const writes = r.calls.filter((c) => /^\s*(grant|revoke|create|alter|drop|update|insert|delete|comment)\b/i.test(c));
    assert.ok(writes.length > 0, 'the command wrote something');
    assert.ok(writes.every((w) => r.calls.indexOf(w) > begin && r.calls.indexOf(w) < commit), 'every write is between begin and commit');
  });
}

for (const args of COMMANDS) {
  test(`db:roles ${args.command}, through its real dispatch: a failure on the last statement rolls back and commits nothing`, async () => {
    const ok = ledgerRecorder();
    const n = (await runRolesCommand(args, ok.db, DISPATCH_OPTS)).done;
    // Calls so far: the planning reads (fingerprint has 2), begin, search_path, then n statements: the last is the nth after those.
    const lastStatement = ok.calls.length - 1; // 1-based position of the final statement (commit is the very last call)
    assert.ok(n > 0);
    const bad = ledgerRecorder(lastStatement);
    await assert.rejects(runRolesCommand(args, bad.db, DISPATCH_OPTS), /failed|boom/);
    assert.equal(control(bad.calls, 'commit'), 0);
    assert.equal(bad.calls.at(-1), 'rollback');
  });
}

// ---- setup compares the sign-in functions before it writes ----

const FILE = readFileSync(CHOKEPOINTS_FILE, 'utf8');
const BODIES = signInBodies(FILE);
const WHO = 'foundation_signin.my_verified_email', FORGET = 'foundation_signin.forget_sign_in_records';
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const FUNCTION = /create or replace function [\s\S]*?\$\$[\s\S]*?\$\$;/g;

test('signInBodies finds the two bodies, as setup sends them', () => {
  assert.deepEqual(Object.keys(BODIES).sort(), [FORGET, WHO]);
  for (const [name, body] of Object.entries(BODIES)) {
    assert.ok(body.length > 100 && !body.includes('$$'), name);
    assert.equal(SETUP.filter((s) => s.startsWith(`create or replace function ${name}(`) && s.endsWith(`$$${body}$$`)).length, 1, name);
  }
});

test('signInBodies throws on a file with one function, with three, or with another one', () => {
  const made = FILE.match(FUNCTION)!;
  assert.equal(made.length, 2);
  for (const [what, text] of [['one', made[0]], ['none', 'select 1;'], ['three', `${FILE}\n${made[0].replace(WHO, 'foundation_signin.another')}`], ['one of them twice', `${FILE}\n${made[0]}`],
    ['another', FILE.replaceAll(WHO, 'foundation_signin.another')]])
    assert.throws(() => signInBodies(text), /^Error: the sign-in file must make exactly foundation_signin\.my_verified_email and foundation_signin\.forget_sign_in_records \(found: /, what);
});

test("the stop's text, word for word", () => {
  assert.equal(signInRuleStop([WHO], '0.9.0'), `setup stopped, nothing written: it would change who is recognised at sign-in, in every app.
   These live functions differ from this folder's foundation (0.9.0): foundation_signin.my_verified_email
   If you didn't mean to change the sign-in rule, stop here and tell Boswell. This folder may hold another version than the live database.
   Only if changing it is today's step: npm run db:roles -- setup --change-sign-in-rule`);
  assert.match(signInRuleStop([WHO, FORGET], '0.9.0'), /\(0\.9\.0\): foundation_signin\.my_verified_email, foundation_signin\.forget_sign_in_records\n/);
  assert.equal(describeDbError(new Error(signInRuleStop([WHO], '0.9.0'))), signInRuleStop([WHO], '0.9.0'), 'it is printed as it is');
});

test('--change-sign-in-rule is accepted for setup only, with or without --scratch', () => {
  assert.deepEqual(parseRolesArgs(['setup', '--change-sign-in-rule']), { command: 'setup', scratch: false, changeSignInRule: true });
  assert.deepEqual(parseRolesArgs(['--change-sign-in-rule', 'setup', '--scratch']), { command: 'setup', scratch: true, changeSignInRule: true });
  for (const other of [['handover', '.'], ['undo'], ['fingerprint', 'palimpath'], ['new-password', 'palimpath_deploy'], []]) {
    const r = parseRolesArgs([...other, '--change-sign-in-rule']);
    assert.ok('problem' in r && r.problem.startsWith('unexpected --change-sign-in-rule: '), JSON.stringify(other));
  }
});

// A database whose two sign-in functions are these; everything else is answered with nothing, and all that is sent is kept.
type Live = { signature: string; body: string; definer: boolean; settings: string[] | null };
const live = (name: string, change: Partial<Live> = {}): Live => ({ signature: `${name}(${name === FORGET ? 'uuid, text' : ''})`, body: BODIES[name], definer: true, settings: ['search_path=""'], ...change });
async function setupOn(rows: Live[], option: { changeSignInRule?: true } = {}) {
  const calls: string[] = [], notes: string[] = [];
  const db = { query: async (sql: string) => { calls.push(sql); return { rows: /\bprosrc\b/.test(sql) && /\bpg_proc\b/.test(sql) && /^select/.test(sql) ? rows : [] }; } } as never;
  try { await runRolesCommand({ command: 'setup', scratch: false, ...option }, db, { notes }); return { calls, notes, said: '' }; }
  catch (e) { return { calls, notes, said: (e as Error).message }; }
}

for (const [what, rows, names] of [
  ['another body', [live(WHO, { body: ' select null::text ' }), live(FORGET)], [WHO]],
  ['another body, and the other one missing', [live(WHO, { body: ' select null::text ' })], [WHO]],
  ['no security definer', [live(WHO), live(FORGET, { definer: false })], [FORGET]],
  ['no search path of its own', [live(WHO, { settings: null }), live(FORGET)], [WHO]],
  ['another search path', [live(WHO, { settings: ['search_path=public'] }), live(FORGET)], [WHO]],
  ['one more setting', [live(WHO, { settings: ['search_path=""', 'work_mem=1MB'] }), live(FORGET)], [WHO]],
  ['both different', [live(WHO, { body: '' }), live(FORGET, { body: '' })], [WHO, FORGET]],
] as [string, Live[], string[]][]) {
  test(`setup stops before it writes when a live sign-in function differs: ${what}`, async () => {
    const r = await setupOn(rows);
    assert.equal(r.said, signInRuleStop(names, VERSION));
    assert.equal(r.calls[0], 'begin isolation level repeatable read');
    assert.equal(r.calls.at(-1), 'rollback', 'the last thing sent is the rollback');
    assert.equal(control(r.calls, 'commit'), 0);
    assert.deepEqual(r.calls.slice(1, -1).filter((c) => !/^\s*(select|set local (search_path|lock_timeout))\b/.test(c)), [], 'no statement that writes was sent');
    assert.deepEqual(r.notes, []);
  });
}

test('compareSignInFunctions names the ones that differ and the ones that are missing', async () => {
  const on = (rows: Live[]) => compareSignInFunctions({ query: async () => ({ rows }) } as never);
  assert.deepEqual(await on([live(WHO), live(FORGET)]), { changed: [], missing: [] });
  assert.deepEqual(await on([live(WHO, { body: '' })]), { changed: [WHO], missing: [FORGET] });
  assert.deepEqual(await on([]), { changed: [], missing: [WHO, FORGET] });
});

test('setup writes nothing when the live sign-in functions cannot be read, with or without the option', async () => {
  for (const option of [{}, { changeSignInRule: true as const }]) {
    const calls: string[] = [], notes: string[] = [];
    const db = { query: async (sql: string) => {
      calls.push(sql);
      if (/\bprosrc\b/.test(sql)) throw new Error('the read failed');
      return { rows: [] };
    } } as never;
    await assert.rejects(runRolesCommand({ command: 'setup', scratch: false, ...option }, db, { notes }), /^Error: the read failed$/);
    assert.ok(calls.some((c) => /\bprosrc\b/.test(c)), 'the read was asked');
    assert.equal(calls.at(-1), 'rollback', 'the last thing sent is the rollback');
    assert.equal(control(calls, 'commit'), 0);
    assert.deepEqual(calls.slice(1, -1).filter((c) => !/^\s*(select|set local (search_path|lock_timeout))\b/.test(c)), [], 'no statement that writes was sent');
    assert.deepEqual(notes, []);
  }
});

test('setup goes on without the option when no live sign-in function differs, or none exists', async () => {
  const typed = (body: string) => body.replace(/\n/g, '  \t\r\n'); // pasted by hand: other line endings, spaces at line ends
  for (const [what, rows] of [['a new, empty project', []], ['both match', [live(WHO), live(FORGET)]], ['one is missing', [live(WHO)]], ['the other is missing', [live(FORGET)]],
    ['both match but for line endings', [live(WHO, { body: typed(BODIES[WHO]) }), live(FORGET, { body: typed(BODIES[FORGET]) })]]] as [string, Live[]][]) {
    const r = await setupOn(rows);
    assert.equal(r.said, '', what);
    assert.equal(r.calls.at(-1), 'commit', what);
    for (const name of [WHO, FORGET]) assert.ok(r.calls.some((c) => c.startsWith(`create or replace function ${name}(`)), `${what}: ${name}`);
    assert.deepEqual(r.notes, [], what);
  }
});

test('with the option setup replaces what differs and says so in one line; with nothing different it says nothing', async () => {
  const r = await setupOn([live(WHO, { body: '' }), live(FORGET)], { changeSignInRule: true });
  assert.deepEqual([r.said, r.calls.at(-1), r.notes], ['', 'commit', [`the sign-in functions were replaced by this folder's (${VERSION}): ${WHO}`]]);
  const same = await setupOn([live(WHO), live(FORGET)], { changeSignInRule: true });
  assert.deepEqual([same.said, same.calls.at(-1), same.notes], ['', 'commit', []]);
});
