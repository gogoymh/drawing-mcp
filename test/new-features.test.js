import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';
import { decodeGIF } from './gifdecode.js';

const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const txt = (r) => ok(r).content.at(-1).text;
const tmp = () => mkdtempSync(join(tmpdir(), 'dm-feat-'));

/** Build a tiny valid 44-byte-header mono 16-bit PCM WAV buffer (for testing save_video audio muxing). */
function makeSineWav(seconds = 0.6, sampleRate = 16000, freq = 440) {
  const samples = Math.floor(seconds * sampleRate);
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 12000);
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return buf;
}

/** Build a tiny valid 8-bit RGB (colorType=2) PNG buffer to verify non-RGBA PNG loading. */
function makeRGBPng(w, h, [r, g, b]) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crcTab = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTab[n] = c >>> 0; }
  const crc = (b0) => { let c = 0xffffffff; for (const x of b0) c = crcTab[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4); l.writeUInt32BE(d.length);
    const body = Buffer.concat([Buffer.from(t, 'ascii'), d]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
    return Buffer.concat([l, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const stride = w * 3, raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (stride + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('inline style overrides and batch tool execute without leaking selected state', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 64, height: 64, subject: 'inline-and-batch', background: 'white' }));
    txt(await c.call('select_brush', { brush: 'pencil', size: 1 }));
    txt(await c.call('select_color', { color: 'black' }));
    txt(await c.call('add_layer', { name: 'fg' }));

    // Paint directly onto Background with inline color & brush while active layer stays 'fg' and color stays 'black'.
    txt(await c.call('draw_shape', {
      shape: 'rectangle', x: 0, y: 0, width: 32, height: 32,
      color: '#ff0000', layer: 'Background',
    }));
    assert.deepEqual(await c.pixel(10, 10, 'Background'), [255, 0, 0, 255]);
    assert.deepEqual(await c.pixel(10, 10, 'fg'), [0, 0, 0, 0]);

    const pal = JSON.parse(txt(await c.call('get_palette'))).current;
    assert.equal(pal.brush, 'pencil');
    assert.deepEqual(pal.color, [0, 0, 0, 255]);
    assert.equal(pal.layers.find((l) => l.active).name, 'fg');

    // Run a multi-step batch including an inline stroke, layer creation, and view_canvas at the end.
    const res = ok(await c.call('batch', {
      steps: [
        { tool: 'stroke', points: [[40, 40], [55, 40]], brush: 'pen', size: 6, color: '#00aa00', layer: 'fg' },
        { tool: 'fill', x: 50, y: 10, color: '#0000ff', layer: 'Background' },
        { tool: 'view_canvas', scale: 1 },
      ],
    }));
    assert.equal(res.content[0].type, 'image');
    assert.match(res.content[1].text, /Completed 3 batch step/);
    assert.deepEqual(await c.pixel(48, 40, 'fg'), [0, 170, 0, 255]);
    assert.deepEqual(await c.pixel(50, 10, 'Background'), [0, 0, 255, 255]);

    // Batch stops cleanly on the first failing step.
    const bad = await c.call('batch', {
      steps: [
        { tool: 'add_layer', name: 'extra' },
        { tool: 'select_layer', layer: 'does-not-exist' },
        { tool: 'add_layer', name: 'never-reached' },
      ],
    });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /Batch stopped at step 2\/3/);
    assert.doesNotMatch(txt(await c.call('list_layers')), /never-reached/);
  } finally { c.close(); }
});

test('gradients, alphaLock, clipToBelow and blendModes composite accurately', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 80, height: 80, subject: 'shading' }));
    // Linear gradient sky on Background.
    txt(await c.call('draw_gradient', {
      type: 'linear', x0: 0, y0: 0, x1: 0, y1: 79,
      stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }],
    }));
    const topPx = await c.pixel(40, 0), botPx = await c.pixel(40, 79), midPx = await c.pixel(40, 40);
    assert.ok(topPx[0] < 10 && botPx[0] > 245 && midPx[0] > 110 && midPx[0] < 150);

    // Base circle on 'ball' with alphaLock shading: paint must not leak outside the circle.
    txt(await c.call('add_layer', { name: 'ball' }));
    txt(await c.call('draw_shape', { shape: 'ellipse', cx: 40, cy: 40, rx: 20, ry: 20, color: '#ff8080' }));
    txt(await c.call('set_layer', { layer: 'ball', alphaLock: true }));
    txt(await c.call('draw_gradient', { type: 'radial', cx: 34, cy: 34, r: 24, from: '#ffffff', to: '#800000', layer: 'ball' }));
    assert.deepEqual(await c.pixel(5, 5, 'ball'), [0, 0, 0, 0], 'alphaLock prevents gradient bleed outside ball');
    assert.equal((await c.pixel(40, 40, 'ball'))[3], 255, 'inside ball remains opaque');

    // Clipped multiply shadow layer above 'ball'.
    txt(await c.call('add_layer', { name: 'shadow', blendMode: 'multiply', clipToBelow: true }));
    const beforeOut = await c.pixel(5, 5);
    const beforeIn = await c.pixel(45, 45);
    txt(await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 80, height: 80, color: 'rgb(128, 128, 128)' }));
    const afterOut = await c.pixel(5, 5);
    const afterIn = await c.pixel(45, 45);
    assert.deepEqual(afterOut, beforeOut, 'clipToBelow hides shadow outside ball');
    assert.ok(afterIn[0] < beforeIn[0] * 0.65, `multiply darkened inside ball: ${beforeIn[0]} -> ${afterIn[0]}`);
  } finally { c.close(); }
});

test('smooth splines, Bezier curves, extended shapes and Euclidean sticker layer_effect', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 100, height: 100, subject: 'curves-and-halo' }));
    // Smooth Catmull-Rom arch rises cleanly through [50, 20] rather than cutting straight from [10, 80] to [90, 80].
    txt(await c.call('stroke', { points: [[10, 80], [50, 20], [90, 80]], smooth: true, brush: 'pen', size: 6, color: '#2244ff' }));
    assert.equal((await c.pixel(50, 20))[3], 255, 'spline passes right through the apex waypoint');

    // Cubic Bezier, rotated ellipse, rounded_rectangle, and arc.
    txt(await c.call('add_layer', { name: 'shapes' }));
    txt(await c.call('stroke', { points: [[10, 50], [30, 10], [70, 10], [90, 50]], curve: 'cubic', brush: 'pen', size: 4, color: 'red' }));
    txt(await c.call('draw_shape', { shape: 'rounded_rectangle', x: 20, y: 60, width: 60, height: 24, radius: 8, color: 'orange' }));
    assert.equal((await c.pixel(21, 61, 'shapes'))[3], 0, 'rounded corner is clipped');
    assert.equal((await c.pixel(50, 72, 'shapes'))[3], 255, 'center of rounded_rectangle is filled');
    txt(await c.call('draw_shape', { shape: 'ellipse', cx: 50, cy: 50, rx: 18, ry: 6, angle: 45, color: 'green' }));
    txt(await c.call('draw_shape', { shape: 'arc', cx: 50, cy: 50, rx: 22, ry: 22, startAngle: 20, endAngle: 160, outline: true, fill: false, brush: 'pen', size: 3, color: 'purple' }));

    // Unified KakaoTalk white sticker border behind all visible layers onto a bottom 'sticker' layer.
    txt(await c.call('select_layer', { layer: 'Background' }));
    txt(await c.call('set_layer', { layer: 'Background', name: 'sticker' }));
    txt(await c.call('layer_effect', { effect: 'outline', layer: 'all', targetLayer: 'sticker', size: 6, color: 'white' }));
    // 4px outside the rounded_rectangle bottom edge (y=84 -> y=87) now has opaque white sticker border!
    assert.deepEqual(await c.pixel(50, 87, 'sticker'), [255, 255, 255, 255]);
    assert.deepEqual(await c.pixel(1, 1), [0, 0, 0, 0], 'far corners stay transparent');
  } finally { c.close(); }
});

test('tween_frames, onionSkin, frame sheet, timelapse GIF and save_video with audio muxing', async () => {
  const dir = tmp(), c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_animation', { width: 48, height: 48, frames: 8, fps: 12, background: '#101828' }));
    txt(await c.call('add_layer', { name: 'star' }));
    txt(await c.call('draw_shape', { shape: 'ellipse', cx: 12, cy: 24, rx: 6, ry: 6, color: '#ffd447' }));

    // Tween star across frames 1..8 smoothly to the right, then inspect onionSkin and sheet.
    txt(await c.call('tween_frames', {
      layer: 'star', startFrame: 1, endFrame: 8,
      from: { dx: 0, dy: 0 }, to: { dx: 24, dy: 0 }, easing: 'ease_in_out',
    }));
    txt(await c.call('select_frame', { frame: 8 }));
    assert.deepEqual(await c.pixel(36, 24), [255, 212, 71, 255], 'star arrived at x=36 on frame 8');
    assert.deepEqual(await c.pixel(12, 24), [16, 24, 40, 255], 'old position shows background on frame 8');

    const onion = ok(await c.call('view_canvas', { frame: 4, onionSkin: 2, scale: 1 }));
    const onionPng = decodePNG(Buffer.from(onion.content[0].data, 'base64'));
    assert.equal(onionPng.width, 48);

    const sheet = ok(await c.call('view_canvas', { sheet: true }));
    const sheetPng = decodePNG(Buffer.from(sheet.content[0].data, 'base64'));
    assert.ok(sheetPng.width > 48 && sheetPng.height > 48, 'contact sheet tiles all 8 frames');

    const gifPath = join(dir, 'anim-steps.gif');
    txt(await c.call('save_timelapse', { path: gifPath, duration: 1 }));
    const gif = decodeGIF(readFileSync(gifPath));
    assert.ok(gif.frames.length >= 2);

    // Mux a WAV audio track into the MP4 through save_video and verify the 'soun' track in MP4 atoms.
    const wavPath = join(dir, 'tone.wav'), mp4Path = join(dir, 'with-audio.mp4');
    writeFileSync(wavPath, makeSineWav(0.8));
    const vText = txt(await c.call('save_video', { path: mp4Path, audio: wavPath, audioVolume: 0.8 }));
    assert.match(vText, /H\.264 MP4 with audio/);
    const mp4Buf = readFileSync(mp4Path);
    assert.ok(mp4Buf.includes(Buffer.from('soun', 'ascii')), 'MP4 contains an audio track');
    assert.ok(mp4Buf.includes(Buffer.from('mp4a', 'ascii')), 'Audio track is AAC-encoded for mobile playback');
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('load_image (RGB & RGBA PNG), view_canvas crop + grid, Korean/ASCII draw_text and animate prompt', async () => {
  const dir = tmp(), c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    // Check prompts/list & prompts/get include both 'draw' and 'animate'.
    const { prompts } = (await c.rpc('prompts/list', {})).result;
    assert.deepEqual(prompts.map((p) => p.name), ['draw', 'animate']);
    const animPrompt = (await c.rpc('prompts/get', { name: 'animate', arguments: { subject: 'cat', width: '360', height: '360' } })).result;
    assert.match(animPrompt.messages[0].content.text, /tween_frames/);

    // Load a 24-bit RGB PNG directly as a new canvas, then add Korean + English sticker text!
    const rgbPath = join(dir, 'src-rgb.png');
    writeFileSync(rgbPath, makeRGBPng(120, 80, [20, 40, 90]));
    txt(await c.call('load_image', { path: rgbPath, asCanvas: true }));
    assert.deepEqual(await c.pixel(10, 10), [20, 40, 90, 255]);

    txt(await c.call('add_layer', { name: 'caption' }));
    txt(await c.call('draw_text', {
      text: '화이팅!\nOPEN 24H', x: 60, y: 12, size: 20, font: 'round', align: 'center',
      color: '#ffdd33', outlineColor: '#ffffff', outlineWidth: 3,
    }));
    // Verify pixels were painted on the caption layer and transform_layer cleanly shifts held text ops.
    const bounds1 = JSON.parse(txt(await c.call('get_layer', { layer: 'caption' }))).bounds;
    assert.ok(!bounds1.empty);
    txt(await c.call('transform_layer', { layer: 'caption', dx: 8, dy: 4 }));

    // Zoom in with crop + coordinate grid, ensuring underlying canvas pixels stay untouched.
    const beforeGridPx = await c.pixel(32, 32);
    const cropped = ok(await c.call('view_canvas', { crop: { x: 20, y: 10, width: 40, height: 30 }, scale: 2, grid: 16 }));
    const cropPng = decodePNG(Buffer.from(cropped.content[0].data, 'base64'));
    assert.equal(cropPng.width, 80);
    assert.equal(cropPng.height, 60);
    assert.deepEqual(await c.pixel(32, 32), beforeGridPx, 'grid overlay does not mutate canvas');
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('next_frame, copy_layer, seamless ping_pong tween, screen/add blend, shadow/glow and pixel/Hangul wrapping', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_animation', { width: 64, height: 64, frames: 6, fps: 12, background: '#202030' }));
    txt(await c.call('add_layer', { name: 'glow-orb', blendMode: 'add' }));
    txt(await c.call('draw_shape', { shape: 'ellipse', cx: 32, cy: 32, rx: 10, ry: 10, color: '#4080ff' }));
    const center1 = await c.pixel(32, 32);
    assert.ok(center1[2] === 255 && center1[0] > 32, 'add blend brightens over dark backdrop');

    // Seamless ping_pong loop: frame 1 and frame 4 are extremes, and frame 6 flows back toward frame 1 without repeating it.
    txt(await c.call('tween_frames', {
      layer: 'glow-orb', startFrame: 1, endFrame: 6,
      from: { dy: -8 }, to: { dy: 8 }, easing: 'ping_pong', seamless: true,
    }));
    const b1 = JSON.parse(txt(await c.call('get_layer', { layer: 'glow-orb', frame: 1 }))).bounds;
    const b4 = JSON.parse(txt(await c.call('get_layer', { layer: 'glow-orb', frame: 4 }))).bounds;
    const b6 = JSON.parse(txt(await c.call('get_layer', { layer: 'glow-orb', frame: 6 }))).bounds;
    assert.ok(b4.cy > b1.cy + 12, `midpoint moved down: ${b1.cy} -> ${b4.cy}`);
    assert.ok(b6.cy > b1.cy && b6.cy < b4.cy, `seamless frame 6 (${b6.cy}) lies between frame 1 (${b1.cy}) and frame 4 (${b4.cy})`);

    // next_frame with clearLayers summarizes previous strokes, and copy_layer restores from frame 1.
    txt(await c.call('select_frame', { frame: 1 }));
    const nf = txt(await c.call('next_frame', { clearLayers: ['glow-orb'] }));
    assert.match(nf, /Cleared for redraw[\s\S]*glow-orb/);
    txt(await c.call('copy_layer', { fromFrame: 1, layer: 'glow-orb' }));
    assert.ok(!JSON.parse(txt(await c.call('get_layer', { layer: 'glow-orb' }))).bounds.empty);

    // Shadow & glow layer effects + undo, plus pixel font & compound-jongseong Hangul word wrapping.
    txt(await c.call('add_layer', { name: 'label' }));
    txt(await c.call('draw_text', { text: '닭 삶 값 없다', x: 4, y: 4, size: 14, maxWidth: 36, color: 'white' }));
    txt(await c.call('draw_text', { text: 'LVL 99', x: 4, y: 48, size: 7, font: 'pixel', color: '#00ffcc' }));
    txt(await c.call('layer_effect', { effect: 'shadow', layer: 'label', dx: 2, dy: 2, size: 2, blur: 2 }));
    txt(await c.call('undo'));
  } finally { c.close(); }
});
