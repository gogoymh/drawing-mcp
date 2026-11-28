import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';
import { decodeGIF } from './gifdecode.js';

const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r.content[0].text; };
const tmp = () => mkdtempSync(join(tmpdir(), 'dm-anim-'));

/** Decode an APNG written by encodeAPNG (full frames, filter none) into its control data and RGBA frames. */
function decodeAPNG(buf) {
  let off = 8, width, height, actl;
  const frames = [], seqs = [];
  let cur = null;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8), d = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); }
    else if (type === 'acTL') actl = { frames: d.readUInt32BE(0), plays: d.readUInt32BE(4) };
    else if (type === 'fcTL') {
      seqs.push(d.readUInt32BE(0));
      cur = { width: d.readUInt32BE(4), height: d.readUInt32BE(8), x: d.readUInt32BE(12), y: d.readUInt32BE(16),
        delay: d.readUInt16BE(20) / d.readUInt16BE(22), dispose: d[24], blend: d[25], parts: [] };
      frames.push(cur);
    } else if (type === 'IDAT') { assert.ok(cur, 'first frame has fcTL before IDAT'); cur.parts.push(d); }
    else if (type === 'fdAT') { seqs.push(d.readUInt32BE(0)); cur.parts.push(d.subarray(4)); }
  }
  for (const f of frames) {
    const raw = inflateSync(Buffer.concat(f.parts)), stride = f.width * 4;
    f.data = new Uint8Array(f.width * f.height * 4);
    for (let y = 0; y < f.height; y++) {
      assert.equal(raw[y * (stride + 1)], 0);
      f.data.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
    }
  }
  return { width, height, actl, frames, seqs };
}
const at = (data, w, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test('draw and edit animation frames through MCP', async () => {
  const c = await connect();
  try {
    for (const frames of [24, 30]) {
      const text = ok(await c.call('new_animation', { width: 16, height: 16, frames, fps: frames }));
      assert.match(text, new RegExp(`${frames} frames at ${frames} fps`));
      const info = JSON.parse(ok(await c.call('get_palette'))).current.animation;
      assert.deepEqual(info, { frame: 1, frameCount: frames, fps: frames });
    }
    // Frame 1: red dot on the background layer.
    await c.call('select_color', { color: '#ff0000' });
    ok(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 4, height: 4 }));
    // Frame 2 starts as a copy of frame 1, then gets its own layer and pixels.
    assert.match(ok(await c.call('select_frame', { frame: 2, copyFrom: 1 })), /frame 2\/30/);
    assert.deepEqual(await c.pixel(1, 1), [255, 0, 0, 255], 'copied pixels');
    ok(await c.call('add_layer', { name: 'ball' }));
    await c.call('select_color', { color: '#0000ff' });
    ok(await c.call('draw_shape', { shape: 'rectangle', x: 8, y: 8, width: 4, height: 4 }));
    ok(await c.call('erase', { shape: 'rectangle', x: 0, y: 0, width: 4, height: 4, layer: 'Background' }));
    assert.deepEqual(await c.pixel(1, 1), [0, 0, 0, 0]);
    assert.deepEqual(await c.pixel(9, 9, 'ball'), [0, 0, 255, 255]);
    // Frame 1 keeps its single layer and red pixels.
    ok(await c.call('select_frame', { frame: 1 }));
    assert.deepEqual(await c.pixel(1, 1), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(9, 9), [0, 0, 0, 0]);
    assert.doesNotMatch(ok(await c.call('list_layers')), /ball/);
    // Undo on frame 1 does not reach frame 2.
    ok(await c.call('undo'));
    assert.deepEqual(await c.pixel(1, 1), [0, 0, 0, 0]);
    ok(await c.call('select_frame', { frame: 2 }));
    assert.match(ok(await c.call('list_layers')), /ball/);
    assert.deepEqual(await c.pixel(9, 9), [0, 0, 255, 255]);
    // An untouched frame is blank.
    ok(await c.call('select_frame', { frame: 30 }));
    assert.deepEqual(await c.pixel(9, 9), [0, 0, 0, 0]);
    assert.equal((await c.call('select_frame', { frame: 31 })).isError, true);
    assert.equal((await c.call('select_frame', { frame: 3, copyFrom: 3 })).isError, true);
  } finally { c.close(); }
});

test('export numbered RGBA PNG frames', async () => {
  const dir = tmp(), c = await connect();
  try {
    ok(await c.call('new_animation', { width: 8, height: 6, frames: 24, fps: 24 }));
    for (let f = 1; f <= 24; f++) {
      ok(await c.call('select_frame', { frame: f }));
      await c.call('select_color', { color: `rgba(${f * 10}, 0, 0, 0.5)` });
      ok(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 1, height: 1 }));
    }
    const out = join(dir, 'frames');
    assert.match(ok(await c.call('save_frames', { directory: out })), /Saved 24 numbered PNGs/);
    const files = readdirSync(out).sort();
    assert.deepEqual(files, Array.from({ length: 24 }, (_, i) => `frame-${String(i + 1).padStart(4, '0')}.png`));
    files.forEach((name, i) => {
      const png = decodePNG(readFileSync(join(out, name)));
      assert.equal(png.width, 8); assert.equal(png.height, 6);
      const [r, g, b, a] = at(png.data, 8, 0, 0);
      assert.equal(r, (i + 1) * 10, `frame ${i + 1} order`);
      assert.equal(g + b, 0);
      assert.ok(a > 100 && a < 160, `frame ${i + 1} keeps alpha ${a}`);
      assert.deepEqual(at(png.data, 8, 5, 5), [0, 0, 0, 0], 'transparent background');
    });
    assert.equal((await c.call('save_frames', { directory: out })).isError, true, 'refuses a non-empty directory');
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('export looping APNG at 24 and 30 fps', async () => {
  const dir = tmp(), c = await connect();
  try {
    for (const fps of [24, 30]) {
      ok(await c.call('new_animation', { width: 10, height: 4, frames: fps, fps }));
      for (let f = 1; f <= fps; f++) {
        ok(await c.call('select_frame', { frame: f }));
        await c.call('select_color', { color: `rgba(0, ${f * 8}, 0, 0.5)` });
        ok(await c.call('draw_shape', { shape: 'rectangle', x: f % 10, y: 0, width: 1, height: 1 }));
      }
      const out = join(dir, `a${fps}.png`);
      assert.match(ok(await c.call('save_animation', { path: out })), new RegExp(`${fps} frames at ${fps} fps`));
      const a = decodeAPNG(readFileSync(out));
      assert.deepEqual(a.actl, { frames: fps, plays: 0 }, 'loops forever');
      assert.equal(a.frames.length, fps);
      assert.deepEqual(a.seqs, Array.from({ length: fps * 2 - 1 }, (_, i) => i), 'sequence numbers in order');
      a.frames.forEach((f, i) => {
        assert.equal(f.delay, 1 / fps);
        assert.deepEqual([f.width, f.height, f.x, f.y, f.dispose, f.blend], [10, 4, 0, 0, 0, 0]);
        const n = i + 1, [r, g, b, al] = at(f.data, 10, n % 10, 0);
        assert.deepEqual([r, g, b], [0, n * 8, 0], `frame ${n} in order`);
        assert.ok(al > 100 && al < 160, 'semi-transparent');
        assert.deepEqual(at(f.data, 10, (n + 5) % 10, 2), [0, 0, 0, 0], 'transparent elsewhere');
      });
      // The default image is the first frame, so viewers without APNG still show a picture.
      assert.deepEqual(at(decodePNG(readFileSync(out)).data, 10, 1, 0).slice(0, 3), [0, 8, 0]);
    }
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('preview the selected frame and play the animation', async () => {
  const c = await connect();
  try {
    const r = ok(await c.call('new_animation', { width: 12, height: 12, frames: 24, fps: 24 }));
    const url = r.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    assert.ok(url, r);
    const html = await (await fetch(url)).text();
    assert.match(html, /id="play"/);
    assert.match(html, /animation\.png/);
    await c.call('select_color', { color: '#ff0000' });
    ok(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 12, height: 12 }));
    ok(await c.call('select_frame', { frame: 5 }));
    await c.call('select_color', { color: '#00ff00' });
    ok(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 12, height: 12 }));
    const s = await (await fetch(url + 'state')).json();
    assert.deepEqual(s.animation, { frame: 5, frameCount: 24, fps: 24 });
    const shown = decodePNG(Buffer.from(await (await fetch(url + 'canvas.png')).arrayBuffer()));
    assert.deepEqual(at(shown.data, 12, 6, 6), [0, 255, 0, 255], 'preview shows frame 5');
    const res = await fetch(url + 'animation.png');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    const a = decodeAPNG(Buffer.from(await res.arrayBuffer()));
    assert.equal(a.frames.length, 24);
    assert.equal(a.frames[0].delay, 1 / 24);
    assert.deepEqual(at(a.frames[0].data, 12, 6, 6), [255, 0, 0, 255]);
    assert.deepEqual(at(a.frames[4].data, 12, 6, 6), [0, 255, 0, 255]);
    assert.deepEqual(at(a.frames[1].data, 12, 6, 6), [0, 0, 0, 0]);
    // Comments belong to the frame they were left on.
    const post = (body) => fetch(url + 'feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ x: 1, y: 1, comment: 'darker', frame: 5 })).status, 201);
    assert.equal((await post({ x: 1, y: 1, comment: 'stale', frame: 2 })).status, 400);
    ok(await c.call('select_frame', { frame: 1 }));
    assert.equal((await (await fetch(url + 'feedback')).json()).feedback.length, 0);
    ok(await c.call('select_frame', { frame: 5 }));
    assert.deepEqual((await (await fetch(url + 'feedback')).json()).feedback.map((f) => f.comment), ['darker']);
  } finally { c.close(); }
});

test('return to a single canvas with PNG and timelapse', async () => {
  const dir = tmp(), c = await connect();
  try {
    const r = ok(await c.call('new_animation', { width: 8, height: 8, frames: 30, fps: 30 }));
    const url = r.match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    ok(await c.call('select_frame', { frame: 3 }));
    ok(await c.call('new_canvas', { width: 16, height: 16, background: 'white' }));
    assert.equal(JSON.parse(ok(await c.call('get_palette'))).current.animation, undefined);
    assert.equal((await c.call('select_frame', { frame: 2 })).isError, true);
    assert.equal((await c.call('save_animation', { path: join(dir, 'x.png') })).isError, true);
    const s = await (await fetch(url + 'state')).json();
    assert.equal(s.animation, undefined);
    assert.equal((await fetch(url + 'animation.png')).status, 404);
    await c.call('select_color', { color: '#0000ff' });
    ok(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 8, height: 16 }));
    ok(await c.call('save_canvas', { path: join(dir, 'pic.png') }));
    const png = decodePNG(readFileSync(join(dir, 'pic.png')));
    assert.equal(png.width, 16);
    assert.deepEqual(at(png.data, 16, 2, 2), [0, 0, 255, 255]);
    assert.deepEqual(at(png.data, 16, 12, 2), [255, 255, 255, 255]);
    assert.match(ok(await c.call('save_timelapse', { path: join(dir, 'tl.gif'), duration: 1 })), /2-step timelapse GIF/);
    const gif = decodeGIF(readFileSync(join(dir, 'tl.gif')));
    assert.equal(gif.frames.length, 2, 'the timelapse starts at the new canvas');
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});
