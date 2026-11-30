import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, meta } from './hard-common.js';

test('hard: README shows the 3x3 hero timelapse without duplicating static PNG cards', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const a = readme.indexOf('<!-- hard:start -->'), b = readme.indexOf('<!-- hard:end -->');
  assert.ok(a > 0 && b > a, 'README has a hard block');
  const block = readme.slice(a, b);
  assert.ok(block.includes('<img src="examples/hard/timelapse.gif"'), 'README embeds the 3x3 timelapse GIF');
  assert.ok(!block.includes('| | | |'), 'no duplicate static 3x3 image table under the hero timelapse');
  for (const e of meta().examples) {
    assert.ok(existsSync(join(ROOT, 'examples/hard', e.image)), `hard PNG exists: ${e.image}`);
    assert.ok(existsSync(join(ROOT, 'examples/hard', e.timelapse)), `hard clip exists: ${e.timelapse}`);
  }
});
