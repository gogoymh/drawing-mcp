// Cutting a part out of a picture (selection + erase) and animating it, the way a character head is cut out and tilted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

const RED = [255, 0, 0, 255], CLEAR = [0, 0, 0, 0];
const say = (r) => r.content.at(-1).text;

test('erase all=true clears only the active selection', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'cutout' });
    await c.call('add_layer', { name: 'part' });
    await c.call('fill', { x: 0, y: 0, color: 'red' });
    await c.call('set_selection', { shape: 'rectangle', x: 10, y: 10, width: 20, height: 20, invert: true });
    const r = await c.call('erase', { all: true });
    assert.ok(!r.isError, say(r));
    assert.match(say(r), /selected area/);
    assert.deepEqual(await c.pixel(2, 2, 'part'), CLEAR, 'outside the kept rectangle is erased');
    assert.deepEqual(await c.pixel(20, 20, 'part'), RED, 'the kept rectangle stays');
    await c.call('set_selection', { clear: true });
    await c.call('erase', { all: true });
    assert.deepEqual(await c.pixel(20, 20, 'part'), CLEAR, 'without a selection the whole layer clears');
  } finally { c.close(); }
});

test('a raster layer trimmed with erase keeps its paint when tweened or transformed', async () => {
  const c = await connect();
  try {
    await c.call('new_animation', { width: 40, height: 40, frames: 3 });
    await c.call('add_layer', { name: 'part' });
    await c.call('fill', { x: 0, y: 0, color: 'red' });
    await c.call('adjust_layer', { layer: 'part', hue: 0, brightness: 1 }); // pixels only, like a loaded image
    await c.call('duplicate_layer', { layer: 'part', name: 'copy' });
    await c.call('erase', { layer: 'copy', shape: 'rectangle', x: 0, y: 0, width: 20, height: 40 });
    assert.equal((await c.pixel(30, 20, 'copy'))[3], 255, 'right half kept before the tween');

    const r = await c.call('tween_frames', { layer: 'copy', startFrame: 1, endFrame: 3, from: { dx: 0 }, to: { dx: -4 } });
    assert.ok(!r.isError, say(r));
    await c.call('select_frame', { frame: 3 });
    assert.equal((await c.pixel(30, 20, 'copy'))[3], 255, 'the trimmed paint survives the tween');
    assert.equal((await c.pixel(17, 20, 'copy'))[3], 255, 'and moved 4px left');
    assert.equal((await c.pixel(14, 20, 'copy'))[3], 0, 'the erased half stays erased');

    await c.call('transform_layer', { layer: 'copy', rotate: 10, anchor: [30, 20] });
    assert.equal((await c.pixel(30, 20, 'copy'))[3], 255, 'transform_layer keeps it too');
  } finally { c.close(); }
});

test('paint confined by a selection survives transform_layer', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'clip' });
    await c.call('add_layer', { name: 'part' });
    await c.call('set_selection', { shape: 'rectangle', x: 0, y: 0, width: 20, height: 40 });
    await c.call('stroke', { points: [[2, 20], [38, 20]], size: 8, color: 'red', brush: 'pen' });
    await c.call('set_selection', { clear: true });
    assert.equal((await c.pixel(30, 20, 'part'))[3], 0, 'the selection kept paint off the right half');
    await c.call('transform_layer', { layer: 'part', dx: 2 });
    assert.equal((await c.pixel(31, 20, 'part'))[3], 0, 'shifting does not bring back paint the selection blocked');
    assert.equal((await c.pixel(12, 20, 'part'))[3], 255, 'the painted half moved with the layer');
  } finally { c.close(); }
});

test('a pure brush layer is still re-stroked crisply', async () => {
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 40, height: 40, subject: 'vector' });
    await c.call('add_layer', { name: 'line' });
    await c.call('stroke', { points: [[5, 20], [35, 20]], size: 4, color: 'red', brush: 'pen' });
    await c.call('transform_layer', { layer: 'line', rotate: 90, anchor: [20, 20] });
    assert.deepEqual(await c.pixel(20, 8, 'line'), RED, 'rotated stroke is fully opaque (re-stroked, not resampled)');
    assert.equal((await c.pixel(8, 20, 'line'))[3], 0);
  } finally { c.close(); }
});
