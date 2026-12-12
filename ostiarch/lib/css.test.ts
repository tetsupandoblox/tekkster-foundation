// Guards the frozen corner: the Person header cell must outrank the app headers when the grid scrolls sideways.
// A cascade bug here is invisible to type checks, so this reads globals.css and compares selector specificity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
type Rule = { selector: string; z: number; order: number };
const rules: Rule[] = [];
let order = 0;
for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  const z = /z-index:\s*(\d+)/.exec(m[2]);
  if (!z) { order++; continue; }
  for (const sel of m[1].split(',')) rules.push({ selector: sel.trim(), z: Number(z[1]), order });
  order++;
}
// Tiny specificity: [ids, classes + attributes + pseudo-classes, elements].
function spec(sel: string): [number, number, number] {
  const ids = (sel.match(/#[\w-]+/g) ?? []).length;
  const classes = (sel.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  const elements = (sel.replace(/\.[\w-]+|\[[^\]]*\]|:+[\w-]+|#[\w-]+/g, ' ').match(/[a-zA-Z][\w-]*/g) ?? []).length;
  return [ids, classes, elements];
}
const beats = (a: [number, number, number], b: [number, number, number]) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
const matchesCorner = (r: Rule, row: string) => r.selector.includes('thead') && r.selector.includes('.person') && r.selector.includes(row);

test('the frozen Person corner outranks the app headers in both header rows', () => {
  const headerRules = rules.filter((r) => /thead tr(:first-child|\.filters) th$/.test(r.selector));
  assert.equal(headerRules.length, 2, 'expected one header rule per header row');
  for (const row of ['tr:first-child', 'tr.filters']) {
    const header = headerRules.find((r) => r.selector.includes(row))!;
    const corner = rules.find((r) => matchesCorner(r, row));
    assert.ok(corner, `no corner rule for ${row}`);
    assert.ok(corner.z > header.z, `corner z-index ${corner.z} must exceed header z-index ${header.z}`);
    assert.ok(beats(spec(corner.selector), spec(header.selector)), `"${corner.selector}" must be more specific than "${header.selector}"`);
  }
});
