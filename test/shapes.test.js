import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

test('shapes, fill bucket and undo', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 50, height: 50, subject: 'house' });
    await c.call('select_brush', { brush: 'pencil' });
    await c.call('select_color', { color: 'black' });
    await c.call('draw_shape', { shape: 'rectangle', x: 10, y: 10, width: 20, height: 20, fill: false, outline: true });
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
    await c.call('draw_shape', { shape: 'ellipse', cx: 40, cy: 40, rx: 5, ry: 5 });
    assert.deepEqual(await c.pixel(40, 40), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(46, 46), [0, 0, 0, 0]);
    await c.call('draw_shape', { shape: 'polygon', points: [[0, 49], [8, 49], [4, 41]] });
    assert.deepEqual(await c.pixel(4, 47), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(0, 41), [0, 0, 0, 0]);

    await c.call('select_brush', { brush: 'eraser' });
    await c.call('fill', { x: 40, y: 40 });
    assert.deepEqual(await c.pixel(40, 40), [0, 0, 0, 0], 'eraser + bucket clears the area');
  } finally { c.close(); }
});
