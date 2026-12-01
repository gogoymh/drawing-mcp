import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePNG, decodePNG } from '../src/png.js';
import { DrawingBoard, TOOLS } from '../src/tools.js';

// 100x80 white reference with a red 40x30 box at (20,20).
function reference(dir) {
  const W = 100, H = 80, px = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 20; y < 50; y++) for (let x = 20; x < 60; x++) { const o = (y * W + x) * 4; px[o + 1] = px[o + 2] = 30; }
  const path = join(dir, 'ref.png');
  writeFileSync(path, encodePNG(W, H, px));
  return path;
}
const rgb = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));

test('compare shows picture and reference side by side, and grid rules both halves alike', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'compare-'));
  try {
    const ref = reference(dir);
    const b = new DrawingBoard({ autoView: 0 });
    await b.call('new_canvas', { width: 100, height: 80, background: 'white' });

    const plain = await b.call('view_canvas', { compare: ref, scale: 1 });
    const p = decodePNG(Buffer.from(plain.content[0].data, 'base64'));
    assert.equal(p.width, 100 * 2 + 6, 'picture | gap | reference');
    assert.match(plain.content.at(-1).text, /right: reference/);
    const right = 106; // reference half starts after the picture and the gap
    assert.deepEqual(rgb(p, right + 30, 30), [255, 30, 30], 'reference keeps its pixels');
    assert.deepEqual(rgb(p, right + 70, 60), [255, 255, 255]);

    const ruled = decodePNG(Buffer.from((await b.call('view_canvas', { compare: ref, scale: 1, grid: 20 })).content[0].data, 'base64'));
    // Column x=40 is a grid line on both halves; x=30 stays clean on both.
    assert.notDeepEqual(rgb(ruled, 40, 70), [255, 255, 255], 'grid on the picture');
    assert.notDeepEqual(rgb(ruled, right + 40, 70), [255, 255, 255], 'same grid line on the reference');
    assert.deepEqual(rgb(ruled, right + 30, 70), [255, 255, 255], 'between grid lines the reference is untouched');
    assert.deepEqual(rgb(ruled, right + 40, 70), rgb(ruled, 40, 70), 'both halves ruled identically over white');

    // The reference cache is not drawn on: a later plain compare is clean again.
    const again = decodePNG(Buffer.from((await b.call('view_canvas', { compare: ref, scale: 1 })).content[0].data, 'base64'));
    assert.deepEqual(rgb(again, right + 40, 70), [255, 255, 255]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no tool extracts shapes or lines from a reference: copies are drawn by eye', () => {
  assert.equal(TOOLS.find((t) => t.name === 'trace_reference'), undefined);
});
