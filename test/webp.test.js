import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodeWebPFrame, readAPNG, readWebP } from './webp.js';

const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r.content.findLast((i) => i.type === 'text').text; };
const at = (data, w, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test('save_animation writes a transparent animated WebP with configurable loops and no leftover temp files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-webp-')), c = await connect();
  try {
    ok(await c.call('new_animation', { width: 64, height: 64, frames: 6, fps: 12 }));
    for (let f = 1; f <= 6; f++) {
      ok(await c.call('select_frame', { frame: f }));
      await c.call('select_color', { color: `rgba(255, ${30 * f}, 80, 1)` });
      ok(await c.call('stroke', { points: [[20 + f * 4, 32]], brush: 'pen', size: 24 }));
    }
    const out = join(dir, 'sticker', 'sample.webp');
    const msg = ok(await c.call('save_animation', { path: out, loops: 4, quality: 100 }));
    assert.match(msg, /64x64 animated WebP with 6 frames at 12 fps \(0\.5 s, .* KB, loops=4\)/);

    const meta = readWebP(readFileSync(out));
    assert.equal(meta.animated, true);
    assert.equal(meta.alpha, true);
    assert.deepEqual([meta.width, meta.height, meta.loops, meta.frames.length, meta.totalMs], [64, 64, 4, 6, 500]);

    const first = decodeWebPFrame(out, 1);
    assert.deepEqual([first.width, first.height], [64, 64]);
    assert.equal(at(first.data, 64, 2, 2)[3], 0, 'outer corner stays transparent');
    assert.equal(at(first.data, 64, 24, 32)[3], 255, 'painted circle stays opaque');
    assert.deepEqual(readdirSync(join(dir, 'sticker')), ['sample.webp'], 'no temp file left behind');

    // APNG also respects loops when passed.
    const apngOut = join(dir, 'sample.png');
    ok(await c.call('save_animation', { path: apngOut, loops: 4 }));
    assert.equal(readAPNG(readFileSync(apngOut)).actl.plays, 4);
  } finally {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('save_animation (.webp) explains how to install img2webp when the binary is missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-webp-missing-'));
  const c = await connect({ env: { DRAWING_MCP_IMG2WEBP: '/nonexistent/img2webp' } });
  try {
    ok(await c.call('new_animation', { width: 16, height: 16, frames: 2, fps: 12 }));
    await c.call('select_color', { color: 'red' });
    ok(await c.call('stroke', { points: [[6, 6]], brush: 'pixel', size: 8 }));
    const out = join(dir, 'fail.webp');
    const r = await c.call('save_animation', { path: out });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /needs img2webp.*brew install webp/);
    assert.equal(existsSync(out), false);
  } finally {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
