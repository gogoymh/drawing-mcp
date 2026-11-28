import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decodeGIF } from './gifdecode.js';
import { HARD, meta, png, shrunk, cellDiff } from './hard-common.js';

test('hard: every picture has its own timelapse GIF that starts blank and ends as the picture', () => {
  for (const e of meta().examples) {
    assert.ok(e.timelapse?.endsWith('.gif'), `${e.image} has a timelapse`);
    assert.ok(statSync(join(HARD, e.timelapse)).size < 4 * 1024 * 1024, `${e.timelapse} under 4 MB`);
    const gif = decodeGIF(readFileSync(join(HARD, e.timelapse)));
    assert.equal(gif.width, gif.height);
    assert.ok(gif.frames.length >= 10, `${e.timelapse} frames ${gif.frames.length}`);
    const img = shrunk(png(e.image), gif.width);
    const end = cellDiff(gif, gif.frames.at(-1).rgb, 0, 0, img), start = cellDiff(gif, gif.frames[0].rgb, 0, 0, img);
    assert.ok(end < 6, `${e.timelapse} ends as ${e.image}: diff ${end.toFixed(1)}`);
    assert.ok(start > end + 10, `${e.timelapse} starts far from the finished picture: ${start.toFixed(1)} vs ${end.toFixed(1)}`);
  }
});
