import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMP4 } from './mp4.js';

const REEL = fileURLToPath(new URL('../examples/reel/reel.mp4', import.meta.url));

test('examples/reel/reel.mp4 is a vertical 1440x2560 H.264 video: 24 fps, 120 frames, 5 seconds', () => {
  const m = readMP4(readFileSync(REEL));
  assert.equal(m.codec, 'avc1');
  assert.deepEqual([m.width, m.height], [1440, 2560]);
  assert.equal(m.fps, 24);
  assert.equal(m.samples, 120);
  assert.ok(m.deltas.every((d) => d === m.deltas[0]), 'constant frame rate');
  assert.equal(m.seconds, 5);
  assert.ok(m.order.indexOf('moov') < m.order.indexOf('mdat'), 'moov first, so it starts playing at once');
  const mb = statSync(REEL).size / 1048576;
  assert.ok(mb > 0.5 && mb < 40, `${mb.toFixed(1)} MB: real 2K footage, small enough for the repo and an upload`);
});
