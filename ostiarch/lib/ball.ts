// The ball in the hollow (the owner's choice, 27 Dec 2026): the bar's own edge makes room for the tab you are on, and a
// small warm light lies in the dip. It hops to the next tab like a little animated lamp: keep it warm, round and lively, never cold
// or technical. Pure sums, so they are tested without a browser (test/ostiarch-ball.test.ts); BallTabs.tsx draws them.

export const HALF = 31; // half the hollow's width
const DEEP = 15; // how far the edge dips
export const RADIUS = 9; // the ball's (its size is also in globals.css: 18px)
// How far below the edge the middle of the resting ball is. The ball floats: it never touches the line, like a magnet
// train above its rail. These are the mock-up's own measures, which the owner called perfect (27 Dec 2026): 3px from
// the ball to the middle of the line. A test holds them.
export const REST = 3;
const HOP = 15; // how high the ball flies
export const TRAVEL_MS = 480;
export const BOUNCE_MS = 560;

// The bar's outline: a pill from (0, top) to (width, height), with a hollow in its upper edge around x.
// Near an end the hollow keeps clear of the round corner, so the line never crosses itself.
export function barPath(width: number, height: number, top: number, x: number): string {
  const r = Math.max(0, Math.min((height - top) / 2, width / 2));
  const n = (v: number) => Math.round(v * 100) / 100;
  const from = Math.max(r, x - HALF), to = Math.min(width - r, x + HALF);
  const c = Math.min(width - r, Math.max(r, x));
  const left = (c - from) / HALF, right = (to - c) / HALF; // 1, or less near an end
  return `M${n(r)} ${n(top)}H${n(from)}C${n(c - 15 * left)} ${n(top)} ${n(c - 17 * left)} ${n(top + DEEP)} ${n(c)} ${n(top + DEEP)}C${n(c + 17 * right)} ${n(top + DEEP)} ${n(c + 15 * right)} ${n(top)} ${n(to)} ${n(top)}H${n(width - r)}A${n(r)} ${n(r)} 0 0 1 ${n(width - r)} ${n(height)}H${n(r)}A${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(top)}Z`;
}

export type Pose = { x: number; lift: number; squash: number; done: boolean };

// Where the ball is, ms after it set out. start: where it was, which may be in the air when a second click comes.
export function hop(start: { x: number; lift: number }, goal: number, ms: number): Pose {
  if (ms >= TRAVEL_MS + BOUNCE_MS) return { x: goal, lift: 0, squash: 0, done: true };
  if (ms < TRAVEL_MS) {
    const p = Math.max(0, ms) / TRAVEL_MS;
    const e = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
    return { x: start.x + (goal - start.x) * e, lift: HOP * Math.sin(Math.PI * p) + start.lift * (1 - p) ** 2, squash: 0, done: false };
  }
  const q = (ms - TRAVEL_MS) / BOUNCE_MS, wave = Math.abs(Math.sin(q * Math.PI * 3)), fade = (1 - q) ** 2;
  return { x: goal, lift: wave * 7 * fade, squash: Math.max(0, 1 - wave * 4) * 0.16 * fade, done: false };
}
