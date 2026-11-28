import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

/** Read SSE "rev" events until one satisfies pred. */
async function waitForRev(reader, pred, ms = 3000) {
  const dec = new TextDecoder();
  let buf = '';
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    let timer;
    const { value, done } = await Promise.race([reader.read(), new Promise((r) => { timer = setTimeout(() => r({ timeout: true }), deadline - Date.now()); })]);
    clearTimeout(timer);
    if (done || !value) break;
    buf += dec.decode(value);
    for (const m of buf.matchAll(/event: rev\ndata: (\d+)/g)) if (pred(+m[1])) return +m[1];
  }
  throw new Error(`no matching rev event; got: ${JSON.stringify(buf)}`);
}

test('new_canvas returns a live preview page that tracks the drawing', async () => {
  const c = await connect();
  try {
    const r = await c.call('new_canvas', { width: 20, height: 20, subject: 'sun', background: 'white' });
    const url = r.content[0].text.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    assert.ok(url, `preview URL in: ${r.content[0].text}`);

    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /EventSource\('events'\)/);
    assert.match(html, /prefers-color-scheme:dark/);

    const before = await (await fetch(url + 'state')).json();
    assert.equal(before.width, 20);
    assert.deepEqual(before.layers.map((l) => l.name), ['Background']);

    const events = await fetch(url + 'events');
    assert.match(events.headers.get('content-type'), /text\/event-stream/);
    const reader = events.body.getReader();
    await waitForRev(reader, (v) => v === before.rev);

    await c.call('add_layer', { name: 'sun' });
    await c.call('select_color', { color: 'yellow' });
    await c.call('draw_shape', { shape: 'ellipse', cx: 10, cy: 10, rx: 6, ry: 6 });
    const pushed = await waitForRev(reader, (v) => v >= before.rev + 3);
    reader.cancel();

    const after = await (await fetch(url + 'state')).json();
    assert.ok(after.rev >= pushed);
    assert.deepEqual(after.layers.map((l) => l.name), ['Background', 'sun']);
    const res = await fetch(url + 'canvas.png');
    assert.equal(res.headers.get('content-type'), 'image/png');
    const png = decodePNG(Buffer.from(await res.arrayBuffer()));
    assert.equal(png.width, 20);
    const px = (x, y) => Array.from(png.data.subarray((y * 20 + x) * 4, (y * 20 + x) * 4 + 4));
    assert.deepEqual(px(10, 10), await c.pixel(10, 10), 'preview shows the painted sun');
    assert.deepEqual(px(10, 10), [255, 220, 0, 255]);
    assert.deepEqual(px(0, 0), [255, 255, 255, 255]);

    await c.call('set_layer', { layer: 'sun', visible: false });
    const hidden = decodePNG(Buffer.from(await (await fetch(url + 'canvas.png')).arrayBuffer()));
    assert.deepEqual(Array.from(hidden.data.subarray((10 * 20 + 10) * 4, (10 * 20 + 10) * 4 + 4)), [255, 255, 255, 255], 'preview follows hidden layers');
  } finally { c.close(); }
});

test('DRAWING_MCP_PREVIEW=0 turns the preview off', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    const r = await c.call('new_canvas', { width: 5, height: 5, subject: 'x' });
    assert.ok(!r.isError);
    assert.doesNotMatch(r.content[0].text, /http:\/\//);
  } finally { c.close(); }
});
