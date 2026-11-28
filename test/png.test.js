import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

test('view_canvas returns a PNG and save_canvas writes matching RGBA pixels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-mcp-'));
  const c = await connect();
  try {
    await c.call('new_canvas', { width: 30, height: 20, subject: 'flag' });
    await c.call('select_color', { color: '#11223380' });
    await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 15, height: 20 });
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
