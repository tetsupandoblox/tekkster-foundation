// Times in the viewer's zone (0.8.1, F1). Every test names its zone, so none depends on this machine's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dayIn, formatWhen, wordsText } from './when.ts';

const lateUtc = '2026-12-13T23:59:00Z';

test('formatWhen: the day in UTC', () => {
  assert.equal(formatWhen(lateUtc, 'UTC', false), '13 Dec 2026');
});
test('formatWhen: the same instant is the next day in Auckland and the same day in Los Angeles', () => {
  assert.equal(formatWhen(lateUtc, 'Pacific/Auckland', false), '14 Dec 2026');
  assert.equal(formatWhen(lateUtc, 'America/Los_Angeles', false), '13 Dec 2026');
});
test('formatWhen: with the time, 24-hour, and September is "Sep", never "Sept"', () => {
  assert.equal(formatWhen('2026-09-05T08:07:00Z', 'UTC', true), '5 Sep 2026, 08:07');
  assert.equal(formatWhen(lateUtc, 'America/Los_Angeles', true), '13 Dec 2026, 15:59');
  assert.equal(formatWhen('2026-12-13T00:05:00Z', 'UTC', true), '13 Dec 2026, 00:05');
});
test('formatWhen: a full ISO time with an offset and microseconds, as the database sends it', () => {
  assert.equal(formatWhen('2026-12-13T14:05:00.123456+00:00', 'UTC', true), '13 Dec 2026, 14:05');
});
test('formatWhen: with the zone name, the short name follows the time', () => {
  assert.equal(formatWhen(lateUtc, 'America/Los_Angeles', true, true), '13 Dec 2026, 15:59 PST');
  assert.equal(formatWhen('2026-07-01T20:00:00Z', 'America/Los_Angeles', true, true), '1 Jul 2026, 13:00 PDT');
  assert.equal(formatWhen(lateUtc, 'UTC', true, true), '13 Dec 2026, 23:59 UTC');
});
test('formatWhen: something that is not a time comes back as it was', () => {
  assert.equal(formatWhen('not a time', 'UTC', true), 'not a time');
});
test('dayIn: the day in the given zone, in the date box\'s form', () => {
  assert.equal(dayIn(lateUtc, 'UTC'), '2026-12-13');
  assert.equal(dayIn(lateUtc, 'Pacific/Auckland'), '2026-12-14');
  assert.equal(dayIn('2026-12-14T07:30:00Z', 'America/Los_Angeles'), '2026-12-13');
  assert.equal(dayIn('2026-09-05T08:07:00Z', 'UTC'), '2026-09-05');
  assert.equal(dayIn('not a time', 'UTC'), '');
});
test('wordsText joins text and times in order', () => {
  assert.equal(wordsText(['asked ', { iso: lateUtc, withTime: false }], 'UTC'), 'asked 13 Dec 2026');
  assert.equal(wordsText(['from ', { iso: lateUtc, withTime: true }, '.'], 'Pacific/Auckland'), 'from 14 Dec 2026, 12:59.');
});

// The Log's "When" column (owner's addendum, 13 Dec): the viewer's zone through <When>, no longer a UTC label.
test('LogTable draws "When" with <When>, not as a UTC string', () => {
  const src = readFileSync(new URL('../components/LogTable.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('UTC</td>'), 'LogTable.tsx still writes "UTC</td>"');
  assert.ok(src.includes('<When'), 'LogTable.tsx does not render <When');
});
// Fix round 1: React 19 keeps the server's text under suppressHydrationWarning, so the zone comes from one shared hook
// (useSyncExternalStore: UTC on the server, the browser's zone right after). When and the Log's filter both use it.
test('useViewerZone: the server renders in UTC; the browser value is a real zone', async () => {
  const { serverZone, browserZone } = await import('../components/useViewerZone.ts');
  assert.equal(serverZone(), 'UTC');
  assert.equal(browserZone(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  const src = readFileSync(new URL('../components/useViewerZone.ts', import.meta.url), 'utf8');
  assert.ok(src.startsWith('"use client";'));
  assert.ok(/useSyncExternalStore\(subscribe, browserZone, serverZone\)/.test(src), 'the hook is not useSyncExternalStore(subscribe, browserZone, serverZone)');
});
test('<When> and LogTable both take their zone from useViewerZone, and nothing asks the browser directly', () => {
  for (const f of ['When.tsx', 'LogTable.tsx']) {
    const src = readFileSync(new URL(`../components/${f}`, import.meta.url), 'utf8');
    assert.ok(src.includes('from "./useViewerZone"') && src.includes('useViewerZone()'), `${f} does not use useViewerZone`);
    assert.ok(!src.includes('resolvedOptions()'), `${f} asks the browser for its zone itself`);
    assert.ok(!src.includes('suppressHydrationWarning'), `${f} relies on suppressHydrationWarning`);
  }
  const when = readFileSync(new URL('../components/When.tsx', import.meta.url), 'utf8');
  assert.ok(when.startsWith('"use client";'));
  assert.ok(when.includes('dateTime={iso}'));
  assert.ok(readFileSync(new URL('../components/LogTable.tsx', import.meta.url), 'utf8').includes('viewLog(lines, view, zone)'));
});
