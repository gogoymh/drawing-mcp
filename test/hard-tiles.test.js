import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readCaption } from '../src/tile-captions.js';
import { decodeGIF } from './gifdecode.js';
import { HARD, meta, png, shrunk, cellDiff } from './hard-common.js';

test('hard: timelapse.gif plays all 9 pictures on a 3x3 grid in sync and ends on the finished pictures', () => {
  const { timelapse, examples } = meta();
  assert.equal(timelapse?.image, 'timelapse.gif');
  assert.deepEqual([...timelapse.images].sort(), examples.map((e) => e.image).sort(), 'all 9 pictures are tiled');
  assert.ok(statSync(join(HARD, 'timelapse.gif')).size < 8 * 1024 * 1024, 'under 8 MB');
  const gif = decodeGIF(readFileSync(join(HARD, 'timelapse.gif')));
  const cell = timelapse.cell, gap = (gif.width - 3 * cell) / 4;
  const rowHeight = (gif.height - 4 * gap) / 3, captionHeight = rowHeight - cell;
  assert.ok(cell >= 256, `cell ${cell}`);
  assert.ok(Number.isInteger(gap) && gap >= 0 && Number.isInteger(captionHeight) && captionHeight > 0, `${gif.width}x${gif.height} is a captioned 3x3 grid of ${cell}px`);
  assert.ok(gif.frames.length >= 20, `frames ${gif.frames.length}`);
  const mid = gif.frames[Math.floor(gif.frames.length / 2)].rgb;
  timelapse.images.forEach((name, i) => {
    const entry = examples.find((e) => e.image === name);
    assert.ok(entry, `metadata for ${name}`);
    const img = shrunk(png(name), cell), ox = gap + (i % 3) * (cell + gap), oy = gap + Math.floor(i / 3) * (rowHeight + gap);
    const end = cellDiff(gif, gif.frames.at(-1).rgb, ox, oy, img), start = cellDiff(gif, gif.frames[0].rgb, ox, oy, img);
    // Nine detailed paintings share one 255-color GIF palette, so a tile full of saturated gradients lands a few levels off.
    assert.ok(end < 8, `tile ${i} ends as ${name}: diff ${end.toFixed(1)}`);
    assert.ok(start > end + 10, `tile ${i} starts far from ${name}: ${start.toFixed(1)} vs ${end.toFixed(1)}`);
    const half = cellDiff(gif, mid, ox, oy, img);
    assert.ok(half < start, `tile ${i} is on its way at mid-timeline: ${half.toFixed(1)} vs start ${start.toFixed(1)}`);
    const firstLines = readCaption(gif.frames[0].rgb, gif.width, ox, oy + cell, cell, captionHeight);
    const lastLines = readCaption(gif.frames.at(-1).rgb, gif.width, ox, oy + cell, cell, captionHeight);
    assert.deepEqual(firstLines, lastLines, `tile ${i} caption is shown from the first frame`);
    assert.equal(firstLines.filter(Boolean).join(' '), entry.query, `tile ${i} query`);
    assert.ok(!firstLines.some((l) => /\/\d+|Unscored/.test(l)), `tile ${i} hides score`);
  });
});
