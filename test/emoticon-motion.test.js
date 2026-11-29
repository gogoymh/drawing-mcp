import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readAPNG } from './webp.js';

const DIR = fileURLToPath(new URL('../examples/emoticon/', import.meta.url));
const IDS = ['01-cheer', '02-heart', '03-sleepy'];

function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

for (const id of IDS) {
  test(`examples/emoticon/${id} moves on every frame, loops seamlessly, and separates transparent background from sticker character`, () => {
    const { width, height, frames } = readAPNG(readFileSync(`${DIR}${id}.png`));
    assert.deepEqual([width, height, frames.length], [360, 360, 24]);

    const steps = frames.slice(1).map((f, i) => meanDiff(frames[i].data, f.data));
    const sorted = [...steps].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    const wrap = meanDiff(frames[23].data, frames[0].data);

    assert.ok(sorted[0] > 0.08, `${id}: every frame moves (min diff ${sorted[0].toFixed(3)})`);
    assert.ok(sorted.at(-1) < median * 3.5, `${id}: no sudden jump cut (${sorted.at(-1).toFixed(3)} vs median ${median.toFixed(3)})`);
    assert.ok(wrap > 0.08 && wrap < median * 2.5, `${id}: frame 24 loops cleanly into frame 1 (${wrap.toFixed(3)} vs median ${median.toFixed(3)})`);

    const span = Math.max(...frames.slice(1).map((f) => meanDiff(frames[0].data, f.data)));
    assert.ok(span > median * 2, `${id}: clear motion across the loop (${span.toFixed(3)} vs median ${median.toFixed(3)})`);

    // Check transparency around margins, opaque character region, and white KakaoTalk sticker border.
    const totalPx = width * height;
    for (let fi = 0; fi < frames.length; fi++) {
      const d = frames[fi].data;
      let transparent = 0, opaque = 0, whiteBorder = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const o = (y * width + x) * 4, a = d[o + 3];
          if (x < 4 || x >= width - 4 || y < 4 || y >= height - 4) {
            assert.equal(a, 0, `${id} frame ${fi + 1} outer margin (${x},${y}) stays transparent without clipping`);
          }
          if (a === 0) transparent++;
          else if (a >= 240) {
            opaque++;
            if (d[o] >= 250 && d[o + 1] >= 250 && d[o + 2] >= 250) whiteBorder++;
          }
        }
      }
      assert.ok(transparent > totalPx * 0.25, `${id} frame ${fi + 1} keeps >25% transparent background`);
      assert.ok(opaque > totalPx * 0.18, `${id} frame ${fi + 1} has substantial character coverage`);
      assert.ok(whiteBorder > totalPx * 0.02, `${id} frame ${fi + 1} includes white sticker border for dark/light chats`);
    }
  });
}
