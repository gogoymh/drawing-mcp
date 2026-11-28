import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Canvas, BRUSHES } from '../src/canvas.js';

const BLACK = [0, 0, 0, 255];
const at = (cv, x, y) => Array.from(cv.data.subarray((y * cv.width + x) * 4, (y * cv.width + x) * 4 + 4));
const alpha = (cv, x, y) => cv.data[(y * cv.width + x) * 4 + 3];
/** Painted pixels down column x. */
const thickness = (cv, x) => { let n = 0; for (let y = 0; y < cv.height; y++) if (alpha(cv, x, y) > 128) n++; return n; };
/** Painted/empty switches along row y. */
const breaks = (cv, y, x0, x1) => { let n = 0, prev = false; for (let x = x0; x < x1; x++) { const on = alpha(cv, x, y) > 64; if (on !== prev) n++; prev = on; } return n; };
const line = (brush, w = 120, h = 50, color = BLACK) => { const cv = new Canvas(w, h); cv.stroke([[10, h / 2], [w - 10, h / 2]], brush, color); return cv; };

test('the 11 new non-eraser brushes exist', () => {
  for (const k of ['ink', 'dashed', 'dotted', 'oil', 'dry_brush', 'splatter', 'sparkle', 'neon', 'rainbow', 'smudge', 'blur']) assert.ok(BRUSHES[k], k);
});

test('ink swells in the middle and thins to points at both ends', () => {
  const cv = line({ ...BRUSHES.ink, size: 12 });
  const mid = thickness(cv, 60), start = thickness(cv, 13), end = thickness(cv, 107);
  assert.ok(mid >= 11, `middle ${mid}px`);
  assert.ok(start * 2 <= mid && end * 2 <= mid, `ends ${start}/${end}px vs middle ${mid}px`);
});

test('dashed and dotted lines break into pieces; dots are round', () => {
  const dashed = line(BRUSHES.dashed), dotted = line(BRUSHES.dotted);
  assert.ok(breaks(dashed, 25, 0, 120) >= 10, `dashed breaks ${breaks(dashed, 25, 0, 120)}`);
  assert.ok(breaks(dotted, 25, 0, 120) >= 14, `dotted breaks ${breaks(dotted, 25, 0, 120)}`);
  const pen = line(BRUSHES.pen);
  assert.equal(breaks(pen, 25, 0, 120), 2, 'a pen line is one piece');
  // The first dot is centered on the start point: as tall as it is wide.
  assert.ok(thickness(dotted, 10) >= 4, `dot height ${thickness(dotted, 10)}`);
});

test('oil shows bristle streaks across the stroke; dry brush breaks up, more toward the end', () => {
  const oil = line({ ...BRUSHES.oil, size: 20 });
  const col = Array.from({ length: 16 }, (_, k) => alpha(oil, 60, 17 + k));
  assert.ok(Math.max(...col) - Math.min(...col) >= 60, `oil alpha across: ${col}`);
  const dry = line({ ...BRUSHES.dry_brush, size: 20 }, 220);
  const gaps = (x0, x1) => { let e = 0, n = 0; for (let x = x0; x < x1; x++) for (let y = 19; y <= 31; y++) { n++; if (alpha(dry, x, y) === 0) e++; } return e / n; };
  const early = gaps(20, 70), late = gaps(150, 200);
  assert.ok(late >= 0.15, `dry brush gaps near the end ${late}`);
  assert.ok(late > early, `gaps grow toward the end: ${early} -> ${late}`);
});

test('splatter flings droplets beyond the path; sparkle stamps four-pointed stars', () => {
  const cv = new Canvas(160, 80);
  cv.stroke([[20, 40], [140, 40]], BRUSHES.splatter, BLACK);
  let far = 0, painted = 0;
  for (let y = 0; y < 80; y++) for (let x = 0; x < 160; x++) if (alpha(cv, x, y) > 128) { painted++; if (Math.abs(y + 0.5 - 40) > BRUSHES.splatter.size) far++; }
  assert.ok(far >= 10, `droplets off the path: ${far}`);
  assert.ok(painted < 120 * BRUSHES.splatter.size * 0.8, `splatter is broken up, not a solid line: ${painted}px`);
  const star = new Canvas(40, 40);
  star.stroke([[20.5, 20.5]], { ...BRUSHES.sparkle, size: 30, scatter: 0, sizeJitter: 0 }, BLACK);
  assert.ok(alpha(star, 20 + 10, 20) > 200 && alpha(star, 20, 20 - 11) > 200, 'star arms reach out along the axes');
  assert.equal(alpha(star, 20 + 7, 20 + 7), 0, 'the diagonal between arms stays empty');
});

test('neon has a white-hot core inside a fading colored glow', () => {
  const cv = new Canvas(100, 50, [0, 0, 0, 255]);
  cv.stroke([[10, 25], [90, 25]], BRUSHES.neon, [0, 120, 255, 255]);
  const core = at(cv, 50, 25), halo = at(cv, 50, 25 + 5), off = at(cv, 50, 2);
  assert.ok(core[0] > 150 && core[1] > 200 && core[2] === 255, `core is near white: ${core}`);
  assert.ok(halo[2] > 20 && halo[2] < core[2] - 60 && halo[0] < 20, `glow is dimmer blue: ${halo}`);
  assert.deepEqual(off, [0, 0, 0, 255], 'glow fades out');
});

test('rainbow paints six color bands across the stroke, whatever color is selected', () => {
  const cv = line({ ...BRUSHES.rainbow, size: 24 }, 120, 50, [0, 0, 0, 255]);
  const seen = new Set();
  for (let y = 0; y < 50; y++) { const p = at(cv, 60, y); if (p[3] === 255) seen.add(p.slice(0, 3).join(',')); }
  assert.ok(seen.size >= 6, `bands: ${[...seen].join(' | ')}`);
  assert.ok(![...seen].includes('0,0,0'), 'not the selected black');
});

test('smudge drags paint along the stroke and blur softens edges; both leave pixels away from the stroke alone', () => {
  const twoTone = () => { const cv = new Canvas(80, 40); for (let y = 0; y < 40; y++) for (let x = 0; x < 80; x++) cv.data.set(x < 40 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * 80 + x) * 4); return cv; };
  const sm = twoTone();
  sm.stroke([[20, 20], [60, 20]], BRUSHES.smudge, BLACK);
  const dragged = at(sm, 44, 20);
  assert.ok(dragged[0] > 60 && dragged[2] > 60, `red dragged into blue: ${dragged}`);
  assert.deepEqual(at(sm, 44, 2), [0, 0, 255, 255]);
  const bl = twoTone();
  bl.stroke([[40, 5], [40, 35]], BRUSHES.blur, BLACK);
  const l = at(bl, 38, 20), r = at(bl, 41, 20);
  assert.ok(l[2] > 30 && r[0] > 30, `edge is softened: ${l} / ${r}`);
  assert.deepEqual(at(bl, 10, 20), [255, 0, 0, 255]);
  assert.ok(at(bl, 40, 20).every((v, i) => i === 3 ? v === 255 : true), 'blur keeps the layer opaque');
});
