// `npm run refresh-foundation` (from ostiarch/): make the installed foundation copy match the folder above.
// Why this exists: Ostiarch installs the foundation as a COPY (install-links), and a plain `npm install` leaves an
// existing copy as it is, so a changed ../src or ../db is not picked up. The reliable way is to remove the installed
// copy and install it again. This removes ONE folder, ostiarch/node_modules/tekkster-foundation, and nothing else.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The one folder this script may remove: always <root>/node_modules/tekkster-foundation.
export function installedCopy(root) {
  const target = resolve(root, 'node_modules', 'tekkster-foundation');
  if (!target.startsWith(resolve(root) + sep) || target !== join(resolve(root), 'node_modules', 'tekkster-foundation')) throw new Error(`refusing to remove ${target}`);
  return target;
}

const npmInstall = (root) => spawnSync('npm', ['install'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }).status ?? 1;

// Returns npm's exit code (0 = fine). `install` is replaceable so a test never runs npm.
export function refreshFoundation(root, install = npmInstall) {
  rmSync(installedCopy(root), { recursive: true, force: true });
  return install(root);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(fileURLToPath(import.meta.url), '..', '..');
  console.log('Removing the installed foundation copy (node_modules/tekkster-foundation) and installing it again...');
  process.exit(refreshFoundation(root));
}
