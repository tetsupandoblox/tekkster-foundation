// The source scan behind check 7 (scripts/gate-check.ts): "Step down to Member" takes only the app from the browser.
// A "use server" module can't be imported under tsx (it pulls in server-only and next/cache), so the action's
// source is read as text. Pure, so it is tested with small made-up sources (step-down-scan.test.ts).
//
// Comments are removed first, so a comment can never keep a line green. Only the body of stepDown is searched,
// so another function in the file calling memberFor doesn't count either.

export type ScanLine = { label: string; ok: boolean };

// Remove // and /* */ comments, leaving string and template literals alone (a URL in a string keeps its "//").
export function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

// The text between the function's opening brace and its matching closing brace, or null if not found.
export function bodyAfter(src: string, from: number): string | null {
  const open = src.indexOf('{', from);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  return null;
}

export function scanStepDown(source: string): ScanLine[] {
  const src = stripComments(source);
  const decl = /export\s+async\s+function\s+stepDown\s*\(([^)]*)\)\s*(?::\s*Promise<[^>{}]*>\s*)?/.exec(src);
  const body = decl ? bodyAfter(src, decl.index + decl[0].length) : null;
  return [
    { label: 'app/account/actions.ts declares stepDown', ok: decl !== null && body !== null },
    { label: 'stepDown declares only (app: string)', ok: decl !== null && /^\s*app\s*:\s*string\s*$/.test(decl[1]) },
    { label: 'stepDown itself asks memberFor who is asking, on the server', ok: body !== null && /\bmemberFor\s*(<[^>]*>+)?\s*\(/.test(body) },
    { label: 'stepDown itself sends through stepDownFor (own id, role member)', ok: body !== null && /\bstepDownFor\s*\(/.test(body) },
  ];
}
