// Ostiarch's old /apps address (0.8.0, final review I2): the App settings tab lived at /apps before 0.8.0.
// This pins the RULE in ostiarch/next.config.ts. Carrying the query string through (/apps?app=palimpath ->
// /settings?app=palimpath) is Next's own behaviour for redirects, which this test does not and cannot run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NextConfig } from 'next';
import imported from '../ostiarch/next.config.ts';

// ostiarch/ has no "type": "module", so under the test runner its config loads as CommonJS and the object arrives
// wrapped once more ({ default: config }). Unwrap either way.
const nextConfig = ((imported as { default?: NextConfig }).default ?? imported) as NextConfig;

test('next.config.ts: /apps and everything under it go to /settings, not permanently', async () => {
  assert.equal(typeof nextConfig.redirects, 'function');
  assert.deepEqual(await nextConfig.redirects!(), [
    { source: '/apps', destination: '/settings', permanent: false },
    { source: '/apps/:rest*', destination: '/settings/:rest*', permanent: false },
  ]);
});
