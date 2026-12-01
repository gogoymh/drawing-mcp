import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DrawingBoard } from '../src/tools.js';

const board = async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 120, height: 80, background: '#ffffff' });
  return b;
};
const px = (b, x, y, layer) => {
  const data = layer == null ? b.canvas.composite() : b.canvas.layers[b.canvas.layerIndex(layer)].data;
  return Array.from(data.slice((y * 120 + x) * 4, (y * 120 + x) * 4 + 4));
};

test('stroke outline inks the edge of a filled stroke in the same call', async () => {
  const b = await board();
  const r = await b.call('stroke', { brush: 'pen', size: 20, color: '#ff0000', outline: '#000000', outlineWidth: 3, points: [[20, 40], [100, 40]] });
  assert.match(r.content[0].text, /3px outline/);
  assert.deepEqual(px(b, 60, 40).slice(0, 3), [255, 0, 0], 'fill stays inside');
  const edge = px(b, 60, 40 - 11);
  assert.ok(edge[0] < 60 && edge[1] < 60, `edge ${edge} is inked`);
  assert.deepEqual(px(b, 60, 40 - 16).slice(0, 3), [255, 255, 255], 'nothing beyond the outline');
});

test('layer_effect except leaves the outline out where another layer covers it', async () => {
  const b = await board();
  await b.call('add_layer', { name: 'line' });
  await b.call('add_layer', { name: 'hair' });
  await b.call('draw_gradient', { shape: 'rectangle', x: 30, y: 20, width: 40, height: 40, from: '#333333', to: '#333333' });
  await b.call('add_layer', { name: 'bangs' });
  await b.call('draw_gradient', { shape: 'rectangle', x: 60, y: 10, width: 40, height: 20, from: '#555555', to: '#555555' });
  await b.call('layer_effect', { layer: 'hair', targetLayer: 'line', color: '#000000', size: 3, except: ['bangs'] });
  assert.ok(px(b, 28, 40, 'line')[3] > 200, 'outline where hair meets the background');
  assert.equal(px(b, 72, 25, 'line')[3], 0, 'no outline under the bangs');
});

test('batch lists every step, not only the last twelve', async () => {
  const b = await board();
  const r = await b.call('batch', { steps: Array.from({ length: 20 }, (_, i) => ({ tool: 'pick_color', x: i, y: 0, select: false })) });
  assert.match(r.content.at(-1).text, /\[1\] pick_color/);
  assert.match(r.content.at(-1).text, /\[20\] pick_color/);
});
