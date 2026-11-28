import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeGIF } from '../src/gif.js';
import { decodeGIF } from './gifdecode.js';
import { Canvas } from '../src/canvas.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('animated GIF round-trips frames, pixels, delays and loop', () => {
  const c = new Canvas(64, 48, 'white');
  const frames = [c.data.slice()];
  c.fillEllipse(20, 20, 10, 8, [220, 30, 30, 255], 1);
  frames.push(c.data.slice());
  frames.push(c.data.slice()); // unchanged: merged into the previous frame's delay
  c.fillPolygon([[40, 5], [60, 5], [60, 40], [40, 40]], [20, 60, 200, 255], 1);
  frames.push(c.data.slice());
  const gif = encodeGIF(64, 48, frames, { delay: [100, 100, 100, 1500] });
  const out = decodeGIF(gif);
  assert.equal(out.width, 64);
  assert.equal(out.height, 48);
  assert.equal(out.loop, 0);
  assert.equal(out.frames.length, 3);
  assert.deepEqual(out.frames.map((f) => f.delay), [100, 200, 1500]);
  const want = [frames[0], frames[1], frames[3]];
  out.frames.forEach((f, i) => {
    for (let p = 0; p < 64 * 48; p++) {
      for (let ch = 0; ch < 3; ch++) close(f.rgb[p * 3 + ch], want[i][p * 4 + ch], 12, `frame ${i} pixel ${p} ch ${ch}`);
    }
  });
});

test('transparent pixels composite over white and noisy images survive LZW table resets', () => {
  const w = 200, h = 150, rgba = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
  for (let p = 0; p < w * h; p++) rgba.set([rnd() & 0xe0, rnd() & 0xe0, rnd() & 0xc0, p < w ? 0 : 255], p * 4);
  const out = decodeGIF(encodeGIF(w, h, [new Uint8ClampedArray(w * h * 4), rgba]));
  assert.equal(out.frames.length, 2);
  assert.deepEqual([...out.frames[0].rgb.subarray(0, 3)], [255, 255, 255]);
  assert.deepEqual([...out.frames[1].rgb.subarray(0, 3)], [255, 255, 255]); // alpha 0 row stays white
  let off = 0;
  for (let p = w; p < w * h; p++) for (let ch = 0; ch < 3; ch++) off = Math.max(off, Math.abs(out.frames[1].rgb[p * 3 + ch] - rgba[p * 4 + ch]));
  assert.ok(off <= 40, `max channel error ${off}`);
});

test('lazy frame getters and a single 1x1 frame work', () => {
  const px = new Uint8ClampedArray([0, 0, 0, 255]);
  const out = decodeGIF(encodeGIF(1, 1, [() => px]));
  assert.equal(out.frames.length, 1);
  assert.deepEqual([...out.frames[0].rgb], [0, 0, 0]);
});
