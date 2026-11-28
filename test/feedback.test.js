import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

/** Start a server with a 40x30 canvas and its preview URL. */
async function setup() {
  const c = await connect();
  const r = await c.call('new_canvas', { width: 40, height: 30, subject: 'house', background: 'white' });
  const url = r.content[0].text.match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  const post = (body, type = 'application/json') => fetch(url + 'feedback', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const list = async () => (await fetch(url + 'feedback')).json();
  return { c, url, post, list };
}

test('page saves point and box comments with canvas coordinates', async () => {
  const { c, url, post, list } = await setup();
  try {
    const html = await (await fetch(url)).text();
    for (const re of [/id="ov"/, /pointerdown/, /pointerup/, /fetch\('feedback',\{method:'POST'/, /id="txt"/, /id="badge"/]) assert.match(html, re);
    // the page script must parse
    new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]);

    const p = await post({ x: 5.4, y: 7, comment: '  the door is too small  ' });
    assert.equal(p.status, 201);
    assert.deepEqual((await p.json()).point, { x: 5, y: 7 });
    const b = await post({ x: 30, y: 20, width: 20, height: 4, comment: 'roof should be red' });
    assert.equal(b.status, 201);
    assert.deepEqual((await b.json()).box, { x: 30, y: 20, width: 10, height: 4 }, 'box is clipped to the canvas');

    for (const bad of [{ x: 1, y: 1, comment: '   ' }, { x: 40, y: 0, comment: 'out' }, { x: -1, y: 3, comment: 'out' }, { y: 3, comment: 'no x' }, { x: 1, y: 1, comment: 'x'.repeat(501) }, { x: 1, y: 1, width: 0, height: 3, comment: 'flat box' }]) {
      const r = await post(bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.ok((await r.json()).error);
    }
    assert.equal((await post({ x: 1, y: 1, comment: 'form' }, 'text/plain')).status, 415, 'cross-site form posts are refused');

    const d = await list();
    assert.equal(d.feedback.length, 2);
    assert.deepEqual(d.feedback.map((f) => f.comment), ['the door is too small', 'roof should be red']);
    assert.deepEqual(d.feedback.map((f) => f.id), [1, 2]);
  } finally { c.close(); }
});

test('get_feedback returns comments with coordinates and an outlined view, and marks them read', async () => {
  const { c, post, list } = await setup();
  try {
    const empty = await c.call('get_feedback');
    assert.match(empty.content[0].text, /No open comments/);
    await post({ x: 3, y: 4, comment: 'door here' });
    await post({ x: 10, y: 2, width: 8, height: 6, comment: 'window too dark' });
    const r = await c.call('get_feedback');
    assert.ok(!r.isError);
    assert.equal(r.content[0].type, 'image');
    const png = decodePNG(Buffer.from(r.content[0].data, 'base64'));
    const scale = png.width / 40;
    assert.ok(scale >= 1 && png.height === 30 * scale);
    const at = (x, y) => Array.from(png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3));
    assert.deepEqual(at(10 * scale, 2 * scale), [0, 122, 255], 'second box outlined in blue at its corner');
    assert.deepEqual(at(14 * scale, 5 * scale), [255, 255, 255], 'inside the box stays as painted');
    const t = r.content[1].text;
    assert.match(t, /#1 \[point x=3 y=4\].*door here/);
    assert.match(t, /#2 \[box x=10 y=2 8x6\].*window too dark/);
    const json = JSON.parse(t.match(/JSON: (.*)$/m)[1]);
    assert.deepEqual(json[1].box, { x: 10, y: 2, width: 8, height: 6 });
    const d = await list();
    assert.equal(d.unread, 0);
    assert.ok(d.feedback.every((f) => f.read));
    const textOnly = await c.call('get_feedback', { image: false });
    assert.equal(textOnly.content.length, 1);
    assert.match(textOnly.content[0].text, /door here/);
  } finally { c.close(); }
});

test('resolve_feedback closes comments for the agent and the page', async () => {
  const { c, post, list } = await setup();
  try {
    await post({ x: 3, y: 4, comment: 'door here' });
    await post({ x: 6, y: 6, comment: 'add a chimney' });
    const bad = await c.call('resolve_feedback', { ids: [9] });
    assert.ok(bad.isError);
    const r = await c.call('resolve_feedback', { ids: [1], reply: 'Made the door bigger' });
    assert.ok(!r.isError);
    assert.match(r.content[0].text, /Resolved #1\. 1 comment\(s\) still open/);
    const open = await c.call('get_feedback', { image: false });
    assert.doesNotMatch(open.content[0].text, /door here/);
    assert.match(open.content[0].text, /add a chimney/);
    const all = await c.call('get_feedback', { all: true, image: false });
    assert.match(all.content[0].text, /#1 .*\(resolved\).*door here/);
    const d = await list();
    assert.deepEqual(d.feedback.map((f) => [f.id, f.resolved, f.reply ?? null]), [[1, true, 'Made the door bigger'], [2, false, null]]);
    await c.call('new_canvas', { width: 10, height: 10, subject: 'new' });
    assert.equal((await list()).feedback.length, 0, 'a new canvas starts with no comments');
  } finally { c.close(); }
});

test('unread badge count is pushed to the page over SSE', async () => {
  const { c, url, post } = await setup();
  try {
    const html = await (await fetch(url)).text();
    assert.match(html, /addEventListener\('feedback'/);
    assert.match(html, /\$\('badge'\)\.classList\.toggle\('on',unread>0\)/);
    const res = await fetch(url + 'events');
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const seen = async (n) => {
      const deadline = Date.now() + 3000;
      const re = new RegExp(`event: feedback\\ndata: ${n}\\n`, 'g');
      while (Date.now() < deadline) {
        if ((buf.match(re) || []).length) { buf = buf.replace(re, ''); return; }
        let timer;
        const { value, done } = await Promise.race([reader.read(), new Promise((r) => { timer = setTimeout(() => r({}), deadline - Date.now()); })]);
        clearTimeout(timer);
        if (done || !value) break;
        buf += dec.decode(value);
      }
      throw new Error(`no feedback event ${n}: ${JSON.stringify(buf)}`);
    };
    await seen(0);
    await post({ x: 1, y: 1, comment: 'one' });
    await seen(1);
    await post({ x: 2, y: 2, comment: 'two' });
    await seen(2);
    assert.equal((await (await fetch(url + 'state')).json()).unread, 2);
    await c.call('get_feedback', { image: false });
    await seen(0);
    reader.cancel();
  } finally { c.close(); }
});

test('drawing replies hint at unread feedback until it is read', async () => {
  const { c, post } = await setup();
  try {
    const quiet = await c.call('select_color', { color: 'red' });
    assert.doesNotMatch(quiet.content[0].text, /get_feedback/);
    await post({ x: 1, y: 1, comment: 'too pale' });
    const loud = await c.call('draw_shape', { shape: 'rectangle', x: 0, y: 0, width: 5, height: 5 });
    assert.match(loud.content.at(-1).text, /1 new comment\(s\).*get_feedback/);
    const view = await c.call('view_canvas');
    assert.match(view.content.at(-1).text, /get_feedback/);
    await c.call('get_feedback', { image: false });
    const after = await c.call('stroke', { points: [[1, 1], [4, 4]] });
    assert.doesNotMatch(after.content[0].text, /get_feedback/);
  } finally { c.close(); }
});
