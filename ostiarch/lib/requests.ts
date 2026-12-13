// Requests for Admin (0.8.1): the note's length rule, the tab's count, and the Requests block on People & Roles.
// Pure, with no server imports: the request form (Task 6) runs noteProblem in the browser, so a note that is too long
// is caught before it is sent; the Requests block (Task 7) runs requestView there too.
// Which characters a note may hold is judged by the database alone (foundation.request_note_problem, 0011): one copy
// of that rule, never a second one here. When the database refuses a note, Ostiarch shows the database's own words.
import { fail, isAppId, isRequestId, type ChangeState, type Send } from './change-state';
import type { RequestRow } from './ostiarch-core';

// Null when the note may be sent as far as length goes (an empty one means no note), else the words that say why not.
// Trimmed first of plain spaces (U+0020) only, as the database's btrim(note, ' ') does (pre-flight F5).
// Length is counted in code points, as the database's char_length does, so 280 emoji fit (F6).
export function noteProblem(note: string): string | null {
  const given = note.replace(/^ +| +$/g, '');
  if (given === '') return null;
  if ([...given].length > 280) return 'A note is at most 280 characters.';
  return null;
}

// How many waiting requests are yours to answer: every one you could decide, less those you abstained from.
export function toDecide(rows: RequestRow[]): number {
  return rows.filter((r) => !r.i_abstained).length;
}

// One row of the Requests block, as the person looking at it sees it.
// askedAt is the ISO time, drawn with <When> in the viewer's own zone: never a finished date string (F1).
// The note is passed through as it is, and drawn as plain text (React escapes it; no raw HTML anywhere, F13).
export type RequestView = {
  who: string; app: string; note: string | null; askedAt: string; abstainedText: string | null;
  buttons: ('approve' | 'decline' | 'abstain')[]; onYou: boolean; youAbstained: boolean;
};

// "Jane Doe abstained", "Jane Doe and John Smith abstained", "A, B and C abstained"; null when nobody has.
function abstainedWords(names: string[]): string | null {
  if (names.length === 0) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${list} abstained`;
}

// Which buttons show is the database's answer (ostiarch_requests, 0011), never worked out here:
//   - i_abstained: none (abstaining is final), and "You abstained";
//   - on_you: Approve and Decline, and "It's on you" (the last decider left can't abstain);
//   - may_abstain: Approve, Decline and Abstain;
//   - otherwise (the platform owner, the final stop): Approve and Decline.
export function requestView(r: RequestRow): RequestView {
  const buttons: RequestView['buttons'] = r.i_abstained ? [] : r.may_abstain && !r.on_you ? ['approve', 'decline', 'abstain'] : ['approve', 'decline'];
  return {
    who: r.requester_name, app: r.app_name, note: r.note, askedAt: r.asked_at, abstainedText: abstainedWords(r.abstained),
    buttons, onYou: !r.i_abstained && r.on_you, youAbstained: r.i_abstained,
  };
}

// A refusal as the Requests block shows it, above the list: whose request, then the database's own words, unchanged.
// "Joan Anderson, Palimpath: Already answered: ...". Kept above the list because the refresh may remove the row.
export function refusalLine(v: Pick<RequestView, 'who' | 'app'>, error: string): string {
  return `${v.who}, ${v.app}: ${error}`;
}

const NOTHING_SENT: ChangeState = { error: 'Something went wrong. Nothing was changed.' };

// Approve or Decline someone's waiting request: kind "decide_request" {request, decision}. Only the app, the request's
// id and the decision come from the browser; who decides is the database's caller, and it judges whether they may.
// A second answer is refused ("Already answered: ..."), and those words come back here through fail, word for word.
export async function decideFor(app: unknown, request: unknown, decision: unknown, send: Send): Promise<ChangeState> {
  if (!isAppId(app) || !isRequestId(request) || (decision !== 'approve' && decision !== 'decline')) return NOTHING_SENT;
  try { await send('decide_request', app, { request, decision }); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}

// Abstain from someone's waiting request: kind "abstain_request" {request}. Final for the caller. The database refuses
// the platform owner and the last decider left ("It's on you"), with its own words.
export async function abstainFor(app: unknown, request: unknown, send: Send): Promise<ChangeState> {
  if (!isAppId(app) || !isRequestId(request)) return NOTHING_SENT;
  try { await send('abstain_request', app, { request }); }
  catch (e) { return fail(e); }
  return { error: null, done: true };
}
