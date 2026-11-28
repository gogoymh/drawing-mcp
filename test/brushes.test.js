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

test('marker is translucent and the eraser clears to transparent', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'x', background: 'white' });
    await c.call('select_brush', { brush: 'marker' });
    await c.call('select_color', { color: '#0000ff' });
    // Self-overlapping stroke: a marker must not darken where it crosses itself.
    await c.call('stroke', { points: [[5, 20], [35, 20], [20, 20]] });
    const [r, g, b, a] = await c.pixel(20, 20);
    assert.equal(a, 255);
    assert.ok(b === 255 && r > 100 && r < 160 && g === r, `marker should be a 50% blue tint, got ${[r, g, b, a]}`);
    await c.call('select_brush', { brush: 'eraser', size: 10 });
    await c.call('stroke', { points: [[20, 20]] });
    assert.deepEqual(await c.pixel(20, 20), [0, 0, 0, 0]);
    assert.deepEqual(await c.pixel(2, 2), [255, 255, 255, 255]);
  } finally { c.close(); }
});

test('every brush type paints and the types look different', () => {
  const sigs = new Set();
  for (const [name, brush] of Object.entries(BRUSHES)) {
    const cv = new Canvas(60, 60, name === 'eraser' ? 'white' : 'transparent');
    cv.stroke([[10, 15], [50, 45]], brush, parseColor('black'));
    let touched = 0, sum = 0;
    for (let i = 3; i < cv.data.length; i += 4) {
      const changed = name === 'eraser' ? cv.data[i] < 255 : cv.data[i] > 0;
      if (changed) { touched++; sum += cv.data[i]; }
    }
    assert.ok(touched > 20, `${name} painted only ${touched} px`);
    sigs.add(`${touched}:${sum}`);
  }
  assert.equal(sigs.size, Object.keys(BRUSHES).length, 'each brush should leave a distinct mark');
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
