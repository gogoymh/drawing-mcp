import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

/** Start a server with a white 40x30 canvas and its preview URL. */
async function setup() {
  const c = await connect();
  const r = await c.call('new_canvas', { width: 40, height: 30, subject: 'house', background: 'white' });
  const url = r.content[0].text.match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  const post = async (path, body = {}) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const list = async () => (await fetch(url + 'feedback')).json();
  const png = async (path) => { const r = await fetch(url + path); return r.ok ? decodePNG(Buffer.from(await r.arrayBuffer())) : r.status; };
  return { c, url, post, list, png };
}
const at = (p, x, y) => Array.from(p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 3));

test('resolve_feedback stores before and after crops of the comment area', async () => {
  const { c, post, list, png } = await setup();
  try {
    await post('feedback', { x: 10, y: 10, width: 10, height: 6, comment: 'make this red' });
    assert.equal(await png('feedback/1/after.png'), 404, 'no after crop before resolve');
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 10, y: 10, width: 10, height: 6 });
    const r = await c.call('resolve_feedback', { ids: [1], reply: 'Painted it red' });
    assert.ok(!r.isError);
    const f = (await list()).feedback[0];
    assert.deepEqual(f.crop, { x: 8, y: 8, width: 14, height: 10, before: true, after: true }, 'box plus a margin');
    assert.ok(f.resolvedAt);
    const before = await png('feedback/1/before.png'), after = await png('feedback/1/after.png');
    assert.equal(before.width, 14); assert.equal(before.height, 10);
    assert.equal(after.width, 14); assert.equal(after.height, 10);
    assert.deepEqual(at(before, 6, 5), [255, 255, 255], 'before shows the spot as it was');
    assert.deepEqual(at(after, 6, 5), [255, 0, 0], 'after shows the fix');
    assert.deepEqual(at(after, 0, 0), [255, 255, 255], 'margin outside the box is untouched');
    assert.equal(await png('feedback/9/before.png'), 404);
  } finally { c.close(); }
});

test('point comment crop is a window around the point, clipped to the canvas', async () => {
  const { c, post, list, png } = await setup();
  try {
    await post('feedback', { x: 2, y: 3, comment: 'sun here' });
    await c.call('select_color', { color: 'blue' });
    await c.call('fill', { x: 0, y: 0 });
    const f = (await list()).feedback[0];
    assert.deepEqual(f.crop, { x: 0, y: 0, width: 11, height: 12, before: true, after: false });
    const before = await png('feedback/1/before.png');
    assert.deepEqual(at(before, 2, 3), [255, 255, 255], 'before ignores painting after the comment');
    await c.call('resolve_feedback', { ids: [1] });
    assert.notDeepEqual(at(await png('feedback/1/after.png'), 2, 3), [255, 255, 255], 'after shows the fill');
  } finally { c.close(); }
});

test('card shows before/after thumbnails side by side with a Reopen button', async () => {
  const { c, url } = await setup();
  try {
    const html = await (await fetch(url)).text();
    const js = html.match(/<script>([\s\S]*)<\/script>/)[1];
    new Function(js); // the page script must parse
    assert.match(html, /#fb \.cmp\{display:flex/);
    assert.match(js, /f\.resolved&&f\.crop&&f\.crop\.after\)\{li\.append\(compare\(f,'feedback\/'\+f\.id\+'\/'/);
    assert.match(js, /im\.src=base\+w\+'\.png\?v='/);
    assert.match(js, /b\.textContent='Reopen'/);
    assert.match(js, /fetch\('feedback\/'\+id\+'\/reopen',\{method:'POST'/);
    // run the card renderer against a fake DOM and check what one resolved card holds
    const el = () => { const e = { children: [], style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, append(...k) { e.children.push(...k); }, appendChild(k) { e.children.push(k); }, replaceChildren(...k) { e.children = k; } }; return e; };
    const nodes = {};
    const doc = { getElementById: (id) => (nodes[id] ||= el()), createElement: (tag) => Object.assign(el(), { tag }) };
    const render = new Function('document', 'fetch', 'EventSource', 'addEventListener', `${js.replace(/connect\(\);\s*$/, '')}; return { render, setItems: (v) => { items = v; } };`)(doc, () => {}, class {}, () => {});
    render.setItems([{ id: 1, point: { x: 2, y: 3 }, comment: 'sun', read: true, resolved: true, reply: 'Moved it', resolvedAt: 't', crop: { x: 0, y: 0, width: 11, height: 12, before: true, after: true } },
      { id: 2, point: { x: 5, y: 5 }, comment: 'open one', read: false, resolved: false, crop: { x: 0, y: 0, width: 11, height: 12, before: true, after: false } }]);
    render.render(1);
    const [card2, card1] = nodes.fb.children;
    const cmp = card1.children.find((k) => k.className === 'cmp');
    assert.ok(cmp, 'resolved card has a comparison');
    assert.deepEqual(cmp.children.map((fg) => [fg.children[0].src.split('?')[0], fg.children[1].textContent]), [['feedback/1/before.png', 'Before'], ['feedback/1/after.png', 'After']]);
    assert.ok(card1.children.some((k) => k.tag === 'button' && k.textContent === 'Reopen'));
    assert.ok(!card2.children.some((k) => k.className === 'cmp' || k.tag === 'button'), 'open card has no comparison');
  } finally { c.close(); }
});

test('reopen from the page sends a resolved comment back to the agent', async () => {
  const { c, post, list, png } = await setup();
  try {
    await post('feedback', { x: 3, y: 4, comment: 'door here' });
    assert.equal((await post('feedback/1/reopen', { reason: 'x' })).status, 400, 'an open comment cannot be reopened');
    await c.call('get_feedback', { image: false });
    await c.call('resolve_feedback', { ids: [1], reply: 'Added a door' });
    assert.equal((await post('feedback/9/reopen', { reason: 'x' })).status, 400);
    const r = await post('feedback/1/reopen', { reason: 'Door is too small' });
    assert.equal(r.status, 200);
    const f = (await list()).feedback[0];
    assert.equal(f.resolved, false); assert.equal(f.read, false); assert.equal(f.reopened, 1);
    assert.equal(f.reply, undefined);
    assert.deepEqual(f.history.map((h) => [h.round, h.reply, h.reason]), [[1, 'Added a door', 'Door is too small']]);
    assert.equal(f.crop.after, false, 'old after crop is dropped');
    assert.equal(await png('feedback/1/after.png'), 404);
    assert.equal((await list()).unread, 1);
    const hint = await c.call('select_color', { color: 'red' });
    assert.match(hint.content.at(-1).text, /1 new comment\(s\).*get_feedback/);
    const g = await c.call('get_feedback', { image: false });
    assert.match(g.content[0].text, /#1 .*\(reopened 1x\).*door here\n   round 1: you replied "Added a door", the user reopened it: "Door is too small"/);
    await c.call('resolve_feedback', { ids: [1], reply: 'Bigger door' });
    assert.equal((await list()).feedback[0].crop.after, true);
  } finally { c.close(); }
});
