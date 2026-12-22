// Nothing personal in a public repository (spec S6). Run by the foundation's release check over every
// tracked file. Hits are reported by file and line with the value masked — never the value itself.
// The words to keep out (friends' names, private projects) live in a git-ignored .private-words file,
// so the list itself never goes public. A missing list is a failure, so a release can't skip it.
// The history check (history.ts) uses the same patterns, so both agree on what counts as personal.
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types';
import { readText } from './files';

// Reserved names (RFC 2606): .invalid and .example can never be a real person's address.
const ALLOWED_EMAIL_DOMAINS = ['users.noreply.github.com', 'example.com', 'anthropic.com', 'invalid', 'example'];
// Role addresses that are ours and public on purpose, each named in full (the owner's decision, 21 Dec 2026). The whole address
// must match, ignoring capitals: any other address on the same domain is still caught. A commit is never signed with one.
const ROLE_ADDRESSES = ['notices@tekkster.works'];
// A longer address can end in a role address: EMAIL knows only plain letters, so it may start reading in the middle of one.
// A letter or number (of any alphabet) straight before it, or before the signs an address may hold, means it is longer.
const LONGER_BEFORE = /[\p{L}\p{N}\p{M}][!#$&'*/?^`{|}~]*$/u;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
// Assembled from parts so this file never matches itself.
// Supabase secret keys, sign-in tokens (JWTs), private keys, Anthropic API keys, GitHub tokens.
const SECRET = new RegExp(['sb_' + 'secret_', 'eyJ[A-Za-z0-9_-]{10,}\\.', '-----BEGIN [A-Z ]*' + 'PRIVATE KEY',
  'sk-' + 'ant-', 'gh' + 'p_[A-Za-z0-9]{30,}', 'github' + '_pat_',
  // A migration login's real address with a value after its name (design §5.6): MIGRATE_DATABASE_URL, and the foundation's
  // FOUNDATION_MIGRATE_DATABASE_URL (which ends the same way). The names alone, in docs, are fine, and so are made-up
  // addresses on hosts that can never be real (loopback, localhost, example, .invalid) as tests use.
  'MIGRATE' + '_DATABASE_URL["\']?\\s*[=:]\\s*["\']?postgres(?:ql)?://[^\\s"\'@]*@' +
    '(?!(?:127\\.0\\.0\\.1|localhost|(?:[\\w-]+\\.)*(?:example(?:\\.(?:com|org|net))?|invalid))(?=[:/\\s"\'?]|$))'].join('|'));

export function isAllowedEmail(address: string): boolean {
  const domain = (address.split('@').pop() ?? '').toLowerCase();
  return ALLOWED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d));
}

export function personalEmailsIn(line: string): string[] {
  return [...line.matchAll(EMAIL)]
    .filter((m) => !isAllowedEmail(m[0]) && !(ROLE_ADDRESSES.includes(m[0].toLowerCase()) && !LONGER_BEFORE.test(line.slice(0, m.index))))
    .map((m) => m[0]);
}

export function hasSecret(line: string): boolean {
  return SECRET.test(line);
}

// The private-words list as one case-insensitive whole-word matcher; re is null when the list is missing or empty.
// A line starting with # is a note, not a word. "Whole word" counts every alphabet's letters, so "Zoë" is found in
// "thanks, Zoë!" but never inside "Zoëlle" (plain \b treats ë as a word's end).
export function privateWordMatcher(root: string): { count: number; re: RegExp | null } {
  const words = readText(join(root, '.private-words')).split('\n').map((w) => w.trim()).filter((w) => w && !w.startsWith('#'));
  const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const edge = '[\\p{L}\\p{N}\\p{M}_]';
  return { count: words.length, re: words.length ? new RegExp(`(?<!${edge})(?:${words.map(escape).join('|')})(?!${edge})`, 'iu') : null };
}

export function checkNothingPersonal(root: string, files: string[]): CheckResult {
  const c = lineCollector();
  const { count: wordCount, re: wordRe } = privateWordMatcher(root);
  const hits = { email: [] as string[], secret: [] as string[], env: [] as string[], word: [] as string[] };

  for (const f of files) {
    if (/(^|\/)\.env/.test(f)) { hits.env.push(f); continue; }
    const text = readText(join(root, f));
    if (text.includes('\0')) continue; // binary
    text.split('\n').forEach((line, i) => {
      const at = `${f}:${i + 1}`;
      for (const e of personalEmailsIn(line)) hits.email.push(`${at} (${e[0]}…@…)`);
      if (hasSecret(line)) hits.secret.push(`${at} (a key or token)`);
      if (wordRe?.test(line)) hits.word.push(`${at} (a private word)`);
    });
  }

  const show = (xs: string[]) => (xs.length ? `: ${xs.slice(0, 20).join(', ')}${xs.length > 20 ? ` …and ${xs.length - 20} more` : ''}` : '');
  c.expect(`${files.length} files scanned: no personal email addresses${show(hits.email)}`, hits.email.length === 0);
  c.expect(`no keys or sign-in tokens${show(hits.secret)}`, hits.secret.length === 0);
  c.expect(`no .env files tracked${show(hits.env)}`, hits.env.length === 0);
  c.expect(wordCount ? `no private words (${wordCount} on the list)${show(hits.word)}` : 'the .private-words list exists and is not empty', wordCount > 0 && hits.word.length === 0);
  return c.result('nothing personal in a public repository');
}
