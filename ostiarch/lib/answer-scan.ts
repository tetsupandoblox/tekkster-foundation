// The source scan for answering a request (0.8.1, F11), in check 7's style (step-down-scan.ts): decideRequest,
// abstainRequest and handOver in app/actions.ts must refresh their screens whether the database accepted the change
// or refused it, so a stale row (already answered, no longer needed, handed over already) goes away.
// So each body must call revalidatePath at its top level (brace depth 0): not inside an if, a loop or a callback,
// not after an early return, and not only in a comment (comments are removed first, as check 7 does).
// Pure, so it is tested with small made-up sources (answer-scan.test.ts).
import { bodyAfter, stripComments, type ScanLine } from './step-down-scan';

export type { ScanLine };

// Where the first top-level statement that starts with revalidatePath( begins in the body, or -1.
// A statement starts at the body's beginning, after a ";" or after a closed block. So "if (x) revalidatePath(...)",
// "else revalidatePath(...)", "x && revalidatePath(...)" and "() => revalidatePath(...)" don't count.
// String and template literals are stepped over, so a brace or the name inside one changes nothing.
function firstTopLevelRefresh(body: string): number {
  let depth = 0;
  let last = ';';
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < body.length && body[j] !== ch) j += body[j] === '\\' ? 2 : 1;
      if (depth === 0) last = ch;
      i = j + 1;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) last = ';'; }
    else if (depth === 0 && !/\s/.test(ch)) {
      if (last === ';' && /^revalidatePath\s*\(/.test(body.slice(i))) return i;
      last = ch;
    }
    i++;
  }
  return -1;
}

// True when the body refreshes at its top level, and nothing before that can return or throw (even inside an if).
function refreshesAlways(body: string): boolean {
  const at = firstTopLevelRefresh(body);
  return at !== -1 && !/\breturn\b|\bthrow\b/.test(body.slice(0, at));
}

export function scanAnswers(source: string): ScanLine[] {
  const src = stripComments(source);
  return ['decideRequest', 'abstainRequest', 'handOver'].flatMap((name) => {
    const decl = new RegExp(`export\\s+async\\s+function\\s+${name}\\s*\\(([^)]*)\\)\\s*(?::\\s*Promise<[^>{}]*>\\s*)?`).exec(src);
    const body = decl ? bodyAfter(src, decl.index + decl[0].length) : null;
    return [
      { label: `app/actions.ts declares ${name}`, ok: decl !== null && body !== null },
      { label: `${name} calls revalidatePath at the top of its body, so a refused answer refreshes too`, ok: body !== null && refreshesAlways(body) },
    ];
  });
}
