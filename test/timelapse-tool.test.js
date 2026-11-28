import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodeGIF } from './gifdecode.js';

test('save_timelapse writes a GIF from the blank canvas to the last stroke', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-tl-'));
  const c = await connect();
  try {
    const early = await c.call('save_timelapse', { path: join(dir, 'x.gif') });
    assert.equal(early.isError, true);
    await c.call('new_canvas', { width: 64, height: 64, subject: 'flag', background: 'white' });
    await c.call('select_color', { color: '#0000ff' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 32, height: 64 });
    await c.call('select_color', { color: '#ff0000' });
    await c.call('select_brush', { brush: 'pen', size: 6 });
    await c.call('stroke', { strokes: [[[40, 10], [60, 10]], [[40, 30], [60, 30]], [[40, 50], [60, 50]]] });
    const out = join(dir, 'sub', 'timelapse.gif');
    const res = await c.call('save_timelapse', { path: out, duration: 2 });
    assert.ok(!res.isError, res.content[0].text);
    assert.match(res.content[0].text, /5-step timelapse GIF/);
    const gif = decodeGIF(readFileSync(out));
    assert.equal(gif.width, 256); // 64px canvas is upscaled 4x
    assert.equal(gif.frames.length, 5);
    const px = (f, x, y) => [...gif.frames[f].rgb.subarray((y * 256 + x) * 3, (y * 256 + x) * 3 + 3)];
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
    assert.ok(near(px(0, 50, 50), [255, 255, 255]), 'first frame is the blank canvas');
    assert.ok(near(px(1, 50, 50), [0, 0, 255]), 'then the blue rectangle');
    assert.ok(near(px(1, 200, 40), [255, 255, 255]), 'no stroke yet');
    assert.ok(near(px(2, 200, 40), [255, 0, 0]), 'first stroke');
    assert.ok(near(px(2, 200, 200), [255, 255, 255]), 'third stroke not yet');
    assert.ok(near(px(4, 200, 200), [255, 0, 0]), 'last frame has every stroke');
    assert.equal(gif.frames[4].delay, 2000); // finished picture holds
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});
