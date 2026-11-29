import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('ci: README promises no CI while it is off', () => {
  const md = readFileSync(ROOT + 'README.md', 'utf8');
  assert.doesNotMatch(md, /actions\/workflows\//, 'no badge or link to workflow runs');
  assert.doesNotMatch(md, /every push|GitHub Actions/i, 'no claim that a push is tested');
});
