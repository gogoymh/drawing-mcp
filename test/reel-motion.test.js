import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { decodeFrames } from './mp4.js';

const REEL = fileURLToPath(new URL('../examples/reel/reel.mp4', import.meta.url));
const w = 180, h = 320;
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]); return n / a.length; };

test('the reel moves on every frame and its last frame runs straight into the first', () => {
  const frames = decodeFrames(REEL, w, h);
  assert.equal(frames.length, 120);
  const steps = frames.slice(1).map((f, i) => diff(frames[i], f));
  const sorted = [...steps].sort((a, b) => a - b), median = sorted[sorted.length >> 1];
  const wrap = diff(frames[119], frames[0]);
  console.log(`frame-to-frame change: min ${sorted[0].toFixed(2)}, median ${median.toFixed(2)}, max ${sorted.at(-1).toFixed(2)}; last to first ${wrap.toFixed(2)}`);
  assert.ok(sorted[0] > 0.15, `every frame moves (smallest change ${sorted[0].toFixed(2)})`);
  assert.ok(sorted.at(-1) < median * 3, 'no jump cut inside the reel');
  assert.ok(wrap > 0.15 && wrap < median * 2, `the loop point looks like any other step (${wrap.toFixed(2)} vs median ${median.toFixed(2)})`);
  // Not a still with noise: a frame half a loop away differs much more than a neighbour.
  assert.ok(diff(frames[0], frames[60]) > median * 2, 'the picture really changes over the loop');
});
