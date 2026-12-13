// The cases a request's note is held to (foundation 0.8.1), by its one judge: the database's
// foundation.request_note_problem (migration 0011; checked by block requests0011 of the scratch suite). Ostiarch's
// noteProblem (lib/requests.ts) checks only length, and shows the database's words when it refuses a note.
// Each case says whether the note is accepted, judged on the text after trimming. Only plain spaces (U+0020) are trimmed
// (pre-flight F5), so every refused character below sits in the middle of words ('a<char>b'), where no trim could
// remove it, and a leading tab is refused. Made-up text only. Pure data.
export const NOTE_CASES: [note: string, ok: boolean][] = [
  ['', true],                                    // no note
  ['   ', true],                                 // only spaces: no note
  ['Happy to help with the map tiles', true],
  ['a'.repeat(280), true],                       // exactly 280 characters
  ['😀'.repeat(280), true],                      // 280 emoji: one character each (code points, not UTF-16 units)
  ['<b>hi</b>', true],                           // markup is fine: it is always shown as text
  ['  hi  ', true],                              // spaces trimmed
  ['a'.repeat(281), false],                      // one too many
  ['a\nb', false],                               // a line break
  ['a\tb', false],                               // a tab
  ['a\u0007b', false],                           // a C0 control (bell)
  ['a\u0085b', false],                           // a C1 control (next line)
  ['a\u061Cb', false],                           // an Arabic letter mark (a direction mark)
  ['a\u200Fb', false],                           // a right-to-left mark
  ['a\u202Eb', false],                           // a right-to-left override
  ['a\u2066b', false],                           // a left-to-right isolate
  ['a\u2028b', false],                           // a line separator
  ['\thi', false],                               // a leading tab: only plain spaces are trimmed
];
