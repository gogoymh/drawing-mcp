import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DrawingBoard } from '../src/tools.js';

test('draw_scatter cloud paints one connected cumulus: lit crown, shaded flat base, deterministic', async () => {
  const paint = async (seed) => {
    const b = new DrawingBoard({ autoView: 0 });
    await b.call('new_canvas', { width: 400, height: 200, background: '#3f6aab' });
    const r = await b.call('draw_scatter', { kind: 'cloud', area: { x: 50, y: 40, width: 300, height: 120 }, seed, colors: ['#ffffff', '#90b8e0'] });
    assert.ok(!r.isError, r.content[0].text);
    return b.canvas.composite();
  };
  const px = await paint(3);
  const at = (x, y) => Array.from(px.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 3));
  const sky = [63, 106, 171];
  assert.notDeepEqual(at(200, 100), sky, 'middle of the cloud is painted');
  assert.deepEqual(at(200, 170), sky, 'nothing below the flat base');
  assert.deepEqual(at(5, 100), sky, 'nothing outside the area');
  const crown = at(200, 75), base = at(200, 155);
  assert.ok(crown[0] > base[0] + 25, `crown ${crown} is lit, base ${base} is shaded`);
  assert.deepEqual(Array.from(await paint(3)), Array.from(px), 'same seed, same cloud');
});

test('pick_color answers on one line so batch summaries show the colour', async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 10, height: 10, background: '#123456' });
  const r = await b.call('batch', { steps: [{ tool: 'pick_color', x: 2, y: 2, select: false }] });
  assert.match(r.content.at(-1).text, /pick_color: .*#123456/);
});

test('draw_scatter cloud base is gently lumpy, not cut by a straight line', async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 400, height: 200 });
  await b.call('draw_scatter', { kind: 'cloud', area: { x: 20, y: 20, width: 360, height: 150 }, seed: 3 });
  const px = b.canvas.composite();
  const bottoms = [];
  for (let x = 80; x <= 320; x += 4) {
    let yb = -1;
    for (let y = 0; y < 200; y++) if (px[(y * 400 + x) * 4 + 3] > 128) yb = y;
    bottoms.push(yb);
  }
  const lo = Math.min(...bottoms), hi = Math.max(...bottoms);
  assert.ok(hi <= 170, `stays inside the area, lowest ${hi}`);
  assert.ok(hi - lo >= 3, `base varies across the cloud: ${lo}..${hi}`);
  assert.ok(hi - lo <= 16, `but stays mostly flat: ${lo}..${hi}`);
});
