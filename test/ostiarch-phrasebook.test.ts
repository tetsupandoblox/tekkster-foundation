// The live phrasebook for Ostiarch phase 1 (Task 13): docs/database.md, section "Ostiarch phase 1 (0.7.0): the live steps".
// The owner follows it by hand, so each step's command must be there exactly as he will type it. Pure: reads one file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const doc = readFileSync('docs/database.md', 'utf8');
const start = doc.indexOf('## Ostiarch phase 1 (0.7.0): the live steps');
const section = start < 0 ? '' : doc.slice(start, (doc.indexOf('\n## ', start + 1) + 1 || doc.length + 1) - 1);
// One step's text: from its heading to the next step's (or the section's end).
const stepText = (id: string) => {
  const at = section.search(new RegExp(`\\n### ${id}\\. `));
  if (at < 0) return '';
  const rest = section.slice(at + 1);
  const next = rest.slice(4).search(/\n### /);
  return next < 0 ? rest : rest.slice(0, next + 4);
};
const VC = '~/tetsuapps/VehicleComparo-ostiarch', PP = '~/tetsuapps/MapsInteractiveFun-ostiarch';

test('the section exists', () => {
  assert.ok(section.length > 0, 'docs/database.md has a section "Ostiarch phase 1 (0.7.0): the live steps"');
});

test('each step P1-P8 is there, with What this does / What to look for / Undo', () => {
  for (const id of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']) {
    const t = stepText(id);
    assert.ok(t, `${id} has its own heading`);
    for (const part of ['*What this does:*', '*What to look for:*', '*Undo:*']) assert.ok(t.includes(part), `${id} says ${part}`);
  }
});

test("each step's command text appears exactly", () => {
  const commands: [string, string[]][] = [
    ['P1', [
      '! cd ~/tetsuapps/tekkster-foundation && npm run release:check',
      'cd ~/tetsuapps/tekkster-foundation && git checkout main && git merge --ff-only ostiarch-phase-1 && git tag v0.7.0 && git push origin main v0.7.0',
      `! cd ${VC} && rm .npmrc && npm install github:tetsupandoblox/tekkster-foundation#v0.7.0 && git commit -m "Foundation 0.7.0" package.json package-lock.json .npmrc`,
      `! cd ${PP} && rm .npmrc && npm install github:tetsupandoblox/tekkster-foundation#v0.7.0 && git commit -m "Foundation 0.7.0" package.json package-lock.json .npmrc`,
    ]],
    ['P2', [`! cd ${VC} && npm run db:foundation -- --until 0009_ostiarch_reads.sql`]],
    ['P3', [`! cd ${VC} && npm run db:migrate`, `! cd ${PP} && npm run db:migrate`]],
    ['P4', [`! cd ${VC} && npm run preflight`, `! cd ${PP} && npm run preflight`]],
    ['P5', ['https://ostiarch.tekkster.works/**', 'ostiarch.tekkster.works', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']],
    ['P6', ['https://ostiarch.tekkster.works']],
    ['P7', ['ostiarch.com']],
    ['P8', [
      `! cd ${VC} && git fetch origin && git merge origin/main`,
      `! cd ${PP} && git fetch origin && git merge origin/main`,
      `cd ${VC} && git push origin ostiarch-phase-1:main`,
      `cd ${PP} && git push origin ostiarch-phase-1:main`,
    ]],
  ];
  for (const [id, lines] of commands) for (const line of lines) assert.ok(stepText(id).includes(line), `${id} contains: ${line}`);
});

test('P5 says no service key, the Root Directory, the outside-source switch and the laptop port', () => {
  const p5 = stepText('P5');
  assert.match(p5, /no service key/i);
  assert.match(p5, /Root Directory.*`ostiarch`/);
  assert.match(p5, /Include source files outside of the Root Directory/);
  assert.match(section, /3200/);
});

test('P2 warns about the gap (Ruling J), and P3 says what declare() prints the first time', () => {
  assert.match(stepText('P2'), /\/admin/);
  assert.match(stepText('P2'), /transfer_ownership/);
  assert.match(stepText('P2'), /before any.*db:roles.*handover/i);
  assert.match(stepText('P3'), /✅ declared/);
  assert.match(stepText('P3'), /session_user|the login it connected with/);
});

test("P3's undo names VehicleComparo's 0020 undo file", () => {
  assert.match(stepText('P3'), /supabase\/undo\/0020_undo\.sql/);
});

test('the after-going-live part: bake-in checks, the tekkster.works choice, and where the .env.local cleanup went', () => {
  assert.match(section, /### After going live/);
  for (const s of ['303', '#your-apps', 'spend', 'tekkster.works', '.env.local', '0.7.1']) assert.ok(section.includes(s), `mentions ${s}`);
  // The cleanup moved to the end of the 0.7.1 steps (review I1): those steps use the worktrees' .env.local files.
  assert.ok(!section.includes(`rm ${VC}/.env.local`), 'the 0.7.0 section no longer deletes the files');
});

// Foundation 0.7.1's live steps (review I1, M1): the files are checked first; the database goes before the push that
// redeploys Ostiarch; the cleanup comes last.
const s071 = (() => { const at = doc.indexOf('## Foundation 0.7.1: the live steps'); return at < 0 ? '' : doc.slice(at, (doc.indexOf('\n## ', at + 1) + 1 || doc.length + 1) - 1); })();
test('0.7.1: the .env.local check first, then 0010 before the push of main, then the cleanup', () => {
  const pos = (t: string) => { const i = s071.indexOf(t); assert.ok(i >= 0, `mentions ${t}`); return i; };
  const check = pos(`ls ${VC}/.env.local ${PP}/.env.local`);
  const tagOnly = pos('git push origin v0.7.1');
  const apply = pos('npm run db:foundation -- --until 0010_app_addresses.sql');
  const pushMain = pos('git push origin main');
  const clean = pos(`rm ${VC}/.env.local`);
  pos(`rm ${PP}/.env.local`);
  assert.ok(check < tagOnly && tagOnly < apply && apply < pushMain && pushMain < clean);
  assert.ok(s071.includes('`tekkster-foundation`'), 'names the Vercel project');
});

test('the phrasebook names no real address or project', () => {
  assert.doesNotMatch(section, /[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9.-]+\.[a-z]{2,}/, 'no email address');
  assert.doesNotMatch(section, /supabase\.co\b/, 'no Supabase project URL');
});
