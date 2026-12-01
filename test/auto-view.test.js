import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DrawingBoard } from '../src/tools.js';

const images = (r) => r.content.filter((i) => i.type === 'image');
const size = (img) => { const b = Buffer.from(img.data, 'base64'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const stroke = (b, i) => b.call('stroke', { points: [[10 + i, 10], [100, 80 + i]] });

test('a full-resolution view is forced every N painting steps; selections do not count', async () => {
  const b = new DrawingBoard({ autoView: 3 });
  await b.call('new_canvas', { width: 640, height: 400 });
  await b.call('select_color', { color: 'red' });
  assert.equal(images(await stroke(b, 0)).length, 0);
  await b.call('select_brush', { brush: 'pen' });
  assert.equal(images(await stroke(b, 1)).length, 0);
  const r = await stroke(b, 2);
  assert.equal(images(r).length, 1, 'third paint step forces a view');
  assert.deepEqual(size(images(r)[0]), [640, 400], 'real resolution, not a thumbnail');
  assert.equal(r.content.at(-1).type, 'text');
  assert.match(r.content.at(-1).text, /Auto view after 3 painting step/);
  assert.equal(images(await stroke(b, 3)).length, 0, 'counter restarts');
});

test('a full view_canvas resets the counter, a crop does not', async () => {
  const b = new DrawingBoard({ autoView: 2 });
  await b.call('new_canvas', { width: 300, height: 300 });
  await stroke(b, 0);
  await b.call('view_canvas', { crop: { x: 0, y: 0, width: 50, height: 50 } });
  assert.equal(images(await stroke(b, 1)).length, 1);
  await stroke(b, 2);
  await b.call('view_canvas', {});
  assert.equal(images(await stroke(b, 3)).length, 0);
});

test('batch steps count one by one and export shows unseen changes once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'auto-view-'));
  try {
    const b = new DrawingBoard({ autoView: 4 });
    await b.call('new_canvas', { width: 200, height: 120 });
    const steps = Array.from({ length: 5 }, (_, i) => ({ tool: 'stroke', points: [[i * 10, 5], [i * 10 + 30, 100]] }));
    assert.equal(images(await b.call('batch', { steps })).length, 1);
    await stroke(b, 9);
    const saved = await b.call('save_canvas', { path: join(dir, 'a.png') });
    assert.equal(images(saved).length, 1);
    assert.match(saved.content.at(-1).text, /^Saved 200x120 PNG[\s\S]*Final check before export \(1 unseen/);
    assert.equal(images(await b.call('save_canvas', { path: join(dir, 'b.png') })).length, 0, 'nothing new to see');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('autoView 0 turns it off', async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 100, height: 100 });
  for (let i = 0; i < 20; i++) assert.equal(images(await stroke(b, i)).length, 0);
});
