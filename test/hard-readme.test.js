import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, meta } from './hard-common.js';

test('hard: README shows the 3x3 GIF, then each picture with its query and a timelapse link', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const a = readme.indexOf('<!-- hard:start -->'), b = readme.indexOf('<!-- hard:end -->');
  assert.ok(a > 0 && b > a, 'README has a hard block');
  const block = readme.slice(a, b), gif = block.indexOf('<img src="examples/hard/timelapse.gif"');
  assert.ok(gif > 0 && gif < block.indexOf('| | | |'), 'the 3x3 GIF comes before a 3-column table');
  for (const e of meta().examples) {
    assert.ok(block.includes(`<img src="examples/hard/${e.image}"`), `shows ${e.image}`);
    assert.ok(block.includes(`*"${e.query}"*`), `shows "${e.query}"`);
    assert.ok(block.includes(`<a href="examples/hard/${e.timelapse}">timelapse</a>`), `links ${e.timelapse}`);
  }
});
