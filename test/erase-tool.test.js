import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

const RED = [255, 0, 0, 255], CLEAR = [0, 0, 0, 0];
const say = (r) => r.content.at(-1).text;
const current = async (c) => JSON.parse(say(await c.call('get_palette'))).current;

test('erase tool removes a path, a shape and a whole layer, and keeps the selected brush and color', async () => {
  const c = await connect();
  try {
    assert.ok((await c.rpc('tools/list', {})).result.tools.some((t) => t.name === 'erase'), 'erase is listed');
    await c.call('new_canvas', { width: 60, height: 60, subject: 'erase' });
    await c.call('select_brush', { brush: 'watercolor', size: 7 });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 60, height: 60 });
    await c.call('select_color', { color: '#ff0000' });
    const before = await current(c);

    const path = await c.call('erase', { points: [[5, 10], [55, 10]], size: 6 });
    assert.ok(!path.isError, say(path));
    assert.match(say(path), /Erased \d+ pixel/);
    assert.deepEqual(await c.pixel(30, 10), CLEAR, 'the path is erased');
    assert.notDeepEqual(await c.pixel(30, 20), CLEAR, 'next to the path stays painted');

    await c.call('erase', { shape: 'rectangle', x: 10, y: 30, width: 20, height: 20 });
    assert.deepEqual(await c.pixel(20, 40), CLEAR, 'inside the rectangle is erased');
    assert.notDeepEqual(await c.pixel(40, 40), CLEAR, 'outside the rectangle stays');
    await c.call('erase', { shape: 'ellipse', cx: 45, cy: 45, rx: 5, ry: 5 });
    assert.deepEqual(await c.pixel(45, 45), CLEAR, 'inside the ellipse is erased');
    await c.call('erase', { shape: 'polygon', polygon: [[40, 20], [55, 20], [47, 28]] });
    assert.deepEqual(await c.pixel(47, 22), CLEAR, 'inside the polygon is erased');

    const after = await current(c);
    assert.equal(after.brush, 'watercolor');
    assert.equal(after.size, 7);
    assert.deepEqual(after.color, before.color, 'color is unchanged');

    await c.call('undo');
    assert.notDeepEqual(await c.pixel(47, 22), CLEAR, 'undo brings the last erase back');

    await c.call('erase', { all: true });
    for (const [x, y] of [[0, 0], [30, 30], [59, 59]]) assert.deepEqual(await c.pixel(x, y), CLEAR, 'the whole layer is erased');
    assert.equal((await current(c)).brush, 'watercolor');
  } finally { c.close(); }
});

test('erase works on another layer without changing the active one, and says when nothing changed', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 30, height: 30, subject: 'layers' });
    await c.call('add_layer', { name: 'ink' });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 30, height: 30 });
    await c.call('add_layer', { name: 'top' });
    const miss = await c.call('erase', { points: [[15, 15]], size: 10 });
    assert.ok(!miss.isError);
    assert.match(say(miss), /Nothing changed on layer "top".*pass layer/s);
    const hit = await c.call('erase', { points: [[15, 15]], size: 10, layer: 'ink', eraser: 'pixel_eraser' });
    assert.match(say(hit), /on layer "ink" with pixel_eraser/);
    assert.deepEqual(await c.pixel(15, 15), CLEAR);
    assert.deepEqual(await c.pixel(2, 2), RED);
    const layers = (await current(c)).layers;
    assert.equal(layers.find((l) => l.active).name, 'top', 'active layer is unchanged');

    const soft = await c.call('erase', { points: [[3, 25]], eraser: 'soft_eraser', layer: 'ink' });
    assert.ok(!soft.isError, say(soft));
    const [, , , a] = await c.pixel(3, 25);
    assert.ok(a > 0 && a < 255, `soft eraser fades paint partly: alpha ${a}`);

    assert.ok((await c.call('erase', {})).isError, 'erase needs a path, shape or all');
    assert.ok((await c.call('erase', { all: true, eraser: 'pen' })).isError, 'only erasers erase');
  } finally { c.close(); }
});

test('with an eraser brush selected, draw_shape erases the shape', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 20, height: 20, subject: 'x' });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 20, height: 20 });
    await c.call('select_brush', { brush: 'eraser' });
    const r = await c.call('draw_shape', { shape: 'ellipse', cx: 10, cy: 10, rx: 4, ry: 4 });
    assert.match(say(r), /Erased ellipse/);
    assert.deepEqual(await c.pixel(10, 10), CLEAR);
    assert.deepEqual(await c.pixel(1, 1), RED);
  } finally { c.close(); }
});
