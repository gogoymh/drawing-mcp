import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

test('closed brush strokes, fill bucket and undo (no draw_shape)', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 50, height: 50, subject: 'house' });
    assert.equal((await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 10, height: 10 })).isError, true, 'draw_shape is removed');
    await c.call('select_brush', { brush: 'pencil' });
    await c.call('select_color', { color: 'black' });
    await c.call('stroke', { points: [[10, 10], [30, 10], [30, 30], [10, 30]], closed: true });
    assert.deepEqual(await c.pixel(10, 20), [0, 0, 0, 255]);
    assert.deepEqual(await c.pixel(20, 20), [0, 0, 0, 0]);

    await c.call('select_color', { color: 'rgba(0, 255, 0, 1)' });
    const f = await c.call('fill', { x: 20, y: 20 });
    assert.match(f.content[0].text, /Filled \d+ pixel/);
    assert.deepEqual(await c.pixel(20, 20), [0, 255, 0, 255]);
    assert.deepEqual(await c.pixel(40, 40), [0, 0, 0, 0], 'fill must not leak outside the outline');
    assert.deepEqual(await c.pixel(10, 20), [0, 0, 0, 255], 'fill keeps the outline');

    await c.call('undo');
    assert.deepEqual(await c.pixel(20, 20), [0, 0, 0, 0], 'undo restores the previous pixels');

    await c.call('select_color', { color: [255, 0, 0, 255] });
    await c.call('stroke', { points: [[40, 40]], brush: 'pen', size: 10 });
    assert.deepEqual(await c.pixel(40, 40), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(46, 46), [0, 0, 0, 0]);
    await c.call('stroke', { points: [[0, 49], [8, 49], [4, 41]], closed: true, brush: 'pencil' });
    await c.call('fill', { x: 4, y: 47 });
    assert.deepEqual(await c.pixel(4, 47), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(0, 41), [0, 0, 0, 0]);

    await c.call('select_brush', { brush: 'eraser' });
    await c.call('fill', { x: 40, y: 40 });
    assert.deepEqual(await c.pixel(40, 40), [0, 0, 0, 0], 'eraser + bucket clears the area');
  } finally { c.close(); }
});
