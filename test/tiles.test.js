import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tiledTimelapseGIF } from '../src/recorder.js';
import { readCaption } from '../src/tile-captions.js';
import { decodePNG } from '../src/png.js';
import { decodeGIF } from './gifdecode.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUN = join(ROOT, 'bench/run.js'), EXAMPLES = join(ROOT, 'bench/examples.js'), FAKE_JUDGE = join(ROOT, 'test/fake-judge.js');

/** Mean absolute RGB difference between a cell of a decoded GIF frame and an RGBA image of the same size. */
function cellDiff(gif, rgb, ox, oy, img) {
  let sum = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const g = ((oy + y) * gif.width + ox + x) * 3, p = (y * img.width + x) * 4, a = img.data[p + 3] / 255;
    for (let c = 0; c < 3; c++) sum += Math.abs(rgb[g + c] - (img.data[p + c] * a + 255 * (1 - a)));
  }
  return sum / (img.width * img.height * 3);
}

test('tiles: 9 clips of different lengths play in sync on one 3x3 grid', () => {
  const cell = 32, gap = 4, colors = Array.from({ length: 9 }, (_, i) => [(i * 70) % 256, (i * 40 + 60) % 256, 255 - i * 25, 255]);
  const clips = colors.map((col, i) => {
    const n = 3 + i * 2; // 3..19 frames: a block of the clip's color grows row by row
    return { width: cell, height: cell, frames: Array.from({ length: n }, (_, f) => () => {
      const d = new Uint8ClampedArray(cell * cell * 4).fill(255), rows = Math.round((f * cell) / (n - 1));
      for (let p = 0; p < rows * cell; p++) d.set(col, p * 4);
      return d;
    }) };
  });
  const gif = decodeGIF(tiledTimelapseGIF(clips, { cell, gap, steps: 12 }));
  assert.equal(gif.width, 3 * cell + 4 * gap);
  assert.equal(gif.height, 3 * cell + 4 * gap);
  assert.ok(gif.frames.length >= 10 && gif.frames.length <= 12, `frames ${gif.frames.length}`);
  assert.ok(gif.frames.at(-1).delay > gif.frames[0].delay, 'finished grid holds longer');
  const at = (rgb, x, y) => [...rgb.subarray((y * gif.width + x) * 3, (y * gif.width + x) * 3 + 3)];
  colors.forEach((col, i) => {
    const ox = gap + (i % 3) * (cell + gap), oy = gap + Math.floor(i / 3) * (cell + gap);
    assert.deepEqual(at(gif.frames[0].rgb, ox + 5, oy + 5), [255, 255, 255], `tile ${i} starts blank`);
    for (const [x, y] of [[1, 1], [cell - 2, cell - 2]]) {
      at(gif.frames.at(-1).rgb, ox + x, oy + y).forEach((v, c) => assert.ok(Math.abs(v - col[c]) <= 12, `tile ${i} ends painted`));
    }
    const half = at(gif.frames[Math.floor(gif.frames.length / 2)].rgb, ox + cell / 2, oy + 2);
    half.forEach((v, c) => assert.ok(Math.abs(v - col[c]) <= 12, `tile ${i} is halfway at mid-timeline`));
  });
  assert.deepEqual(at(gif.frames.at(-1).rgb, 1, 1), [255, 255, 255], 'gap stays background');
});

test('tiles: committed examples/timelapse.gif animates the 3x3 grid to the 9 example pictures', () => {
  const meta = JSON.parse(readFileSync(join(ROOT, 'examples/examples.json'), 'utf8'));
  assert.equal(meta.timelapse?.image, 'timelapse.gif');
  assert.equal(meta.timelapse.images.length, 9);
  assert.ok(statSync(join(ROOT, 'examples/timelapse.gif')).size < 3 * 1024 * 1024, 'under 3 MB');
  const gif = decodeGIF(readFileSync(join(ROOT, 'examples/timelapse.gif')));
  const cell = meta.timelapse.cell ?? meta.size, gap = (gif.width - 3 * cell) / 4;
  const rowHeight = (gif.height - 4 * gap) / 3, captionHeight = rowHeight - cell;
  assert.ok(Number.isInteger(gap) && gap >= 0 && Number.isInteger(captionHeight) && captionHeight > 0, `${gif.width}x${gif.height}`);
  assert.ok(gif.frames.length >= 20, `frames ${gif.frames.length}`);
  meta.timelapse.images.forEach((name, i) => {
    const entry = meta.examples.find((e) => e.image === name);
    assert.ok(entry, `metadata for ${name}`);
    const img = decodePNG(readFileSync(join(ROOT, 'examples', name)));
    const ox = gap + (i % 3) * (cell + gap), oy = gap + Math.floor(i / 3) * (rowHeight + gap);
    const end = cellDiff(gif, gif.frames.at(-1).rgb, ox, oy, img), start = cellDiff(gif, gif.frames[0].rgb, ox, oy, img);
    assert.ok(end < 6, `tile ${i} ends as ${name}: diff ${end.toFixed(1)}`);
    assert.ok(start > end + 10, `tile ${i} starts far from the finished ${name}: ${start.toFixed(1)} vs ${end.toFixed(1)}`);
    const firstLines = readCaption(gif.frames[0].rgb, gif.width, ox, oy + cell, cell, captionHeight);
    const lastLines = readCaption(gif.frames.at(-1).rgb, gif.width, ox, oy + cell, cell, captionHeight);
    assert.deepEqual(firstLines, lastLines, `tile ${i} caption is shown from the first frame`);
    assert.equal(firstLines.slice(0, -1).filter(Boolean).join(' '), entry.query, `tile ${i} query`);
    assert.equal(firstLines.at(-1), `${entry.score}/10`, `tile ${i} score`);
  });
});

test('tiles: README shows the tiled timelapse above the examples table', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const block = readme.slice(readme.indexOf('<!-- examples:start -->'), readme.indexOf('<!-- examples:end -->'));
  const at = block.indexOf('<img src="examples/timelapse.gif"');
  assert.ok(at > 0 && at < block.indexOf('| | |'), 'GIF comes before the table');
});

test('tiles: bench/examples.js tiles a bench run into timelapse.gif and links it in the README', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-tiles-'));
  try {
    const run = join(tmp, 'run'), out = join(tmp, 'examples'), readme = join(tmp, 'README.md');
    const queries = ['sunny meadow with a winding river', 'scene b', 'scene c', 'broken scene d'];
    const q = queries.flatMap((s) => ['--query', s]);
    const judge = `${process.execPath} ${FAKE_JUDGE} {image} {query}`;
    execFileSync(process.execPath, [RUN, '--agent', 'scripted', ...q, '--size', '48', '--parallel', '4', '--judge', judge, '--out', run], { stdio: 'ignore' });
    writeFileSync(readme, '# x\n<!-- examples:start -->\nold\n<!-- examples:end -->\n');
    execFileSync(process.execPath, [EXAMPLES, run, '--out', out, '--readme', readme], { stdio: 'ignore' });
    const meta = JSON.parse(readFileSync(join(out, 'examples.json'), 'utf8'));
    assert.deepEqual(meta.timelapse, { image: 'timelapse.gif', cell: 256, images: meta.examples.map((e) => e.image) });
    const gif = decodeGIF(readFileSync(join(out, 'timelapse.gif')));
    const cell = 256, gap = 6, rowHeight = (gif.height - 3 * gap) / 2, captionHeight = rowHeight - cell;
    assert.equal(gif.width, 3 * cell + 4 * gap); // 4 clips still fill 3 columns, 2 rows
    assert.ok(Number.isInteger(captionHeight) && captionHeight > 0, `captionHeight ${captionHeight}`);
    assert.ok(gif.frames.length > 2);
    meta.examples.forEach((entry, i) => {
      const ox = gap + (i % 3) * (cell + gap), oy = gap + Math.floor(i / 3) * (rowHeight + gap);
      const lines = readCaption(gif.frames[0].rgb, gif.width, ox, oy + cell, cell, captionHeight);
      assert.equal(lines.slice(0, -1).filter(Boolean).join(' '), entry.query);
      assert.equal(lines.at(-1), entry.score != null ? `${entry.score}/10` : 'Unscored');
    });
    assert.match(readFileSync(readme, 'utf8'), /<img src="examples\/timelapse\.gif"/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
