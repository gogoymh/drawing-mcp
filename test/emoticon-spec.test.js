import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeWebPFrame, readAPNG, readWebP } from './webp.js';

const DIR = fileURLToPath(new URL('../examples/emoticon/', import.meta.url));
const IDS = ['01-cheer', '02-heart', '03-sleepy'];
const MAX_WEBP_BYTES = 650 * 1024; // KakaoTalk Emoticon Studio per-file WebP limit

const alphaAt = (data, w, x, y) => data[(y * w + x) * 4 + 3];

for (const id of IDS) {
  test(`examples/emoticon/${id} meets KakaoTalk animated emoticon specs (360x360, transparent RGBA, 24f @ 12fps, <= 650 KB)`, () => {
    const webpFile = `${DIR}${id}.webp`;
    const apngFile = `${DIR}${id}.png`;

    const bytes = statSync(webpFile).size;
    assert.ok(bytes > 4096 && bytes <= MAX_WEBP_BYTES, `${id}.webp size ${(bytes / 1024).toFixed(1)} KB must be <= 650 KB`);

    const w = readWebP(readFileSync(webpFile));
    assert.equal(w.animated, true, `${id}.webp is animated`);
    assert.equal(w.alpha, true, `${id}.webp carries alpha channel`);
    assert.deepEqual([w.width, w.height], [360, 360]);
    assert.equal(w.frames.length, 24, '24 frames (<= 24 KakaoTalk Studio recommendation)');
    assert.equal(w.totalMs, 2000, '24 frames at 12 fps = 2000 ms');

    const wFrame1 = decodeWebPFrame(webpFile, 1);
    for (const [x, y] of [[4, 4], [355, 4], [4, 355], [355, 355]]) {
      assert.equal(alphaAt(wFrame1.data, 360, x, y), 0, `${id}.webp corner (${x},${y}) stays transparent`);
    }
    assert.equal(alphaAt(wFrame1.data, 360, 180, 210), 255, `${id}.webp center character is opaque`);

    const a = readAPNG(readFileSync(apngFile));
    assert.deepEqual([a.width, a.height], [360, 360]);
    assert.equal(a.actl?.frames, 24);
    assert.equal(a.frames.length, 24);
    assert.ok(a.frames.every((f) => Math.round(f.fps) === 12), 'all APNG frames play at 12 fps');
    for (const [x, y] of [[4, 4], [355, 4], [4, 355], [355, 355]]) {
      assert.equal(alphaAt(a.frames[0].data, 360, x, y), 0, `${id}.png corner (${x},${y}) stays transparent`);
    }
  });
}
