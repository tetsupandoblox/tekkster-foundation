// The check that answering a request always refreshes the screens (F11), fed small made-up sources.
// A refused answer must refresh too, so a stale row goes away: no if may skip revalidatePath.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanAnswers } from './answer-scan.ts';

const green = (src: string) => scanAnswers(src).every((l) => l.ok);

const GOOD = `"use server";
// A note with a link: https://example.invalid/path
export async function decideRequest(app: string, request: number, decision: 'approve' | 'decline'): Promise<ChangeState> {
  const result = await decideFor(app, request, decision, requestChange);
  revalidatePath("/people");
  revalidatePath("/account");
  revalidatePath("/", "layout");
  return result;
}

export async function abstainRequest(app: string, request: number): Promise<ChangeState> {
  const result = await abstainFor(app, request, requestChange);
  revalidatePath("/people");
  return result;
}

export async function handOver(app: string, member: string): Promise<ChangeState> {
  const result = await handOverFor(app, member, requestChange);
  revalidatePath("/settings");
  revalidatePath("/people");
  revalidatePath("/account");
  revalidatePath("/", "layout");
  return result;
}
`;

test('scanAnswers: revalidatePath at the top of all three bodies is green', () => {
  assert.equal(green(GOOD), true);
  assert.equal(scanAnswers(GOOD).length, 6);
});

test("scanAnswers: handOver's revalidates moved inside if (result.done) { ... } is red, on handOver's line", () => {
  const src = GOOD.replace(
    '  revalidatePath("/settings");\n  revalidatePath("/people");\n  revalidatePath("/account");\n  revalidatePath("/", "layout");\n',
    '  if (result.done) {\n    revalidatePath("/settings");\n    revalidatePath("/people");\n    revalidatePath("/account");\n    revalidatePath("/", "layout");\n  }\n');
  assert.notEqual(src, GOOD);
  const red = scanAnswers(src).filter((l) => !l.ok).map((l) => l.label);
  assert.deepEqual(red, ['handOver calls revalidatePath at the top of its body, so a refused answer refreshes too']);
});

test('scanAnswers: revalidatePath only inside if (result.done) { ... } is red', () => {
  const src = GOOD.replace('  revalidatePath("/people");\n  return result;\n}\n',
    '  if (result.done) { revalidatePath("/people"); }\n  return result;\n}\n');
  assert.notEqual(src, GOOD);
  assert.equal(green(src), false);
});

test('scanAnswers: an if with no braces is red too', () => {
  const src = GOOD.replace('  revalidatePath("/people");\n  return result;\n}\n',
    '  if (result.done) revalidatePath("/people");\n  return result;\n}\n');
  assert.notEqual(src, GOOD);
  assert.equal(green(src), false);
});

test('scanAnswers: an early return before revalidatePath is red', () => {
  const src = GOOD.replace('  const result = await abstainFor(app, request, requestChange);\n',
    '  const result = await abstainFor(app, request, requestChange);\n  if (!result.done) return result;\n');
  assert.notEqual(src, GOOD);
  assert.equal(green(src), false);
});

test('scanAnswers: revalidatePath only in a comment is red', () => {
  const src = GOOD.replace('  revalidatePath("/people");\n  return result;\n}\n',
    '  // revalidatePath("/people");\n  /* revalidatePath("/account"); */\n  return result;\n}\n');
  assert.notEqual(src, GOOD);
  assert.equal(green(src), false);
});

test('scanAnswers: revalidatePath in another function only is red', () => {
  const src = GOOD.replace('  revalidatePath("/people");\n  return result;\n}\n', '  return result;\n}\n')
    + '\nexport async function other(): Promise<void> {\n  revalidatePath("/people");\n}\n';
  assert.equal(green(src), false);
});

test('scanAnswers: a missing function is red', () => {
  assert.equal(green(GOOD.replace('function abstainRequest', 'function somethingElse')), false);
  assert.equal(green(GOOD.replace('function decideRequest', 'function somethingElse')), false);
  assert.equal(green(GOOD.replace('function handOver(', 'function somethingElse(')), false);
  assert.equal(green('export async function setRole() {}'), false);
});
