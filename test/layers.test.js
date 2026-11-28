import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

const RED = [255, 0, 0, 255], BLUE = [0, 80, 255, 255], WHITE = [255, 255, 255, 255];

test('layers: add, select, hide and merge', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'layers', background: 'white' });
    await c.call('select_color', { color: 'red' });
    const added = await c.call('add_layer', { name: 'details' });
    assert.ok(!added.isError, added.content[0].text);
    assert.match(added.content[0].text, /▶ 1: details/);
    await c.call('draw_shape', { shape: 'rectangle', x: 10, y: 10, width: 10, height: 10 });
    assert.deepEqual(await c.pixel(15, 15), RED, 'composite shows the upper layer');
    assert.deepEqual(await c.pixel(15, 15, 'Background'), WHITE, 'painting went to the active layer only');

    await c.call('set_layer', { layer: 'details', visible: false });
    assert.deepEqual(await c.pixel(15, 15), WHITE, 'hidden layer disappears from the picture');
    assert.ok((await c.call('merge_layers', { layer: 'details' })).isError, 'a hidden layer cannot be merged');
    await c.call('set_layer', { layer: 'details', visible: true });

    await c.call('select_layer', { layer: 0 });
    await c.call('select_color', { color: 'blue' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 40, height: 5 });
    assert.deepEqual(await c.pixel(15, 2), BLUE);
    assert.deepEqual(await c.pixel(15, 2, 'details'), [0, 0, 0, 0]);

    await c.call('select_layer', { layer: 'details' });
    await c.call('add_layer', { name: 'glaze', opacity: 0.5 }); // goes above the active layer
    await c.call('select_color', { color: 'black' });
    await c.call('draw_shape', { shape: 'rectangle', x: 30, y: 30, width: 10, height: 10 });
    assert.deepEqual(await c.pixel(35, 35), [128, 128, 128, 255], 'layer opacity blends 50% black over white');

    const merged = await c.call('merge_layers', { layer: 'details' });
    assert.ok(!merged.isError, merged.content[0].text);
    const list = (await c.call('list_layers')).content[0].text;
    assert.doesNotMatch(list, /details/);
    assert.match(list, /0: Background/);
    assert.deepEqual(await c.pixel(15, 15, 'Background'), RED, 'merged pixels now live on the lower layer');

    await c.call('merge_layers', { all: true });
    const pal = JSON.parse((await c.call('get_palette')).content[0].text);
    assert.equal(pal.current.layers.length, 1);
    assert.deepEqual(await c.pixel(35, 35, 0), [128, 128, 128, 255]);
    assert.deepEqual(await c.pixel(15, 2), BLUE);
  } finally { c.close(); }
});

test('mistakes on a detail layer are fixed without touching the background', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 30, height: 30, subject: 'fix', background: 'white' });
    await c.call('add_layer', { name: 'ink' });
    await c.call('select_color', { color: 'red' });
    await c.call('select_brush', { brush: 'pen', size: 6 });
    // More than 10 strokes: the old single canvas could not undo this far.
    for (let i = 0; i < 12; i++) await c.call('stroke', { points: [[2 + i * 2, 15], [3 + i * 2, 15]] });
    await c.call('select_brush', { brush: 'eraser', size: 40 });
    await c.call('stroke', { points: [[15, 15]] });
    assert.deepEqual(await c.pixel(10, 15), WHITE, 'erasing the ink layer reveals the untouched background');
    assert.deepEqual(await c.pixel(10, 15, 'Background'), WHITE);

    await c.call('undo');
    assert.deepEqual(await c.pixel(10, 15), RED, 'undo brings the ink back');
    await c.call('delete_layer', { layer: 'ink' });
    assert.deepEqual(await c.pixel(10, 15), WHITE, 'deleting the layer removes every stroke at once');
    await c.call('undo');
    assert.deepEqual(await c.pixel(10, 15), RED, 'undo restores a deleted layer');
  } finally { c.close(); }
});

test('undo reverts layer structure changes', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 10, height: 10, subject: 'undo' });
    await c.call('add_layer', { name: 'a' });
    await c.call('select_color', { color: 'red' });
    await c.call('fill', { x: 0, y: 0 });
    await c.call('merge_layers');
    assert.deepEqual(await c.pixel(5, 5, 0), RED);
    await c.call('undo');
    const pal = JSON.parse((await c.call('get_palette')).content[0].text);
    assert.deepEqual(pal.current.layers.map((l) => l.name), ['Background', 'a']);
    assert.deepEqual(await c.pixel(5, 5, 0), [0, 0, 0, 0]);
    await c.call('undo'); await c.call('undo');
    assert.equal(JSON.parse((await c.call('get_palette')).content[0].text).current.layers.length, 1);
  } finally { c.close(); }
});
