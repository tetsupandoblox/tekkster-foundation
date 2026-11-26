// Nothing personal in a public repository (spec S6). Run by the foundation's release check over every
// tracked file. Hits are reported by file and line with the value masked — never the value itself.
// The words to keep out (friends' names, private projects) live in a git-ignored .private-words file,
// so the list itself never goes public. A missing list is a failure, so a release can't skip it.
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types.ts';
import { readText } from './files.ts';

const ALLOWED_EMAIL_DOMAINS = ['users.noreply.github.com', 'example.com', 'anthropic.com'];
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
// Assembled from parts so this file never matches itself.
const SECRET = new RegExp(['sb_' + 'secret_', 'eyJ[A-Za-z0-9_-]{10,}\\.', '-----BEGIN [A-Z ]*' + 'PRIVATE KEY'].join('|'));

export function checkNothingPersonal(root: string, files: string[]): CheckResult {
  const c = lineCollector();
  const words = readText(join(root, '.private-words')).split('\n').map((w) => w.trim()).filter(Boolean);
  const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRe = words.length ? new RegExp(`\\b(?:${words.map(escape).join('|')})\\b`, 'i') : null;
  const hits = { email: [] as string[], secret: [] as string[], env: [] as string[], word: [] as string[] };

  for (const f of files) {
    if (/(^|\/)\.env/.test(f)) { hits.env.push(f); continue; }
    const text = readText(join(root, f));
    if (text.includes('\0')) continue; // binary
    text.split('\n').forEach((line, i) => {
      const at = `${f}:${i + 1}`;
      for (const m of line.matchAll(EMAIL)) {
        const domain = m[1].toLowerCase();
        if (!ALLOWED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) hits.email.push(`${at} (${m[0][0]}…@…)`);
      }
      if (SECRET.test(line)) hits.secret.push(`${at} (a key or token)`);
      if (wordRe?.test(line)) hits.word.push(`${at} (a private word)`);
    });
  }

  const show = (xs: string[]) => (xs.length ? `: ${xs.slice(0, 20).join(', ')}${xs.length > 20 ? ` …and ${xs.length - 20} more` : ''}` : '');
  c.expect(`${files.length} files scanned: no personal email addresses${show(hits.email)}`, hits.email.length === 0);
  c.expect(`no keys or sign-in tokens${show(hits.secret)}`, hits.secret.length === 0);
  c.expect(`no .env files tracked${show(hits.env)}`, hits.env.length === 0);
  c.expect(words.length ? `no private words (${words.length} on the list)${show(hits.word)}` : 'the .private-words list exists and is not empty', words.length > 0 && hits.word.length === 0);
  return c.result('nothing personal in a public repository');
}
