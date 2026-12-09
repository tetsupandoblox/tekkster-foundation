// The release check (README "Release ritual"): run before tagging any version.
//   1. the tests pass          2. the working tree is clean (what's tagged is what was checked)
//   3. CHANGELOG.md has this version's entry, with all five module lines and an Upgrading line
//   4. nothing personal in any tracked file (src/checks/personal.ts)
//   5. nothing personal in the whole history: signers and every line ever added (src/checks/history.ts)
//   6. every sunset tag is in docs/sunset-register.md, and every entry still has its tag (src/checks/sunset.ts)
//   7. every Supabase-specific word in src/, db/, scripts/ sits in a tagged file or an allow-listed one (src/checks/sunset.ts)
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkNothingPersonal, checkPublicHistory, checkSunsetRegister, checkSupabaseSweep, type CheckResult } from '../src/checks/index.ts';

const results: CheckResult[] = [];

const t = spawnSync('npm', ['test'], { encoding: 'utf8' });
const count = (k: string) => t.stdout.match(new RegExp(`ℹ ${k} (\\d+)`))?.[1] ?? '?';
results.push({ name: 'tests', ok: t.status === 0, lines: [`${t.status === 0 ? '✅' : '❌'} npm test: ${count('pass')} passed, ${count('fail')} failed`] });

const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
results.push({ name: 'clean tree', ok: dirty === '', lines: [`${dirty === '' ? '✅' : '❌'} working tree is clean${dirty ? ` (${dirty.split('\n').length} changed files)` : ''}`] });

const version: string = JSON.parse(readFileSync('package.json', 'utf8')).version;
const log = readFileSync('CHANGELOG.md', 'utf8');
const entry = log.split(/^## /m).find((s) => s.startsWith(version + ' ')) ?? '';
const parts = ['Identity:', 'Access:', 'Classification:', 'Security:', 'Compliance:', 'Upgrading'];
const missing = parts.filter((p) => !entry.includes(p));
results.push({ name: 'changelog', ok: entry !== '' && missing.length === 0, lines: [
  `${entry ? '✅' : '❌'} CHANGELOG.md has an entry for ${version}`,
  `${entry && missing.length === 0 ? '✅' : '❌'} it has all ${parts.length} lines (five modules + Upgrading)${missing.length ? `; missing: ${missing.join(', ')}` : ''}`,
] });

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
results.push(checkNothingPersonal('.', tracked));
results.push(checkPublicHistory('.'));
results.push(checkSunsetRegister('.'));
results.push(checkSupabaseSweep('.'));

let ok = true;
for (const r of results) {
  console.log(`\n${r.ok ? '✅' : '❌'} ${r.name}`);
  r.lines.forEach((l) => console.log('   ' + l));
  ok &&= r.ok;
}
console.log(ok ? `\nRELEASE CHECK PASS — ready to tag v${version}` : '\nRELEASE CHECK FAIL');
process.exit(ok ? 0 : 1);
