import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

const WHITE = [255, 255, 255, 255], SKY = [135, 206, 235, 255], RED = [255, 0, 0, 255];

test('erasing an upper layer reveals the picture below; erasing the background goes back to the background color', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'paper', background: 'white' });
    await c.call('select_color', { color: 'sky' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 40, height: 20 }); // sky on the background layer
    await c.call('add_layer', { name: 'detail' });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 40, height: 40 });

    await c.call('erase', { points: [[10, 10], [30, 10]], size: 6 });
    assert.deepEqual(await c.pixel(20, 10, 'detail'), [0, 0, 0, 0], 'upper layer becomes transparent');
    assert.deepEqual(await c.pixel(20, 10), SKY, 'the sky below shows through');

    await c.call('erase', { points: [[10, 10], [30, 10]], size: 6, layer: 'Background' });
    assert.deepEqual(await c.pixel(20, 10, 'Background'), WHITE, 'background layer goes back to white, not a hole');
    assert.deepEqual(await c.pixel(20, 10), WHITE);

    // The eraser brush, the bucket and the whole-layer erase do the same on the background.
    await c.call('delete_layer', { layer: 'detail' });
    await c.call('select_brush', { brush: 'soft_eraser' });
    await c.call('stroke', { points: [[5, 5]] });
    assert.equal((await c.pixel(5, 5))[3], 255, 'soft eraser on the background stays opaque');
    await c.call('select_brush', { brush: 'eraser' });
    await c.call('fill', { x: 35, y: 15 });
    assert.deepEqual(await c.pixel(35, 15), WHITE, 'eraser + bucket gives back the background color');
    await c.call('select_color', { color: 'red' });
    await c.call('select_brush', { brush: 'pen' });
    await c.call('stroke', { points: [[2, 35], [38, 35]] });
    await c.call('merge_layers', { all: true }); // flattening keeps the background color
    await c.call('erase', { all: true });
    assert.deepEqual(await c.pixel(20, 35), WHITE);
    assert.deepEqual(await c.pixel(0, 0), WHITE);
  } finally { c.close(); }
});

test('on a transparent canvas the eraser clears to transparent', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 20, height: 20, subject: 'clear' });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 20, height: 20 });
    await c.call('erase', { points: [[10, 10]], size: 6 });
    assert.deepEqual(await c.pixel(10, 10), [0, 0, 0, 0]);
    assert.deepEqual(await c.pixel(1, 1), RED);
  } finally { c.close(); }
});
