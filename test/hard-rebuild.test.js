import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePNG, decodePNG } from '../src/png.js';
import { timelapseGIF } from '../src/recorder.js';
import { captionLayout, wrapCaption, readCaption } from '../src/tile-captions.js';
import { decodeGIF } from './gifdecode.js';
import { ROOT } from './hard-common.js';

const SIDE = 96, CELL = 32;

/** A finished bench run of 9 queries; each picture grows a block row by row and has a 1px dark line at x = 1. */
function fakeRun(dir) {
  const runs = [];
  for (let q = 0; q < 9; q++) {
    const name = `0${q + 1}-scene-${q}`, frames = join(dir, name, 'frames'), color = [40 + q * 20, 200 - q * 15, 90 + q * 10, 255];
    mkdirSync(frames, { recursive: true });
    const pics = Array.from({ length: 6 }, (_, f) => {
      const d = new Uint8ClampedArray(SIDE * SIDE * 4).fill(255);
      for (let p = 0; p < Math.round((f / 5) * SIDE * 0.8) * SIDE; p++) d.set(color, p * 4);
      if (f > 0) for (let y = 0; y < SIDE; y++) d.set([0, 0, 0, 255], (y * SIDE + 1) * 4);
      return d;
    });
    pics.forEach((d, f) => writeFileSync(join(frames, `0000${f + 1}.png`), encodePNG(SIDE, SIDE, d)));
    writeFileSync(join(dir, name, 'final.png'), encodePNG(SIDE, SIDE, pics.at(-1)));
    writeFileSync(join(dir, name, 'timelapse.gif'), timelapseGIF(SIDE, SIDE, pics.map((d) => () => d)));
    runs.push({ agent: 'claude', query: `a hard scene number ${q}`, dir: name, ok: true, score: 7 + (q % 3), reason: 'ok', seconds: 1, toolCalls: 20, steps: 6, colors: 3 });
  }
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ size: SIDE, startedAt: 'now', runs }));
}

test('hard: one bench/examples.js call rebuilds pictures, per-picture timelapses, the 3x3 GIF and the README block', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-hard-'));
  try {
    const run = join(tmp, 'run'), out = join(tmp, 'examples', 'hard'), readme = join(tmp, 'README.md');
    fakeRun(run);
    writeFileSync(readme, '# x\n<!-- examples:start -->\nkeep\n<!-- examples:end -->\n<!-- hard:start -->\nold\n<!-- hard:end -->\ntail\n');
    execFileSync(process.execPath, [join(ROOT, 'bench/examples.js'), run, '--out', out, '--readme', readme,
      '--block', 'hard', '--cell', String(CELL), '--cols', '3', '--width', '240', '--clips'], { stdio: 'ignore', timeout: 30000 });
    const meta = JSON.parse(readFileSync(join(out, 'examples.json'), 'utf8'));
    assert.equal(meta.examples.length, 9);
    assert.equal(readdirSync(out).filter((f) => f.endsWith('.png')).length, 9);
    assert.equal(readdirSync(out).filter((f) => f.endsWith('.gif')).length, 10, '9 timelapses and the grid');
    for (const e of meta.examples) assert.ok(decodeGIF(readFileSync(join(out, e.timelapse))).frames.length > 2, e.timelapse);
    assert.equal(meta.timelapse.cell, CELL);
    const gif = decodeGIF(readFileSync(join(out, 'timelapse.gif'))), gap = (gif.width - 3 * CELL) / 4;
    const rowHeight = (gif.height - 4 * gap) / 3, captionHeight = rowHeight - CELL;
    assert.ok(Number.isInteger(gap) && gap >= 0 && Number.isInteger(captionHeight) && captionHeight > 0);
    // The 1px line at x = 1 survives the shrink to a third of the size (area average, not nearest neighbour).
    const last = gif.frames.at(-1).rgb, at = (x, y) => last[(y * gif.width + x) * 3];
    for (let t = 0; t < 9; t++) {
      const ox = gap + (t % 3) * (CELL + gap), oy = gap + Math.floor(t / 3) * (rowHeight + gap);
      assert.ok(at(ox, oy + CELL - 2) < 200, `tile ${t} keeps the thin line: ${at(ox, oy + CELL - 2)}`);
      const lines = readCaption(gif.frames[0].rgb, gif.width, ox, oy + CELL, CELL, captionHeight);
      assert.deepEqual(lines.filter(Boolean), wrapCaption(meta.examples[t].query, captionLayout(CELL).columns));
      assert.ok(!lines.some((l) => /\/\d+|Unscored/.test(l)));
    }
    assert.equal(decodePNG(readFileSync(join(out, meta.examples[0].image))).width, SIDE);
    const md = readFileSync(readme, 'utf8');
    assert.ok(md.includes('keep') && !md.includes('old') && md.endsWith('<!-- hard:end -->\ntail\n'), 'only the hard block changes');
    assert.match(md, /<img src="examples\/hard\/timelapse\.gif"/);
    assert.match(md, /\| \| \| \|\n\|:---:\|:---:\|:---:\|/);
    assert.match(md, /width="240" alt="a hard scene number 0"><br>\*"a hard scene number 0"\*<br><a href="examples\/hard\/01-a-hard-scene-number-0\.gif">timelapse<\/a>/);
    assert.doesNotMatch(md, /\d+\/10/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('hard: --hero writes the caption-free hero grid and a hero README block; --gif-only leaves just the timelapse', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-hero-'));
  try {
    const run = join(tmp, 'run'), out = join(tmp, 'examples', 'hard'), plain = join(tmp, 'examples'), readme = join(tmp, 'README.md');
    fakeRun(run);
    writeFileSync(readme, '# x\n<!-- examples:start -->\nold\n<!-- examples:end -->\n<!-- hard:start -->\nold\n<!-- hard:end -->\ntail\n');
    const examples = (args) => execFileSync(process.execPath, [join(ROOT, 'bench/examples.js'), run, '--readme', readme, '--cell', String(CELL), ...args], { stdio: 'ignore', timeout: 30000 });
    examples(['--out', out, '--block', 'hard', '--clips', '--hero']);
    const meta = JSON.parse(readFileSync(join(out, 'examples.json'), 'utf8'));
    assert.deepEqual(meta.hero, { image: 'hero.gif', cell: CELL, images: meta.timelapse.images });
    const hero = decodeGIF(readFileSync(join(out, 'hero.gif'))), side = 3 * CELL + 4 * 4;
    assert.deepEqual([hero.width, hero.height], [side, side], 'three tiles and four 4px gutters each way, no caption strips');
    assert.deepEqual([...hero.frames.at(-1).rgb.subarray(0, 3)], [25, 25, 25], 'dark gutter');
    assert.equal(readdirSync(out).filter((f) => f.endsWith('.gif')).length, 11, '9 clips, the captioned grid and the hero');
    let md = readFileSync(readme, 'utf8');
    const hard = md.slice(md.indexOf('<!-- hard:start -->'), md.indexOf('<!-- hard:end -->'));
    assert.match(hard, /<img src="examples\/hard\/hero\.gif" width="560" alt="Nine 96x96 illustrations painted stroke by stroke by an AI agent">/);
    assert.match(hard, /Nine 96×96 pictures.*<a href="examples\/hard\/timelapse\.gif">see the prompts<\/a>/);
    assert.ok(!hard.includes('| | |') && md.includes('<!-- examples:start -->\nold\n'), 'no table, and the other block is untouched');

    examples(['--out', plain, '--gif-only']);
    md = readFileSync(readme, 'utf8');
    assert.ok(md.includes('<!-- examples:start -->\n<p align="center"><img src="examples/timelapse.gif" alt="Timelapse of 9 96x96 drawings, each painted stroke by stroke by an agent"></p>\n<!-- examples:end -->'),
      'the examples block is the tiled timelapse alone');
    assert.ok(md.includes('examples/hard/hero.gif'), 'the hero block stays');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
