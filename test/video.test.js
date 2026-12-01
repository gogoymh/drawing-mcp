import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { readMP4, decodeFrames } from './mp4.js';

const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r.content.findLast((i) => i.type === 'text').text; };
const near = (a, b, tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const COLORS = [[255, 0, 0], [0, 200, 0], [0, 0, 255], [255, 220, 0], [255, 0, 255], [0, 220, 255]];

/** 6 frames at 12 fps, each filled with its own color except a transparent strip at the bottom. */
async function sixFrames(c, width = 32, height = 48) {
  ok(await c.call('new_animation', { width, height, frames: 6, fps: 12 }));
  for (let f = 1; f <= 6; f++) {
    ok(await c.call('select_frame', { frame: f }));
    const col = `rgb(${COLORS[f - 1].join(',')})`;
    ok(await c.call('draw_gradient', { from: col, to: col, shape: 'rectangle', x: 0, y: 0, width, height: height - 16 }));
  }
}

test('save_video writes an H.264 MP4 at the animation fps, frames in order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-video-')), c = await connect();
  try {
    await sixFrames(c);
    const out = join(dir, 'sub', 'clip.mp4');
    assert.match(ok(await c.call('save_video', { path: out, background: 'black' })), /32x48 H\.264 MP4 with 6 frames at 12 fps \(0\.5 s/);
    const m = readMP4(readFileSync(out));
    assert.equal(m.codec, 'avc1');
    assert.deepEqual([m.width, m.height, m.samples, m.fps, m.seconds], [32, 48, 6, 12, 0.5]);
    assert.ok(m.order.indexOf('moov') < m.order.indexOf('mdat'), 'moov first: plays before it fully downloads');
    const frames = decodeFrames(out, 32, 48), px = (f, x, y) => [...frames[f].subarray((y * 32 + x) * 3, (y * 32 + x) * 3 + 3)];
    assert.equal(frames.length, 6);
    frames.forEach((_, i) => {
      assert.ok(near(px(i, 16, 12), COLORS[i], 24), `frame ${i + 1} color ${px(i, 16, 12)}`);
      assert.ok(near(px(i, 16, 44), [0, 0, 0], 24), 'transparent strip shows the background');
    });
    assert.deepEqual(readdirSync(join(dir, 'sub')), ['clip.mp4'], 'no temp file left');
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('save_video loops, scales, pads odd sides and explains a missing ffmpeg', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-video-')), c = await connect();
  try {
    await sixFrames(c, 15, 25);
    const out = join(dir, 'big.mp4');
    assert.match(ok(await c.call('save_video', { path: out, loops: 2, scale: 3 })), /46x76 H\.264 MP4 with 12 frames at 12 fps \(1 s/);
    const m = readMP4(readFileSync(out));
    assert.deepEqual([m.width, m.height, m.samples, m.seconds], [46, 76, 12, 1]);
    const frames = decodeFrames(out, 46, 76), px = (f, x, y) => [...frames[f].subarray((y * 46 + x) * 3, (y * 46 + x) * 3 + 3)];
    assert.ok(near(px(6, 20, 10), COLORS[0], 24), 'second loop starts again at frame 1');
    assert.ok(near(px(0, 20, 70), [255, 255, 255], 24), 'transparent canvas defaults to white');
    assert.equal((await c.call('save_video', { path: out, scale: 9 })).isError, true);
    ok(await c.call('new_canvas', { width: 8, height: 8 }));
    assert.match((await c.call('save_video', { path: join(dir, 'x.mp4') })).content[0].text, /new_animation/);
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
  const c2 = await connect({ env: { DRAWING_MCP_FFMPEG: '/nonexistent/ffmpeg' } });
  try {
    ok(await c2.call('new_animation', { width: 4, height: 4, frames: 2, fps: 24 }));
    const r = await c2.call('save_video', { path: join(dir, 'y.mp4') });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /needs ffmpeg.*brew install ffmpeg/);
    assert.equal(existsSync(join(dir, 'y.mp4')), false);
  } finally { c2.close(); rmSync(dir, { recursive: true, force: true }); }
});
