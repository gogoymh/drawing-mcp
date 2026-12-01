import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePNG } from '../src/png.js';
import { DrawingBoard } from '../src/tools.js';

// 100x80 reference: white paper, a red 40x30 box at (20,20) inked with a 3px black border, and a black diagonal line.
function reference(dir) {
  const W = 100, H = 80, px = new Uint8ClampedArray(W * H * 4).fill(255);
  const put = (x, y, c) => { const o = (y * W + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; };
  for (let y = 17; y < 53; y++) for (let x = 17; x < 63; x++) put(x, y, x < 20 || x >= 60 || y < 20 || y >= 50 ? [0, 0, 0] : [220, 30, 30]);
  for (let i = 0; i < 25; i++) for (let k = 0; k < 3; k++) put(70 + i, 10 + i + k, [0, 0, 0]);
  const path = join(dir, 'ref.png');
  writeFileSync(path, encodePNG(W, H, px));
  return path;
}

test('trace_reference measures a region outline, its colour, and ink lines; compare shows both side by side', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  try {
    const ref = reference(dir);
    const b = new DrawingBoard({ autoView: 0 });
    await b.call('new_canvas', { width: 100, height: 80 });
    const r = await b.call('trace_reference', { path: ref, x: 40, y: 35, tolerance: 30 });
    const region = JSON.parse(r.content[0].text.split('\n')[1]);
    assert.equal(region.color, '#dc1e1e');
    const xs = region.points.map((p) => p[0]), ys = region.points.map((p) => p[1]);
    assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [20, 59, 20, 49], 'outline hugs the box');
    assert.ok(region.points.length <= 8, `a box simplifies to a few corners, got ${region.points.length}`);

    const l = await b.call('trace_reference', { path: ref, mode: 'lines', area: { x: 66, y: 5, width: 34, height: 40 } });
    const lines = JSON.parse(l.content[0].text.split('\n')[1]);
    assert.equal(lines.lines.length, 1, 'one diagonal line');
    const [p0, p1] = [lines.lines[0][0], lines.lines[0].at(-1)];
    assert.ok(Math.abs(Math.abs(p1[0] - p0[0]) - 24) <= 3, `line spans the diagonal: ${JSON.stringify(lines.lines[0])}`);
    assert.ok(lines.width >= 2 && lines.width <= 4, `ink width ${lines.width}`);

    const v = await b.call('view_canvas', { compare: ref });
    const png = Buffer.from(v.content[0].data, 'base64');
    assert.ok(png.readUInt32BE(16) > 200 * 2, 'picture and reference side by side');
    assert.match(v.content.at(-1).text, /right: reference/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('trace_reference region fills holes and bridges ink gaps into one clean silhouette', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trace-holes-'));
  try {
    // Skin-coloured 60x50 face with two dark "eyes" (holes) and a 2px ink line that nearly splits it.
    const W = 100, H = 80, px = new Uint8ClampedArray(W * H * 4).fill(255);
    const put = (x, y, c) => { const o = (y * W + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; };
    for (let y = 15; y < 65; y++) for (let x = 20; x < 80; x++) put(x, y, [230, 205, 170]);
    for (let y = 30; y < 40; y++) for (let x = 32; x < 42; x++) put(x, y, [60, 30, 20]);
    for (let y = 30; y < 40; y++) for (let x = 58; x < 68; x++) put(x, y, [60, 30, 20]);
    for (let y = 15; y < 62; y++) for (let x = 49; x < 51; x++) put(x, y, [40, 30, 30]); // ink stroke from the top edge
    const path = join(dir, 'face.png');
    writeFileSync(path, encodePNG(W, H, px));
    const b = new DrawingBoard({ autoView: 0 });
    await b.call('new_canvas', { width: W, height: H });
    const r = await b.call('trace_reference', { path, x: 30, y: 55, tolerance: 30 });
    const region = JSON.parse(r.content[0].text.split('\n')[1]);
    const xs = region.points.map((p) => p[0]), ys = region.points.map((p) => p[1]);
    assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], [20, 79, 15, 64], 'outline is the whole face');
    assert.ok(region.points.length <= 10, `holes and the ink notch do not pull the outline inward: ${JSON.stringify(region.points)}`);
    assert.match(r.content[0].text, /holes and gaps filled/);
    const raw = await b.call('trace_reference', { path, x: 30, y: 55, tolerance: 30, close: 0 });
    const notch = JSON.parse(raw.content[0].text.split('\n')[1]).points;
    assert.ok(notch.length > region.points.length, 'close=0 keeps the ink notch');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
