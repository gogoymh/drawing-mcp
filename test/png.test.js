import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

test('view_canvas returns a PNG and save_canvas writes matching RGBA pixels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-mcp-'));
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 30, height: 20, subject: 'flag' });
    await c.call('draw_gradient', { from: '#11223380', to: '#11223380', shape: 'rectangle', x: 0, y: 0, width: 15, height: 20 });
    await c.call('select_color', { color: 'yellow' });
    await c.call('select_brush', { brush: 'pen', size: 2 });
    await c.call('stroke', { points: [[15, 10], [29, 10]] });

    const v = await c.call('view_canvas', { scale: 2 });
    const img = v.content.find((x) => x.type === 'image');
    assert.equal(img.mimeType, 'image/png');
    const shown = decodePNG(Buffer.from(img.data, 'base64'));
    assert.equal(shown.width, 60);
    assert.equal(shown.height, 40);

    const out = join(dir, 'sub', 'flag.png');
    const s = await c.call('save_canvas', { path: out });
    assert.ok(!s.isError, s.content[0].text);
    const png = decodePNG(readFileSync(out));
    assert.equal(png.width, 30);
    assert.equal(png.height, 20);
    for (const [x, y] of [[3, 3], [20, 10], [20, 2], [29, 19]]) {
      const i = (y * 30 + x) * 4;
      assert.deepEqual(Array.from(png.data.subarray(i, i + 4)), await c.pixel(x, y), `pixel ${x},${y}`);
    }
    assert.deepEqual(await c.pixel(3, 3), [0x11, 0x22, 0x33, 0x80]);
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('decodePNG wraps RGBA Sub/Up/Average/Paeth filter bytes modulo 256 without clamping', () => {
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
  const W = 4, H = 5, stride = W * 4;
  // Ground truth pixels including bright -> dark jumps that require modulo-256 wrap during unfiltering
  const truth = new Uint8Array(W * H * 4);
  for (let i = 0; i < truth.length; i++) truth[i] = (i * 73 + 200) & 0xff;
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const raw = Buffer.alloc((stride + 1) * H);
  for (let y = 0; y < H; y++) {
    const f = y; // test filter 0 (None), 1 (Sub), 2 (Up), 3 (Average), 4 (Paeth)
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const cur = truth[y * stride + x];
      const a = x >= 4 ? truth[y * stride + x - 4] : 0;
      const b = y > 0 ? truth[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? truth[(y - 1) * stride + x - 4] : 0;
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
      raw[y * (stride + 1) + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const buf = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  const dec = decodePNG(buf);
  assert.deepEqual(Array.from(dec.data), Array.from(truth));
});
