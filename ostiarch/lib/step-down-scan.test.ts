// The check that "Step down to Member" takes only the app (scripts/gate-check.ts), fed small made-up sources.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanStepDown, stripComments } from './step-down-scan.ts';

const green = (src: string) => scanStepDown(src).every((l) => l.ok);

const GOOD = `"use server";
import { memberFor } from "tekkster-foundation/member";
// A note with a link: https://example.invalid/path
export async function stepDown(app: string): Promise<ChangeState> {
  let ownId: string | null = null;
  try {
    const { member } = await memberFor<{ id: string }>(await createServerSupabase());
    ownId = typeof member?.id === "string" ? member.id : null;
  } catch (e) { return fail(e); }
  const result = await stepDownFor(app, ownId, requestChange);
  if (result.done) { revalidatePath("/account"); }
  return result;
}
`;

test('scanStepDown: the real shape is green', () => {
  assert.equal(green(GOOD), true);
});

test('scanStepDown: a second parameter is red', () => {
  assert.equal(green(GOOD.replace('stepDown(app: string)', 'stepDown(app: string, member: string)')), false);
});

test('scanStepDown: an options object is red', () => {
  assert.equal(green(GOOD.replace('stepDown(app: string)', 'stepDown({ app, member }: { app: string; member: string })')), false);
});

test('scanStepDown: formData is red', () => {
  assert.equal(green(GOOD.replace('stepDown(app: string)', 'stepDown(formData: FormData)')), false);
});

test('scanStepDown: memberFor only in a comment is red', () => {
  const src = GOOD.replace('const { member } = await memberFor<{ id: string }>(await createServerSupabase());',
    '// was: memberFor(supabase)\n    /* memberFor<{ id: string }>(x) */\n    const member = { id: "m-1" };');
  assert.equal(green(src), false);
});

test('scanStepDown: memberFor in another function only is red', () => {
  const src = GOOD.replace('const { member } = await memberFor<{ id: string }>(await createServerSupabase());', 'const member = { id: "m-1" };')
    + '\nexport async function other(): Promise<void> { await memberFor(await createServerSupabase()); }\n';
  assert.equal(green(src), false);
});

test('scanStepDown: stepDownFor missing is red', () => {
  assert.equal(green(GOOD.replace('await stepDownFor(app, ownId, requestChange)', 'await requestChange("set_role", app, { member: ownId, role: "member" })')), false);
});

test('scanStepDown: no stepDown at all is red', () => {
  assert.equal(green('export async function leaveAccount() {}'), false);
});

test('stripComments: drops comments, keeps strings that look like comments', () => {
  assert.equal(stripComments('a // x\nb /* y */ c "http://z" \'/*q*/\''), 'a \nb  c "http://z" \'/*q*/\'');
});
