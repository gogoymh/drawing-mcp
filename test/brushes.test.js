import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';
import { Canvas, BRUSHES, parseColor } from '../src/canvas.js';

test('red pen paints opaque red along the path', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'line' });
    await c.call('select_brush', { brush: 'pen', size: 4 });
    await c.call('select_color', { color: 'red' });
    await c.call('stroke', { points: [[5, 20], [35, 20]] });
    assert.deepEqual(await c.pixel(20, 19), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(20, 5), [0, 0, 0, 0]);
  } finally { c.close(); }
});

test('marker is translucent and the eraser clears an upper layer to transparent', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'x', background: 'white' });
    await c.call('add_layer', { name: 'ink' });
    await c.call('select_brush', { brush: 'marker' });
    await c.call('select_color', { color: '#0000ff' });
    // Self-overlapping stroke: a marker must not darken where it crosses itself.
    await c.call('stroke', { points: [[5, 20], [35, 20], [20, 20]] });
    const [r, g, b, a] = await c.pixel(20, 20);
    assert.equal(a, 255);
    assert.ok(b === 255 && r > 100 && r < 160 && g === r, `marker should be a 50% blue tint, got ${[r, g, b, a]}`);
    await c.call('select_brush', { brush: 'eraser', size: 10 });
    await c.call('stroke', { points: [[20, 20]] });
    assert.deepEqual(await c.pixel(20, 20, 'ink'), [0, 0, 0, 0]);
    assert.deepEqual(await c.pixel(20, 20), [255, 255, 255, 255]);
  } finally { c.close(); }
});

const STRIPE = [[230, 40, 40, 255], [40, 160, 230, 255], [250, 210, 40, 255]];

/** 90x60 canvas striped in three colors on one layer, so painting, erasing and mixing brushes all leave a mark. */
function striped() {
  const cv = new Canvas(90, 60);
  for (let y = 0; y < 60; y++) for (let x = 0; x < 90; x++) cv.data.set(STRIPE[Math.floor(x / 6) % 3], (y * 90 + x) * 4);
  return cv;
}

test('26 brushes, and the same stroke leaves a different mark with each one', () => {
  assert.equal(Object.keys(BRUSHES).length, 26, `brushes: ${Object.keys(BRUSHES).join(', ')}`);
  const sigs = new Map();
  for (const [name, brush] of Object.entries(BRUSHES)) {
    const cv = striped(), orig = cv.data.slice();
    cv.stroke([[12, 15], [45, 40], [78, 22]], brush, [20, 20, 20, 255]);
    let touched = 0, diff = 0;
    for (let i = 0; i < orig.length; i += 4) {
      const dd = Math.abs(cv.data[i] - orig[i]) + Math.abs(cv.data[i + 1] - orig[i + 1]) + Math.abs(cv.data[i + 2] - orig[i + 2]) + Math.abs(cv.data[i + 3] - orig[i + 3]);
      if (dd) { touched++; diff += dd; }
    }
    assert.ok(touched > 20, `${name} changed only ${touched} px`);
    const sig = `${touched}:${diff}`;
    assert.ok(!sigs.has(sig), `${name} leaves the same mark as ${sigs.get(sig)}`);
    sigs.set(sig, name);
  }
});

test('calligraphy nib is thick in one direction and thin in the other', () => {
  const width = (pts, vertical) => {
    const cv = new Canvas(80, 80);
    cv.stroke(pts, { ...BRUSHES.calligraphy, size: 16 }, [0, 0, 0, 255]);
    let n = 0;
    for (let k = 0; k < 80; k++) { const i = vertical ? (k * 80 + 40) * 4 : (40 * 80 + k) * 4; if (cv.data[i + 3] > 128) n++; }
    return n;
  };
  const along = width([[10, 70], [70, 10]], true);  // '/' runs along the nib -> thin
  const across = width([[10, 10], [70, 70]], true); // '\' runs across the nib -> thick
  assert.ok(across >= along * 2.5, `across ${across} vs along ${along}`);
});

test('pixel brush fills whole pixels with no anti-aliasing', () => {
  const cv = new Canvas(20, 20);
  cv.stroke([[2.5, 2.5], [17.5, 12.5]], { ...BRUSHES.pixel, size: 1 }, [0, 0, 0, 255]);
  for (let i = 3; i < cv.data.length; i += 4) assert.ok(cv.data[i] === 0 || cv.data[i] === 255);
});
