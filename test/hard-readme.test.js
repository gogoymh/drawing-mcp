import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { decodeGIF } from './gifdecode.js';
import { join } from 'node:path';
import { ROOT, meta } from './hard-common.js';

test('hard: README shows the 3x3 hero timelapse without duplicating static PNG cards', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const a = readme.indexOf('<!-- hard:start -->'), b = readme.indexOf('<!-- hard:end -->');
  assert.ok(a > 0 && b > a, 'README has a hard block');
  const block = readme.slice(a, b);
  assert.ok(block.includes('<img src="examples/hard/hero.gif"'), 'README embeds the caption-free 3x3 hero GIF');
  assert.ok(block.includes('href="examples/hard/timelapse.gif"'), 'README links the captioned timelapse with the prompts');
  assert.ok(readme.indexOf('<!-- hard:start -->') < readme.indexOf('[![License'), 'hero sits right under the title, above badges');
  const hero = decodeGIF(readFileSync(join(ROOT, 'examples/hard/hero.gif')));
  assert.equal(hero.width, hero.height, 'hero is a square grid with no caption strips');
  assert.ok(hero.frames.length >= 20, `hero animates: ${hero.frames.length} frames`);
  assert.ok(!block.includes('| | | |'), 'no duplicate static 3x3 image table under the hero timelapse');
  for (const e of meta().examples) {
    assert.ok(existsSync(join(ROOT, 'examples/hard', e.image)), `hard PNG exists: ${e.image}`);
    assert.ok(existsSync(join(ROOT, 'examples/hard', e.timelapse)), `hard clip exists: ${e.timelapse}`);
  }
});
