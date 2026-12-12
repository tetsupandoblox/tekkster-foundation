// Ostiarch lives inside the foundation's repo but is NOT part of the package the apps install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const foundation = JSON.parse(readFileSync('package.json', 'utf8'));

test('the foundation package does not publish ostiarch', () => {
  assert.ok(Array.isArray(foundation.files) && foundation.files.length > 0, 'files is a list');
  for (const f of foundation.files) assert.ok(!/ostiarch/i.test(f), `files must not name ostiarch: ${f}`);
});

test('ostiarch is its own private app that installs the foundation from the folder above', () => {
  assert.ok(existsSync('ostiarch/package.json'), 'ostiarch/package.json exists');
  const app = JSON.parse(readFileSync('ostiarch/package.json', 'utf8'));
  assert.equal(app.name, 'ostiarch');
  assert.equal(app.private, true);
  assert.equal(app.dependencies['tekkster-foundation'], 'file:..');
  assert.match(app.dependencies.next, /^16\./);
});

test('node_modules and .next inside ostiarch are never committed', () => {
  const ignore = readFileSync('.gitignore', 'utf8').split('\n');
  assert.ok(ignore.includes('ostiarch/node_modules'));
  assert.ok(ignore.includes('ostiarch/.next'));
});
