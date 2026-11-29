import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('ci: off, the test workflow only starts by hand and still runs npm test on Node 18 and Node 22', () => {
  const yml = readFileSync(ROOT + '.github/workflows/test.yml', 'utf8');
  // The only trigger: a push, a pull request or a schedule must not start it.
  assert.deepEqual(yml.match(/^on:.*(\n[ \t]+.*)*/gm), ['on: workflow_dispatch']);
  assert.match(yml, /^\s+node: \[18, 22\]$/m, 'one job for Node 18 and one for Node 22');
  assert.match(yml, /^\s+node-version: \$\{\{ matrix\.node \}\}$/m, 'each job installs its own Node');
  assert.match(yml, /^\s+- run: npm test$/m, 'each job runs npm test');
  // The tests call these binaries, and a GitHub runner does not promise them.
  const install = yml.match(/^\s+run: sudo apt-get .*$/m)?.[0] ?? '';
  for (const pkg of ['ffmpeg', 'webp']) assert.match(install, new RegExp(`\\b${pkg}\\b`), `installs ${pkg}`);
});

test('ci: npm test names the test files, so it runs the same on Node 18 and Node 22', () => {
  // Given the folder, Node 22 fails with "Cannot find module" and Node 18 runs the helper files in it as tests.
  const { scripts } = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8'));
  assert.equal(scripts.test, 'node --test test/*.test.js');
});

test('ci: check-remote says CI is off instead of waiting for a run', () => {
  // With no PATH beyond the shell's own tools there is no gh to ask, so it has to stop before it would.
  const run = spawnSync('/bin/sh', ['scripts/check-remote.sh', 'ci'], { cwd: ROOT, encoding: 'utf8', timeout: 10_000, env: { PATH: '/usr/bin:/bin' } });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /CI is off/);
});
