// Gaps found while copying anime frames by eye: sharp corners in smooth curves, clouds that follow a drawn
// outline, a brush run around a shape, flat fills, and a view of the reference alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePNG, decodePNG } from '../src/png.js';
import { smoothPolyline, catmullToBezierSegments } from '../src/curves.js';
import { DrawingBoard } from '../src/tools.js';

const board = async (width, height, background) => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width, height, ...(background && { background }) });
  return b;
};
const alphaAt = (b, x, y) => b.canvas.composite()[(y * b.canvas.width + x) * 4 + 3];
const rgbAt = (b, x, y) => Array.from(b.canvas.composite().slice((y * b.canvas.width + x) * 4, (y * b.canvas.width + x) * 4 + 3));

test('a point given twice in a row stays a sharp corner in a smooth open curve', () => {
  const tipIndex = (pts) => pts.findIndex((p) => Math.abs(p[0] - 50) < 1e-6 && Math.abs(p[1] - 100) < 1e-6);
  const round = smoothPolyline([[0, 0], [50, 100], [100, 0]], false);
  const sharp = smoothPolyline([[0, 0], [50, 100], [50, 100], [100, 0]], false);
  const slopeIn = (pts) => { const i = tipIndex(pts), a = pts[i - 1], b = pts[i]; return Math.abs((b[1] - a[1]) / (b[0] - a[0])); };
  assert.ok(tipIndex(round) > 0 && tipIndex(sharp) > 0, 'both curves pass through the tip');
  assert.ok(slopeIn(round) < 0.5, `without the repeat the curve rolls over the tip (slope ${slopeIn(round)})`);
  assert.ok(slopeIn(sharp) > 1.5, `with the repeat it runs straight into the tip (slope ${slopeIn(sharp)})`);
  assert.equal(sharp.filter((p) => p[0] === 50 && p[1] === 100).length, 1, 'the corner is emitted once');
});

test('corners keep pressure, close cleanly, and the SVG segments turn at the same points', () => {
  const pressed = smoothPolyline([[0, 0, 1], [40, 60, 0.5], [40, 60, 0.5], [80, 0, 0.1]], false);
  assert.ok(pressed.every((p) => p.length === 3), 'pressure survives the split');
  assert.equal(pressed.at(-1)[2], 0.1);

  const leaf = [[20, 20], [80, 20], [50, 90], [50, 90]];
  const closed = smoothPolyline(leaf, true);
  assert.notDeepEqual(closed[0], closed.at(-1), 'a closed path does not repeat its first point');
  assert.ok(closed.some((p) => p[0] === 50 && p[1] === 90), 'the tip is on the outline');

  const segs = catmullToBezierSegments(leaf, true);
  assert.deepEqual(segs[0].p0, [50, 90], 'the path starts at the corner');
  assert.deepEqual(segs.at(-1).p1, [50, 90], 'and returns to it');
  for (let i = 1; i < segs.length; i++) assert.deepEqual(segs[i].p0, segs[i - 1].p1, 'segments chain');
  assert.deepEqual(smoothPolyline([[0, 0], [10, 10], [20, 0]], true), smoothPolyline([[0, 0], [10, 10], [20, 0], [0, 0]], true),
    'ending on the first point is still just a closure, not a corner');
});

test('a smooth polygon with a repeated vertex paints a pointed tip instead of a rounded lobe', async () => {
  const paint = async (points) => {
    const b = await board(100, 100);
    const r = await b.call('draw_gradient', { shape: 'polygon', smooth: true, color: '#e2e1ee', points });
    assert.ok(!r.isError, r.content[0].text);
    return b;
  };
  const round = await paint([[20, 20], [80, 20], [50, 90]]);
  const sharp = await paint([[20, 20], [80, 20], [50, 90], [50, 90]]);
  assert.ok(alphaAt(sharp, 50, 86) > 128, 'the tip itself is painted');
  assert.ok(alphaAt(round, 56, 82) > 128, 'the rounded lobe is wide near the tip');
  assert.equal(alphaAt(sharp, 56, 82), 0, 'the pointed tip is narrow there');
});

test('draw_gradient color fills one flat colour and says so', async () => {
  const b = await board(60, 40);
  const r = await b.call('draw_gradient', { shape: 'rectangle', x: 10, y: 10, width: 30, height: 20, color: '#336699' });
  assert.match(r.content[0].text, /Filled flat #336699 inside rectangle/);
  assert.deepEqual(rgbAt(b, 12, 12), [0x33, 0x66, 0x99]);
  assert.deepEqual(rgbAt(b, 38, 28), [0x33, 0x66, 0x99]);
  assert.equal(alphaAt(b, 50, 30), 0);
  const none = await b.call('draw_gradient', { shape: 'rectangle', x: 0, y: 0, width: 5, height: 5 });
  assert.ok(none.isError);
  assert.match(none.content[0].text, /color \(flat fill\)/);
});

test('stroke shape runs the brush once around the shape and leaves the inside empty', async () => {
  const b = await board(120, 120);
  const r = await b.call('stroke', { shape: 'ellipse', cx: 60, cy: 60, rx: 40, ry: 25, brush: 'pen', size: 3, color: '#102030' });
  assert.match(r.content[0].text, /Drew 1 stroke\(s\) with pen around an ellipse/);
  for (const [x, y] of [[100, 60], [20, 60], [60, 35], [60, 85]]) assert.ok(alphaAt(b, x, y) > 128, `ring at ${x},${y}`);
  assert.equal(alphaAt(b, 60, 60), 0, 'the centre stays empty');
  assert.equal(alphaAt(b, 60, 20), 0, 'a 25px vertical radius, not a circle');

  await b.call('stroke', { shape: 'rounded_rectangle', x: 10, y: 96, width: 60, height: 16, radius: 5, brush: 'pen', size: 2, color: '#102030', outline: '#ff0000', outlineWidth: 1 });
  assert.ok(alphaAt(b, 40, 96) > 128, 'top edge of the rounded rectangle');
  assert.equal(alphaAt(b, 40, 104), 0, 'its inside stays empty');

  const poly = await b.call('stroke', { shape: 'polygon', brush: 'pen' });
  assert.ok(poly.isError);
  assert.match(poly.content[0].text, /points with closed=true/);
});

test('draw_scatter cloud with a shape takes that silhouette instead of filling the canvas', async () => {
  const outline = [[60, 110], [80, 70], [130, 50], [200, 45], [270, 60], [320, 95], [330, 130], [250, 150], [150, 150], [90, 140]];
  const paint = async (seed) => {
    const b = await board(400, 220, '#3f6aab');
    const r = await b.call('draw_scatter', { kind: 'cloud', shape: 'polygon', smooth: true, points: outline, colors: ['#ffffff', '#90b8e0'], seed });
    assert.ok(!r.isError, r.content[0].text);
    assert.match(r.content[0].text, /inside polygon/);
    return b;
  };
  const b = await paint(4);
  const sky = [63, 106, 171];
  assert.notDeepEqual(rgbAt(b, 200, 100), sky, 'the middle of the outline is cloud');
  assert.deepEqual(rgbAt(b, 200, 205), sky, 'nothing far below the outline');
  assert.deepEqual(rgbAt(b, 10, 100), sky, 'nothing far left of it');
  assert.deepEqual(rgbAt(b, 390, 20), sky, 'nothing in the far corner');
  const crown = rgbAt(b, 200, 62), base = rgbAt(b, 200, 140);
  assert.ok(crown[0] > base[0] + 20, `crown ${crown} is lit, base ${base} is shaded`);
  // Puffs bulge past the drawn line, so the edge is not the polygon itself.
  const px = b.canvas.composite();
  let outside = 0;
  for (let x = 100; x <= 300; x += 2) for (let y = 20; y < 48; y++) if (px[(y * 400 + x) * 4] !== sky[0]) outside++;
  assert.ok(outside > 20, `the crown rises above the outline in places (${outside} px)`);
  assert.deepEqual(Array.from((await paint(4)).canvas.composite()), Array.from(px), 'same seed, same cloud');
  assert.notDeepEqual(Array.from((await paint(5)).canvas.composite()), Array.from(px), 'another seed, another cloud');
});

test('view_canvas referenceOnly shows just the reference, with the same grid and crop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'refonly-'));
  try {
    const W = 100, H = 80, ref = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let y = 20; y < 50; y++) for (let x = 20; x < 60; x++) { const o = (y * W + x) * 4; ref[o + 1] = ref[o + 2] = 30; }
    const path = join(dir, 'ref.png');
    writeFileSync(path, encodePNG(W, H, ref));
    const b = await board(100, 80, 'white');
    const view = async (args) => {
      const r = await b.call('view_canvas', { compare: path, scale: 1, ...args });
      return { img: decodePNG(Buffer.from(r.content[0].data, 'base64')), text: r.content.at(-1).text };
    };
    const rgb = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
    const only = await view({ referenceOnly: true });
    assert.equal(only.img.width, 100, 'one picture wide, not two');
    assert.match(only.text, /the reference only/);
    assert.deepEqual(rgb(only.img, 30, 30), [255, 30, 30]);
    const ruled = await view({ referenceOnly: true, grid: 20 });
    assert.notDeepEqual(rgb(ruled.img, 40, 70), [255, 255, 255], 'grid line on the reference');
    const zoom = await view({ referenceOnly: true, crop: { x: 20, y: 20, width: 20, height: 20 }, scale: 2 });
    assert.equal(zoom.img.width, 40);
    assert.deepEqual(rgb(zoom.img, 5, 5), [255, 30, 30], 'the crop is taken from the reference');
    // Looking at the reference is not looking at your own picture.
    b.unseen = 5;
    await b.call('view_canvas', { compare: path, referenceOnly: true });
    assert.equal(b.unseen, 5);
    await b.call('view_canvas', { compare: path });
    assert.equal(b.unseen, 0);
    const alone = await b.call('view_canvas', { referenceOnly: true });
    assert.ok(alone.isError);
    assert.match(alone.content[0].text, /referenceOnly needs compare/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fill pours colour into a line-drawn shape with sharp corners, closes small gaps and warns about a spill', async () => {
  const setup = async () => {
    const b = await board(420, 200, 'white');
    await b.call('add_layer', { name: 'color' });
    await b.call('add_layer', { name: 'lines' });
    // A closed zigzag crown, and a box whose outline stops 12px short of closing.
    await b.call('stroke', { brush: 'pen', size: 3, color: '#221e1c', closed: true, points: [[30, 170], [55, 40], [85, 120], [110, 30], [140, 120], [165, 40], [190, 170]] });
    await b.call('stroke', { brush: 'pen', size: 3, color: '#221e1c', points: [[240, 40], [380, 40], [380, 170], [240, 170], [240, 52]] });
    return b;
  };
  const pour = (b, x, y, extra = {}) => b.call('fill', { x, y, layer: 'color', referenceLayer: 'lines', expand: 2, color: '#4b3d54', ...extra });
  const layerAlpha = (b, x, y) => b.canvas.layers[b.canvas.layerIndex('color')].data[(y * 420 + x) * 4 + 3];

  const b = await setup();
  const crown = await pour(b, 60, 150);
  assert.doesNotMatch(crown.content[0].text, /canvas edges/, 'a closed outline holds the paint');
  assert.equal(layerAlpha(b, 110, 45), 255, 'paint reaches up into the pointed tip');
  assert.equal(layerAlpha(b, 85, 60), 0, 'and stays out of the notch between two tips');
  assert.equal(layerAlpha(b, 10, 100), 0, 'nothing outside the crown');

  const spill = await pour(b, 300, 100);
  assert.match(spill.content[0].text, /reached all four canvas edges/, 'the open box leaks and the reply says so');
  assert.match(spill.content[0].text, /closeGaps=/);
  assert.equal(layerAlpha(b, 410, 10), 255, 'the leak really covered the far corner');

  const c = await setup();
  const held = await pour(c, 300, 100, { closeGaps: 8 });
  assert.match(held.content[0].text, /gaps up to about 16px closed/);
  assert.doesNotMatch(held.content[0].text, /canvas edges/);
  assert.equal(layerAlpha(c, 300, 100), 255, 'the box is filled');
  assert.equal(layerAlpha(c, 377, 167), 255, 'right into its corners');
  assert.equal(layerAlpha(c, 243, 43), 255, 'also the corner beside the opening');
  assert.equal(layerAlpha(c, 410, 10), 0, 'and nothing escaped through the 12px opening');
  assert.equal(layerAlpha(c, 225, 46), 0, 'not even just outside the opening');

  // Gap closing must not cost the sharp tips: the zigzag crown still fills to its points.
  const d = await setup();
  await pour(d, 60, 150, { closeGaps: 8 });
  assert.equal(layerAlpha(d, 110, 45), 255, 'the narrow tip is filled even with wide gap closing');
  assert.equal(layerAlpha(d, 55, 55), 255, 'and the other tips too');
  assert.equal(layerAlpha(d, 10, 100), 0, 'still nothing outside');
});

test('stroke outline with join merges a tuft into the shape it grows from', async () => {
  const paint = async (join) => {
    const b = await board(160, 120);
    await b.call('draw_gradient', { shape: 'rectangle', x: 20, y: 60, width: 120, height: 50, color: '#5fa097' });
    const r = await b.call('stroke', { brush: 'pen', size: 16, color: '#5fa097', outline: '#102030', outlineWidth: 3, join, points: [[80, 90], [80, 30]] });
    assert.ok(!r.isError, r.content[0].text);
    return { b, text: r.content[0].text };
  };
  const ringed = await paint(false), joined = await paint(true);
  assert.match(joined.text, /joined to the paint already there/);
  // Inside the old shape, beside the tuft: plain strokes leave a dark line there, joined ones do not.
  assert.deepEqual(rgbAt(ringed.b, 89, 80), [0x10, 0x20, 0x30], 'without join the tuft is ringed inside the shape');
  assert.deepEqual(rgbAt(joined.b, 89, 80), [0x5f, 0xa0, 0x97], 'with join the shape stays clean');
  // Outside the old shape the tuft keeps its inked edge and its fill.
  assert.deepEqual(rgbAt(joined.b, 89, 40), [0x10, 0x20, 0x30], 'the line is still there above the shape');
  assert.deepEqual(rgbAt(joined.b, 80, 40), [0x5f, 0xa0, 0x97], 'and the tuft is filled');
  assert.equal(joined.b.canvas.layers[joined.b.canvas.active].ops.length, 0, 'the layer is kept as pixels, since the held strokes no longer describe it');
});

test('layer_effect replace redraws a line layer after the part changed', async () => {
  const b = await board(120, 100);
  await b.call('add_layer', { name: 'line' });
  await b.call('add_layer', { name: 'part' });
  await b.call('draw_gradient', { shape: 'rectangle', x: 20, y: 20, width: 80, height: 60, color: '#e2e1ee' });
  await b.call('layer_effect', { layer: 'part', targetLayer: 'line', size: 2, color: '#102030' });
  const lineAlpha = (x, y) => b.canvas.layers[b.canvas.layerIndex('line')].data[(y * 120 + x) * 4 + 3];
  assert.ok(lineAlpha(100, 50) > 128, 'line along the right edge');
  await b.call('erase', { layer: 'part', shape: 'rectangle', x: 60, y: 0, width: 60, height: 100 });
  await b.call('layer_effect', { layer: 'part', targetLayer: 'line', size: 2, color: '#102030' });
  assert.ok(lineAlpha(100, 50) > 128, 'without replace the old line lingers where the part used to end');
  const r = await b.call('layer_effect', { layer: 'part', targetLayer: 'line', size: 2, color: '#102030', replace: true });
  assert.match(r.content[0].text, /replacing what was there/);
  assert.equal(lineAlpha(100, 50), 0, 'with replace the stale line is gone');
  assert.ok(lineAlpha(60, 50) > 128, 'and the new edge is lined');
});
