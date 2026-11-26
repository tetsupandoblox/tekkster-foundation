// Nothing personal in the public HISTORY (spec S6; foundation 0.1.2, after the final review of step 1).
// A file that once held a name, address or key keeps it in git history after the line is deleted, and the
// history is as public as today's files. This reads every commit: who signed it, its message, and every line
// it added.
// Nothing found is ever printed, only the commit it is in.
//
// .history-accepted (tracked, public) lists commits whose PRIVATE-WORD hits the owner has seen and
// accepted, one per line: "<commit id>  <reason>". The reason must never repeat the word. The list can
// never excuse a key or an email: a leaked key is replaced, not accepted.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { type CheckResult, lineCollector } from './types';
import { readText } from './files';
import { hasSecret, isAllowedEmail, personalEmailsIn, privateWordMatcher } from './personal';

const MARK = '\u0001commit ';
const END_MESSAGE = '\u0001end-of-message';

export function checkPublicHistory(root: string): CheckResult {
  const c = lineCollector();
  const { count: wordCount, re: wordRe } = privateWordMatcher(root);
  const accepted = readText(join(root, '.history-accepted')).split('\n')
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/)[0].toLowerCase()).filter((a) => a.length >= 7);
  const isAccepted = (hash: string) => accepted.some((a) => hash.startsWith(a));

  const log = execFileSync('git', ['log', '--all', '-p', '--no-color', '--no-ext-diff',
    `--format=${MARK}%H%x09%an%x09%ae%x09%cn%x09%ce%n%B%n${END_MESSAGE}`], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

  const hits = { signer: new Set<string>(), email: new Set<string>(), secret: new Set<string>(), word: new Set<string>() };
  const acceptedUsed = new Set<string>();
  let commits = 0;
  let hash = '';
  let inMessage = false;
  const short = () => hash.slice(0, 7);
  const checkWords = (text: string) => {
    if (!wordRe?.test(text)) return;
    if (isAccepted(hash)) acceptedUsed.add(short());
    else hits.word.add(short());
  };

  for (const line of log.split('\n')) {
    if (line.startsWith(MARK)) {
      const [h, authorName, authorEmail, committerName, committerEmail] = line.slice(MARK.length).split('\t');
      hash = h;
      commits++;
      if (!isAllowedEmail(authorEmail) || !isAllowedEmail(committerEmail)) hits.signer.add(short());
      checkWords(authorName);
      checkWords(committerName);
      inMessage = true;
      continue;
    }
    if (line === END_MESSAGE) { inMessage = false; continue; }
    if (inMessage) { // the commit message is as public as the files
      if (personalEmailsIn(line).length) hits.email.add(short());
      if (hasSecret(line)) hits.secret.add(short());
      checkWords(line);
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue; // only lines a commit ADDED
    if (personalEmailsIn(line).length) hits.email.add(short());
    if (hasSecret(line)) hits.secret.add(short());
    checkWords(line);
  }

  const show = (xs: Set<string>) => (xs.size ? `: in commit${xs.size > 1 ? 's' : ''} ${[...xs].slice(0, 10).join(', ')}` : '');
  const n = acceptedUsed.size;
  c.expect(`${commits} commits scanned: every commit is signed with a no-reply address${show(hits.signer)}`, commits > 0 && hits.signer.size === 0);
  c.expect(`no personal email address was ever committed${show(hits.email)}`, hits.email.size === 0);
  c.expect(`no key or sign-in token was ever committed${show(hits.secret)}`, hits.secret.size === 0);
  c.expect(wordCount
    ? `no private word in any commit, commit message or signer name (${n} accepted commit${n === 1 ? '' : 's'} in .history-accepted)${show(hits.word)}`
    : 'the .private-words list exists and is not empty', wordCount > 0 && hits.word.size === 0);
  return c.result('nothing personal in the public history');
}
