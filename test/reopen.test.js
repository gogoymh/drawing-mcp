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
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Run the preview page script against a small fake DOM. */
async function page() {
  const { c, url } = await setup();
  const html = await (await fetch(url)).text();
  c.close();
  const js = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const doc = { activeElement: null };
  const el = (tag = 'div') => {
    const e = {
      tag, children: [], listeners: {}, attrs: {}, value: '', textContent: '', className: '', open: false, style: { setProperty() {} },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(t, f) { (e.listeners[t] ||= []).push(f); },
      fire(t, ev = {}) { for (const f of e.listeners[t] || []) f({ preventDefault() {}, ...ev }); },
      append(...k) { e.children.push(...k); }, appendChild(k) { e.children.push(k); }, replaceChildren(...k) { e.children = k; },
      setAttribute(k, v) { e.attrs[k] = v; }, setPointerCapture() {}, getBoundingClientRect: () => ({ width: 0 }),
      focus() { doc.activeElement = e; },
      blur() { if (doc.activeElement === e) { doc.activeElement = null; e.fire('blur'); } },
    };
    return e;
  };
  const nodes = {};
  doc.getElementById = (id) => (nodes[id] ||= el());
  doc.createElement = el;
  const calls = [];
  const h = { calls, served: [] };
  const fetchStub = async (u, opt) => { calls.push([u, opt]); return { ok: true, json: async () => ({ unread: 0, feedback: h.served }) }; };
  const api = new Function('document', 'fetch', 'EventSource', 'addEventListener', 'alert',
    `${js.replace(/connect\(\);\s*$/, '')}; return { render, setItems: (v) => { items = v; } };`)(doc, fetchStub, class {}, () => {}, () => {});
  const find = (n, p) => { if (p(n)) return n; for (const k of n.children || []) { const r = find(k, p); if (r) return r; } return null; };
  return Object.assign(h, { doc, get fb() { return doc.getElementById('fb'); }, find: (p) => find(doc.getElementById('fb'), p), ...api });
}

const crop = { x: 0, y: 0, width: 11, height: 12, before: true, after: true };
const resolved = (extra = {}) => ({ id: 1, point: { x: 2, y: 3 }, comment: 'door here', read: true, resolved: true, reply: 'Added a door', resolvedAt: 't1', crop, ...extra });
const isInput = (k) => k.tag === 'input';
const button = (label) => (k) => k.tag === 'button' && k.textContent === label;

test('reason box: Reopen opens a one-line input and posts only a written reason', async () => {
  const p = await page();
  p.setItems([resolved()]); p.render(0);
  assert.equal(p.find(isInput), null, 'no input before Reopen is pressed');
  p.find(button('Reopen')).onclick();
  const input = p.find(isInput);
  assert.ok(input, 'Reopen opens an input');
  assert.equal(input.maxLength, 200);
  assert.ok(p.find((k) => k.className === 'ask' && k.children.some(button('Cancel'))), 'with a Cancel button');
  await tick();
  assert.equal(p.doc.activeElement, input, 'the input takes focus');
  assert.equal(p.calls.length, 0, 'pressing Reopen alone sends nothing');
  input.fire('keydown', { key: 'Enter' });
  assert.equal(p.calls.length, 0, 'an empty reason is not sent');
  input.value = 'too small'; input.fire('input');
  input.fire('keydown', { key: 'Enter', isComposing: true });
  assert.equal(p.calls.length, 0, 'Enter while composing (IME) is not sent');
  input.fire('keydown', { key: 'Enter' });
  assert.equal(p.calls[0][0], 'feedback/1/reopen');
  assert.deepEqual(JSON.parse(p.calls[0][1].body), { reason: 'too small' });
  await tick();
  // Escape closes the box again
  p.setItems([resolved()]); p.render(0);
  p.find(button('Reopen')).onclick();
  p.find(isInput).fire('keydown', { key: 'Escape' });
  assert.equal(p.find(isInput), null);
  assert.ok(p.find(button('Reopen')));
});

test('reason box: the server keeps the comment resolved without a valid reason', async () => {
  const { c, post, list } = await setup();
  try {
    await post('feedback', { x: 3, y: 4, comment: 'door here' });
    await c.call('resolve_feedback', { ids: [1], reply: 'Added a door' });
    for (const bad of [{}, { reason: '   ' }, { reason: 'x'.repeat(201) }]) {
      const r = await post('feedback/1/reopen', bad);
      assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
      assert.ok((await r.json()).error);
      assert.equal((await list()).feedback[0].resolved, true);
    }
    const r = await post('feedback/1/reopen', { reason: ' still\n too small ' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).history[0].reason, 'still too small', 'one line, trimmed');
    assert.equal((await list()).feedback[0].resolved, false);
  } finally { c.close(); }
});

test('agent history: get_feedback lists each round reply and reason in order', async () => {
  const { c, post } = await setup();
  try {
    await post('feedback', { x: 3, y: 4, comment: 'door here' });
    await c.call('resolve_feedback', { ids: [1], reply: 'Added a door' });
    await post('feedback/1/reopen', { reason: 'Door is too small' });
    await c.call('resolve_feedback', { ids: [1], reply: 'Bigger door' });
    await post('feedback/1/reopen', { reason: 'Wrong color, make it brown' });
    const g = await c.call('get_feedback', { image: false });
    const t = g.content[0].text;
    assert.match(t, /#1 \[point x=3 y=4\] \(reopened 2x\): door here\n   round 1: you replied "Added a door", the user reopened it: "Door is too small"\n   round 2: you replied "Bigger door", the user reopened it: "Wrong color, make it brown"/);
    const json = JSON.parse(t.match(/JSON: (.*)$/m)[1]);
    assert.deepEqual(json[0].history.map((h) => [h.round, h.reply, h.reason]), [[1, 'Added a door', 'Door is too small'], [2, 'Bigger door', 'Wrong color, make it brown']]);
    for (let i = 3; i <= 11; i++) {
      await c.call('resolve_feedback', { ids: [1] });
      await post('feedback/1/reopen', { reason: `try ${i}` });
    }
    const all = JSON.parse((await c.call('get_feedback', { image: false })).content[0].text.match(/JSON: (.*)$/m)[1]);
    assert.equal(all[0].reopened, 11);
    assert.deepEqual(all[0].history.map((h) => h.round), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'only the last 10 rounds are kept');
    assert.match((await c.call('get_feedback', { image: false })).content[0].text, /round 3: you replied \(no reply\), the user reopened it: "try 3"/);
  } finally { c.close(); }
});

test('card history: a folded History shows each round crops, reply and reason', async () => {
  const p = await page();
  const history = [
    { round: 1, reply: 'Added a door', reason: 'Door is too small', resolvedAt: 't0', reopenedAt: 'r0' },
    { round: 2, reason: 'Wrong color', resolvedAt: 't1', reopenedAt: 'r1' },
  ];
  p.setItems([resolved({ reopened: 2, history, reply: 'Brown door', resolvedAt: 't2' }), { id: 2, point: { x: 5, y: 5 }, comment: 'open', read: false, resolved: false, crop: { ...crop, after: false } }]);
  p.render(1);
  const det = p.find((k) => k.tag === 'details');
  assert.ok(det, 'card has a History section');
  assert.equal(det.open, false, 'folded by default');
  assert.equal(det.children[0].textContent, 'History · 2 rounds');
  const rows = det.children.filter((k) => k.className === 'hr');
  assert.equal(rows.length, 2);
  const srcs = (row) => row.children.find((k) => k.className === 'cmp').children.map((fg) => fg.children[0].src.split('?')[0]);
  assert.deepEqual(srcs(rows[0]), ['feedback/1/1/before.png', 'feedback/1/1/after.png']);
  assert.deepEqual(srcs(rows[1]), ['feedback/1/2/before.png', 'feedback/1/2/after.png']);
  const texts = (row) => row.children.map((k) => k.textContent);
  assert.deepEqual(texts(rows[0]).filter(Boolean), ['Round 1', '↳ Added a door', '↺ Door is too small']);
  assert.deepEqual(texts(rows[1]).filter(Boolean), ['Round 2', '↳ No reply', '↺ Wrong color']);
  const open = p.fb.children[0]; // newest first
  assert.ok(!open.children.some((k) => k.tag === 'details'), 'a comment never reopened has no History');

  // the server keeps each round's crops
  const { c, post, png, url } = await setup();
  try {
    await post('feedback', { x: 10, y: 10, width: 10, height: 6, comment: 'make this red' });
    await c.call('select_color', { color: 'red' });
    await c.call('draw_shape', { shape: 'rectangle', x: 10, y: 10, width: 10, height: 6 });
    await c.call('resolve_feedback', { ids: [1], reply: 'Red' });
    await post('feedback/1/reopen', { reason: 'Blue instead' });
    await c.call('select_color', { color: 'blue' });
    await c.call('draw_shape', { shape: 'rectangle', x: 10, y: 10, width: 10, height: 6 });
    await c.call('resolve_feedback', { ids: [1], reply: 'Blue' });
    assert.deepEqual(at(await png('feedback/1/1/before.png'), 6, 5), [255, 255, 255], 'round 1 before');
    assert.deepEqual(at(await png('feedback/1/1/after.png'), 6, 5), [255, 0, 0], 'round 1 after');
    assert.deepEqual(at(await png('feedback/1/before.png'), 6, 5), [255, 0, 0], 'round 2 starts from the round 1 result');
    assert.deepEqual(at(await png('feedback/1/after.png'), 6, 5), [0, 80, 255], 'round 2 after');
    assert.equal(await png('feedback/1/5/before.png'), 404);
    const r = await fetch(url + 'feedback/1/1/after.png?v=1');
    assert.match(r.headers.get('cache-control'), /immutable/, 'versioned crops are cacheable');
  } finally { c.close(); }
});

test('refresh: a list update keeps the typed reason and the opened History', async () => {
  const p = await page();
  const item = () => resolved({ reopened: 1, history: [{ round: 1, reply: 'Added a door', reason: 'Too small', resolvedAt: 't0', reopenedAt: 'r0' }], reply: 'Bigger door', resolvedAt: 't2' });
  p.setItems([item()]); p.render(0);
  const det = p.find((k) => k.tag === 'details');
  det.open = true; det.fire('toggle');
  p.find(button('Reopen')).onclick();
  await tick();
  const input = p.find(isInput);
  assert.equal(p.doc.activeElement, input);
  input.value = 'half wr'; input.fire('input');
  p.setItems([item(), { id: 2, point: { x: 1, y: 1 }, comment: 'new one', read: false, resolved: false, crop: { ...crop, after: false } }]);
  p.render(1);
  assert.equal(p.find(isInput), input, 'the same input stays while it has focus');
  input.blur();
  const again = p.find(isInput);
  assert.ok(again, 'the box is still open after the held update');
  assert.equal(again.value, 'half wr', 'typed text survives');
  assert.equal(p.fb.children.length, 2, 'the held update was applied');
  assert.equal(p.find((k) => k.tag === 'details').open, true, 'opened History stays open');
});
