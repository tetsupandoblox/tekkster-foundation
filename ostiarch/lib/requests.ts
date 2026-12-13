// Requests for Admin (0.8.1): the note's length rule and the tab's count. Pure, with no server imports: the request
// form (Task 6) runs noteProblem in the browser, so a note that is too long is caught before it is sent.
// Which characters a note may hold is judged by the database alone (foundation.request_note_problem, 0011): one copy
// of that rule, never a second one here. When the database refuses a note, Ostiarch shows the database's own words.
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
