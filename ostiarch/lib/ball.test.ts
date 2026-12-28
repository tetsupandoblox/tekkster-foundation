import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barPath, BOUNCE_MS, HALF, hop, RADIUS, REST, TRAVEL_MS } from './ball.ts';

const all = TRAVEL_MS + BOUNCE_MS;
const times = Array.from({ length: all + 1 }, (_, i) => i);

test('the ball starts where it was, ends exactly on the chosen tab, and rests there', () => {
  const a = hop({ x: 40, lift: 0 }, 300, 0);
  assert.deepEqual([a.x, a.lift, a.done], [40, 0, false]);
  assert.deepEqual(hop({ x: 40, lift: 0 }, 300, all), { x: 300, lift: 0, squash: 0, done: true });
  assert.equal(hop({ x: 40, lift: 0 }, 300, 1e9).done, true);
});

test('it never flies past the tab, never sinks through the bar, and never jumps between two moments', () => {
  for (const [a, b] of [[40, 300], [300, 40]]) {
    const poses = times.map((t) => hop({ x: a, lift: 0 }, b, t));
    poses.forEach((p, i) => {
      assert.ok(p.x >= Math.min(a, b) && p.x <= Math.max(a, b), `x ${p.x} at ${i} ms`);
      assert.ok(p.lift >= -1e-9 && p.lift <= 15, `lift ${p.lift} at ${i} ms`);
      if (i) assert.ok(Math.abs(p.x - poses[i - 1].x) < 2 && Math.abs(p.lift - poses[i - 1].lift) < 0.5, `a jump at ${i} ms`);
    });
  }
});

test('a second click in mid-air goes on from there', () => {
  const mid = hop({ x: 40, lift: 0 }, 300, 200);
  const next = hop(mid, 120, 0);
  assert.equal(next.x, mid.x);
  assert.ok(Math.abs(next.lift - mid.lift) < 1e-9 && mid.lift > 5);
});

test('it bounces after it has landed', () => {
  assert.ok(Math.max(...times.filter((t) => t > TRAVEL_MS).map((t) => hop({ x: 0, lift: 0 }, 9, t).lift)) > 3);
});

test('the edge is one whole line that only runs forward along the top, wherever the ball is', () => {
  const w = 400, h = 60, top = 20, r = 20;
  for (let x = 0; x <= w; x += 1) {
    const d = barPath(w, h, top, x);
    assert.doesNotMatch(d, /NaN|Infinity/);
    assert.ok(d.endsWith('Z'));
    const n = d.split('A')[0].match(/-?[\d.]+/g)!.map(Number); // M r t H from C x y x y c y C x y x y to t H end
    const along = [n[0], n[2], n[7], n[13], n[15]];
    assert.deepEqual(along, [...along].sort((p, q) => p - q), `x = ${x}`);
    assert.deepEqual([along[0], along[4]], [r, w - r]);
  }
  assert.ok(barPath(w, h, top, 200).includes(`H${200 - HALF}C`));
});

test('a bar with hardly any width still gets a line', () => {
  assert.doesNotMatch(barPath(0, 60, 20, 0), /NaN|-/);
});

test('the ball floats: an even little gap to the line on both sides, never touching it, squashed or not', () => {
  const top = 20, x = 200, n = barPath(400, 60, top, x).split('A')[0].match(/-?[\d.]+/g)!.map(Number);
  const curves = [[n[2], top, ...n.slice(3, 9)], [n[7], n[8], ...n.slice(9, 15)]];
  assert.equal(n[6] - top - REST - RADIUS, 3, 'straight below the ball: the mock-up\'s 3px');
  const squash = Math.max(...times.map((t) => hop({ x: 0, lift: 0 }, 9, t).squash));
  for (const [wide, atLeast] of [[1, 2.39], [1 + squash, 1]]) {
    const nearest = curves.map((c) => Math.min(...Array.from({ length: 201 }, (_, i) => {
      const t = i / 200, u = 1 - t, at = (k: number) => u ** 3 * c[k] + 3 * u * u * t * c[k + 2] + 3 * u * t * t * c[k + 4] + t ** 3 * c[k + 6];
      return Math.hypot((at(0) - x) / wide, at(1) - top - REST) - RADIUS - 0.6; // 0.6: half the line's own thickness
    })));
    assert.ok(nearest[0] >= atLeast && nearest[0] < 3.5, `gap ${nearest[0]}`);
    assert.ok(Math.abs(nearest[0] - nearest[1]) < 0.02, 'the same on both sides');
  }
});
