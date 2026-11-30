#!/usr/bin/env node
// Paints three KakaoTalk-spec animated emoticon samples (360x360, transparent RGBA, 24 frames at 12 fps, < 650 KB WebP)
// through the MCP drawing tools: Mochi Cat ("모찌냥") cheering, hugging a pulsing heart, and nodding off with a sleep bubble.
//   node scripts/emoticon.js                                   # all 3 samples in examples/emoticon/
//   node scripts/emoticon.js --only cheer --out /tmp/emoticon  # rebuild one sample into a custom folder
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DrawingBoard } from '../src/tools.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (m) => process.stderr.write(`[emoticon] ${m}\n`);
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

const SIZE = 360, FPS = Number(opt('--fps', 12)), FRAMES = Number(opt('--frames', 24)), TAU = Math.PI * 2;
const OUT = resolve(opt('--out', join(ROOT, 'examples/emoticon')));
const ONLY = opt('--only', '');
const LOOPS = Number(opt('--loops', 0));

const LINE = [70, 46, 37, 255];
const CREAM = [255, 247, 234, 255];
const SHADE = [245, 224, 198, 255];
const PATCH = [240, 182, 124, 255];
const PINK = [255, 166, 180, 255];
const BLUSH = [255, 136, 158, 255];
const HEART = [255, 77, 109, 255];
const HEART_HI = [255, 185, 200, 255];
const GOLD = [255, 212, 71, 255];
const WHITE = [255, 255, 255, 255];

const rgba = (c, a = 1) => [c[0], c[1], c[2], Math.round(Math.max(0, Math.min(1, a)) * 255)];

/** Rotate local offset (dx, dy) around (cx, cy) by `ang` radians. */
function rot(cx, cy, dx, dy, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

/** Sample a parametric arc around (cx, cy) with radii (rx, ry), rotated by `rotAng`. */
function arcPts(cx, cy, rx, ry, a0, a1, n = 20, rotAng = 0) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return rot(cx, cy, Math.cos(a) * rx, Math.sin(a) * ry, rotAng);
  });
}

/** Closed tilted ellipse polygon. */
const ovalPts = (cx, cy, rx, ry, rotAng = 0, n = 32) => arcPts(cx, cy, rx, ry, 0, TAU, n, rotAng);

/** Smooth plump heart polygon centered at (cx, cy) with half-width `r` and tilt `rotAng`. */
function heartPts(cx, cy, r, rotAng = 0, n = 44) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * TAU;
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    return rot(cx, cy, (x / 16) * r, (y / 16) * r, rotAng);
  });
}

/** Rounded triangle cat ear polygon attached to head center (hx, hy). */
function earPts(hx, hy, side, rx, ry, headTilt, flop = 0, pad = 0) {
  const baseAng = side < 0 ? -Math.PI * 0.72 : -Math.PI * 0.28;
  const spread = 0.28;
  const a0 = baseAng - spread, a1 = baseAng + spread, mid = baseAng + flop * 0.18;
  const p0 = rot(hx, hy, Math.cos(a0) * (rx * 0.88), Math.sin(a0) * (ry * 0.88), headTilt);
  const p2 = rot(hx, hy, Math.cos(a1) * (rx * 0.88), Math.sin(a1) * (ry * 0.88), headTilt);
  const tipR = 1.36 + pad / Math.max(20, rx);
  const tip = rot(hx, hy, Math.cos(mid) * (rx * tipR), Math.sin(mid) * (ry * (tipR + 0.06)), headTilt);
  const pts = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps, v = 1 - u;
    const c1 = [p0[0] * 0.35 + tip[0] * 0.65, p0[1] * 0.35 + tip[1] * 0.65];
    pts.push([v * v * p0[0] + 2 * v * u * c1[0] + u * u * tip[0], v * v * p0[1] + 2 * v * u * c1[1] + u * u * tip[1]]);
  }
  for (let i = 1; i <= steps; i++) {
    const u = i / steps, v = 1 - u;
    const c2 = [tip[0] * 0.65 + p2[0] * 0.35, tip[1] * 0.65 + p2[1] * 0.35];
    pts.push([v * v * tip[0] + 2 * v * u * c2[0] + u * u * p2[0], v * v * tip[1] + 2 * v * u * c2[1] + u * u * p2[1]]);
  }
  return pts;
}

/** Four-pointed sparkle polygon. */
function starPts(cx, cy, r, inner = r * 0.34, rotAng = 0) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const a = rotAng + (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : inner;
    pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  return pts;
}

function createPainter() {
  const recorder = { frame() {}, call() {}, reset() {}, frames: [] };
  const board = new DrawingBoard({ recorder, log: (m) => { if (/failed/.test(m)) log(m); } });
  const call = async (name, args = {}) => {
    const r = await board.call(name, args);
    if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
    return r.content.at(-1).text;
  };
  const brush = (b, o = {}) => call('select_brush', { brush: b, ...o });
  const color = (c) => call('select_color', { color: c });
  const layer = (l) => call('select_layer', { layer: l });

  async function initFrameLayers() {
    // Background layer acts as the white KakaoTalk sticker border layer.
    await call('set_layer', { name: 'sticker' });
    await call('add_layer', { name: 'body' });
    await call('add_layer', { name: 'face' });
    await call('add_layer', { name: 'fx' });
  }

  /** Fill an enclosed contour with a soft paint wash + brush outline, plus white outer sticker halo on `sticker`. */
  async function paintRegion(pts, fillCol, targetLayer) {
    await call('draw_gradient', { type: 'linear', from: fillCol, to: fillCol, shape: 'polygon', points: pts, layer: targetLayer });
  }

  /** Draw a polygon with a white outer sticker halo on `sticker`, plus fill and cocoa outline on `targetLayer`. */
  async function stickerPoly(pts, fillCol, { targetLayer = 'body', lineSize = 5.5, halo = 15, outline = true } = {}) {
    await paintRegion(pts, WHITE, 'sticker');
    await call('stroke', { points: [...pts, pts[0]], brush: 'pen', size: lineSize + halo, hardness: 0.95, opacity: 1, color: WHITE, layer: 'sticker' });

    await paintRegion(pts, fillCol, targetLayer);
    if (outline) {
      await call('stroke', { points: [...pts, pts[0]], brush: 'pen', size: lineSize, hardness: 0.92, opacity: 1, color: LINE, layer: targetLayer });
    }
  }

  /** Draw open stroke(s) with a white sticker backing on `sticker` and colored stroke on `targetLayer`. */
  async function stickerStrokes(strokes, col, { targetLayer = 'fx', size = 5.5, halo = 13, opacity = 1 } = {}) {
    if (!strokes.length || opacity <= 0.02) return;
    await layer('sticker');
    await color(rgba(WHITE, Math.min(1, opacity * 1.15)));
    await brush('pen', { size: size + halo, hardness: 0.95, opacity: Math.min(1, opacity * 1.15) });
    await call('stroke', { strokes });

    await layer(targetLayer);
    await color(rgba(col, opacity));
    await brush('pen', { size, hardness: 0.92, opacity });
    await call('stroke', { strokes });
  }

  /** Draw Mochi Cat's chubby body, tail, ears, head, tabby stripes, and rosy cheeks. */
  async function drawMochiBase({ bx, by, brx, bry, hx, hy, hrx, hry, tilt = 0, earFlop = 0, tailPts, shadowY = 314, shadowRx = 72, shadowAlpha = 0.2 }) {
    // Soft translucent ground shadow (keeps alpha smooth for light/dark chatrooms).
    await call('draw_gradient', {
      type: 'radial', cx: bx, cy: shadowY, r: shadowRx,
      from: rgba([90, 75, 85], shadowAlpha), to: rgba([90, 75, 85], shadowAlpha),
      shape: 'ellipse', rx: shadowRx, ry: Math.max(8, shadowRx * 0.2), layer: 'sticker',
    });

    // Wagging tail behind body: white sticker halo -> cocoa line -> caramel core.
    if (tailPts) {
      await layer('sticker');
      await color(WHITE);
      await brush('pen', { size: 34, hardness: 0.95 });
      await call('stroke', { points: tailPts });
      await layer('body');
      await color(LINE);
      await brush('pen', { size: 22, hardness: 0.92 });
      await call('stroke', { points: tailPts });
      await color(PATCH);
      await brush('pen', { size: 13, hardness: 0.92 });
      await call('stroke', { points: tailPts });
    }

    // Chubby body + feet bumps.
    const footL = ovalPts(bx - brx * 0.48, by + bry * 0.78, 22, 13, -0.15, 20);
    const footR = ovalPts(bx + brx * 0.48, by + bry * 0.78, 22, 13, 0.15, 20);
    await stickerPoly(footL, CREAM);
    await stickerPoly(footR, CREAM);
    await stickerPoly(ovalPts(bx, by, brx, bry, tilt * 0.4, 36), CREAM);

    // Soft belly highlight & lower warm shading inside body.
    await layer('body');
    await color(SHADE);
    await brush('brush', { size: 26, hardness: 0.2, opacity: 0.55 });
    await call('stroke', { points: arcPts(bx, by + bry * 0.12, brx * 0.68, bry * 0.66, 0.35, Math.PI - 0.35, 16, tilt * 0.4) });

    // Ears + pink inner ears.
    const earL = earPts(hx, hy, -1, hrx, hry, tilt, -earFlop);
    const earR = earPts(hx, hy, 1, hrx, hry, tilt, earFlop);
    await stickerPoly(earL, CREAM);
    await stickerPoly(earR, CREAM);
    await layer('body');
    await color(PINK);
    for (const s of [-1, 1]) {
      const inner = earPts(hx, hy + 5, s, hrx * 0.78, hry * 0.76, tilt, s * earFlop * 0.8).map(([x, y]) => [hx * 0.22 + x * 0.78, hy * 0.22 + y * 0.78]);
      await paintRegion(inner, PINK, 'body');
    }

    // Plump mochi head overlapping body neck seamlessly.
    const headPoly = ovalPts(hx, hy, hrx, hry, tilt, 40);
    await stickerPoly(headPoly, CREAM);
    // Erase neck seam inside head with cream fill so head & torso look smoothly connected.
    await paintRegion(ovalPts(hx, hy + hry * 0.22, hrx * 0.86, hry * 0.74, tilt, 28), CREAM, 'body');
    await layer('body');

    // Cute caramel forehead tabby stripes.
    await color(PATCH);
    await brush('pen', { size: 7, hardness: 0.85, taper: 0.4 });
    const stripes = [-0.24, 0, 0.24].map(( dx ) => [
      rot(hx, hy, dx * hrx, -hry * 0.92, tilt),
      rot(hx, hy, dx * hrx * 0.92, -hry * 0.7, tilt),
    ]);
    await call('stroke', { strokes: stripes });

    // Re-trace top crown arc so tabby stripes sit neatly under the head outline.
    await color(LINE);
    await brush('pen', { size: 5.5, hardness: 0.92 });
    await call('stroke', { points: arcPts(hx, hy, hrx, hry, -Math.PI * 0.72, -Math.PI * 0.28, 16, tilt) });

    // Rosy cheeks + tiny white gloss dots on `face`.
    await layer('face');
    const cL = rot(hx, hy, -hrx * 0.56, hry * 0.16, tilt);
    const cR = rot(hx, hy, hrx * 0.56, hry * 0.16, tilt);
    await color(BLUSH);
    await brush('brush', { size: 30, hardness: 0.15, opacity: 0.72 });
    await call('stroke', { strokes: [[cL], [cR]] });
    await color(WHITE);
    await brush('pen', { size: 4.5, hardness: 0.9, opacity: 0.85 });
    await call('stroke', { strokes: [[[cL[0] - 4, cL[1] - 3]], [[cR[0] + 4, cR[1] - 3]]] });
  }

  return { board, call, brush, color, layer, paintRegion, initFrameLayers, stickerPoly, stickerStrokes, drawMochiBase };
}

/** Sample 1: Joyful cheering jump ("신남 / 만세!") */
async function paintCheer(p, t) {
  const { call, brush, color, layer, stickerPoly, stickerStrokes, drawMochiBase } = p;
  const bounce = Math.sin(TAU * 2 * t); // 2 energetic jumps per 2s loop
  const lift = Math.max(0, bounce) * 26 - Math.max(0, -bounce) * 7;
  const stretch = 1 + 0.075 * bounce, squash = 1 - 0.065 * bounce;
  const sway = Math.sin(TAU * t) * 0.05;

  const bx = 180 + Math.sin(TAU * t) * 5;
  const by = 248 - lift;
  const brx = 68 * squash, bry = 54 * stretch;
  const hx = bx + Math.sin(TAU * t) * 4;
  const hy = by - 74 * stretch;
  const hrx = 84 * squash, hry = 67 * stretch;
  const earFlop = Math.sin(TAU * 2 * t - 0.65) * 0.8;

  const wag = Math.sin(TAU * 2 * t + 0.4) * 22;
  const tailPts = Array.from({ length: 12 }, (_, i) => {
    const u = i / 11;
    return [bx + brx * 0.72 + u * 34 + Math.sin(u * 2.4) * 6, by + 22 - u * 44 + wag * u];
  });

  await drawMochiBase({
    bx, by, brx, bry, hx, hy, hrx, hry,
    tilt: sway, earFlop, tailPts,
    shadowY: 324, shadowRx: 72 - lift * 0.75, shadowAlpha: 0.22 - lift * 0.003,
  });

  // Cheering raised arms ("만세!") waving joyfully high beside the head without covering the rosy cheeks.
  const waveL = Math.sin(TAU * 2 * t + 0.3) * 0.24;
  const waveR = -Math.sin(TAU * 2 * t - 0.2) * 0.24;
  for (const [side, wv] of [[-1, waveL], [1, waveR]]) {
    const px = bx + side * (brx * 1.12), py = by - 58 - Math.max(0, bounce) * 6;
    const ang = side * (-0.52 + wv);
    const paw = ovalPts(px, py, 18, 28, ang, 24);
    await stickerPoly(paw, CREAM, { targetLayer: 'body', halo: 13 });
    await layer('body');
    await color(PINK);
    const padCenter = rot(px, py, 0, -6, ang);
    await brush('pen', { size: 8.5, hardness: 0.85 });
    await call('stroke', { points: [padCenter] });
    for (const dx of [-5.5, 0, 5.5]) {
      const bean = rot(px, py, dx, -15, ang);
      await brush('pen', { size: 4, hardness: 0.85 });
      await call('stroke', { points: [bean] });
    }
  }

  // Happy arched `^ ^` eyes + open laughing cat mouth with pink tongue.
  await layer('face');
  await color(LINE);
  await brush('pen', { size: 6, hardness: 0.92, taper: 0.25 });
  const eyeL = arcPts(hx - 31, hy + 2, 15, 12, Math.PI * 1.12, Math.PI * 1.88, 14, sway);
  const eyeR = arcPts(hx + 31, hy + 2, 15, 12, Math.PI * 1.12, Math.PI * 1.88, 14, sway);
  await call('stroke', { strokes: [eyeL, eyeR] });

  // Open happy mouth + pink tongue + `ω` upper lip.
  const mx = hx, my = hy + 20;
  const mouthPts = [
    ...arcPts(mx, my, 16, 17, 0, Math.PI, 16, sway),
    rot(mx, my, -16, 0, sway),
  ];
  await p.paintRegion(mouthPts, [168, 56, 75, 255], 'face');
  await p.paintRegion(arcPts(mx, my + 8, 11, 8, Math.PI, TAU, 12, sway).concat(arcPts(mx, my + 5, 12, 11, 0.15, Math.PI - 0.15, 12, sway)), PINK, 'face');
  await color(LINE);
  await brush('pen', { size: 4.8, hardness: 0.92 });
  const lipL = arcPts(mx - 8, my - 2, 8, 5, 0, Math.PI, 10, sway);
  const lipR = arcPts(mx + 8, my - 2, 8, 5, 0, Math.PI, 10, sway);
  await call('stroke', { strokes: [lipL, lipR, arcPts(mx, my, 16, 17, 0.08, Math.PI - 0.08, 14, sway)] });

  // Celebratory sparkles & floating hearts on `fx` with seamless `sin(PI * u)` lifecycle.
  const sparkles = [
    { x0: 50, y0: 108, dy: -26, r: 16, off: 0.05 },
    { x0: 310, y0: 102, dy: -28, r: 17, off: 0.55 },
    { x0: 46, y0: 232, dy: -20, r: 13, off: 0.33 },
  ];
  for (const sp of sparkles) {
    const u = (2 * t + sp.off) % 1;
    const env = Math.sin(Math.PI * u);
    if (env > 0.12) {
      const poly = starPts(sp.x0, sp.y0 + sp.dy * u, sp.r * (0.45 + 0.65 * env), sp.r * 0.22 * env, u * 0.7);
      await stickerPoly(poly, GOLD, { targetLayer: 'fx', lineSize: 3.8, halo: 10 });
    }
  }
  // Popping mini heart above head + joy rays.
  const hu = (t + 0.25) % 1, henv = Math.sin(Math.PI * hu);
  if (henv > 0.14) {
    const hp = heartPts(292 + Math.sin(TAU * hu) * 8, 198 - 34 * hu, 14 * (0.5 + 0.6 * henv), 0.18);
    await stickerPoly(hp, HEART, { targetLayer: 'fx', lineSize: 3.8, halo: 10 });
  }
  const rayPulse = 0.5 + 0.5 * Math.sin(TAU * 2 * t);
  const rays = [-0.65, 0, 0.65].map((a) => {
    const base = -Math.PI / 2 + a * 0.52;
    const r0 = 88 + rayPulse * 4, r1 = r0 + 10 + rayPulse * 5;
    return [[hx + Math.cos(base) * r0, hy - 4 + Math.sin(base) * r0], [hx + Math.cos(base) * r1, hy - 4 + Math.sin(base) * r1]];
  });
  await stickerStrokes(rays, [255, 150, 70], { targetLayer: 'fx', size: 5.5, halo: 11 });
}

/** Sample 2: Sending Big Pulsing Heart ("사랑해 / 하트 뿅뿅") */
async function paintHeart(p, t) {
  const { call, brush, color, layer, stickerPoly, drawMochiBase } = p;
  const sway = Math.sin(TAU * t);
  const beat = Math.sin(TAU * 2 * t) + 0.3 * Math.sin(TAU * 4 * t); // lub-dub heartbeat
  const tilt = sway * 0.08;

  const bx = 180 + sway * 10, by = 240 + Math.abs(sway) * 3;
  const brx = 70, bry = 56;
  const hx = 180 + sway * 15, hy = 154 + Math.cos(TAU * 2 * t) * 3;
  const hrx = 85, hry = 69;
  const earFlop = Math.sin(TAU * 2 * t - 0.5) * 0.55;

  const tailPts = Array.from({ length: 12 }, (_, i) => {
    const u = i / 11;
    return [bx - brx * 0.74 - u * 30, by + 20 - u * 42 + Math.sin(TAU * t + u * 2) * 14];
  });

  await drawMochiBase({
    bx, by, brx, bry, hx, hy, hrx, hry,
    tilt, earFlop, tailPts,
    shadowY: 316, shadowRx: 74, shadowAlpha: 0.2,
  });

  // Big glossy sparkling eyes with twin star highlights!
  await layer('face');
  for (const side of [-1, 1]) {
    const ex = hx + side * 31, ey = hy + 3;
    const eyePos = rot(hx, hy, side * 31, 3, tilt);
    await call('draw_gradient', { type: 'radial', cx: eyePos[0], cy: eyePos[1], r: 13, from: LINE, to: LINE, shape: 'ellipse', rx: 11.5, ry: 13, layer: 'face' });
    const glintMain = [eyePos[0] - 3.5, eyePos[1] - 4 + Math.sin(TAU * 2 * t) * 1];
    const glintSub = [eyePos[0] + 4, eyePos[1] + 4.5];
    await call('stroke', { points: [glintMain], brush: 'pen', size: 9, color: WHITE, layer: 'face' });
    await call('stroke', { points: [glintSub], brush: 'pen', size: 4.6, color: WHITE, layer: 'face' });
    void ex; void ey;
  }

  // Cute `ω` smiling cat mouth & berry nose.
  const nose = rot(hx, hy, 0, 13, tilt);
  await call('draw_gradient', { type: 'radial', cx: nose[0], cy: nose[1], r: 5, from: [217, 107, 120, 255], to: [217, 107, 120, 255], shape: 'ellipse', rx: 5, ry: 3.8, layer: 'face' });
  await color(LINE);
  await brush('pen', { size: 4.6, hardness: 0.92 });
  await call('stroke', {
    strokes: [
      arcPts(nose[0] - 7, nose[1] + 3, 7, 6, 0.1, Math.PI - 0.05, 10, tilt),
      arcPts(nose[0] + 7, nose[1] + 3, 7, 6, 0.05, Math.PI - 0.1, 10, tilt),
    ],
  });

  // Big pulsing ruby-pink heart held at the chest, plus stubby paws hugging its sides!
  const hr = 48 * (1 + 0.11 * beat);
  const hcx = bx + sway * 4, hcy = by - 2 - beat * 3;
  const bigHeart = heartPts(hcx, hcy, hr, sway * 0.06, 48);
  await stickerPoly(bigHeart, HEART, { targetLayer: 'fx', lineSize: 5.5, halo: 14 });

  // Soft glossy highlight inside the big heart.
  await layer('fx');
  await color(HEART_HI);
  await brush('pen', { size: 8, hardness: 0.85, taper: 0.5, opacity: 0.9 });
  await call('stroke', { points: arcPts(hcx - hr * 0.36, hcy - hr * 0.24, hr * 0.22, hr * 0.2, Math.PI * 1.08, Math.PI * 1.72, 10, sway * 0.06) });

  // Two cute cream paws hugging the left and right edges of the big heart!
  for (const side of [-1, 1]) {
    const px = hcx + side * (hr * 0.78), py = hcy + 6;
    await stickerPoly(ovalPts(px, py, 20, 15, side * 0.28, 22), CREAM, { targetLayer: 'fx', lineSize: 5, halo: 10 });
  }

  // Three floating mini hearts rising around Mochi Cat on seamless conveyor phases.
  const floaters = [
    { x: 64, y: 156, dx: -12, dy: -66, r: 17, tilt: -0.22, off: 0.0 },
    { x: 298, y: 148, dx: 12, dy: -68, r: 18, tilt: 0.24, off: 0.36 },
    { x: 266, y: 78, dx: 8, dy: -42, r: 14, tilt: 0.14, off: 0.7 },
  ];
  for (const fl of floaters) {
    const u = (t + fl.off) % 1;
    const env = Math.sin(Math.PI * u);
    if (env > 0.14) {
      const fx = fl.x + fl.dx * u + Math.sin(TAU * u) * 6;
      const fy = fl.y + fl.dy * u;
      const poly = heartPts(fx, fy, fl.r * (0.45 + 0.65 * env), fl.tilt);
      await stickerPoly(poly, HEART, { targetLayer: 'fx', lineSize: 3.8, halo: 10 });
    }
  }
}

/** Sample 3: Cozy Sleepy Nodding & Bubble + Zzz ("졸려 / 잘자요") */
async function paintSleepy(p, t) {
  const { call, brush, color, layer, stickerPoly, stickerStrokes, drawMochiBase } = p;
  const breath = Math.cos(TAU * t); // slow peaceful 2-second breath cycle
  const nod = Math.sin(TAU * t);

  // Soft pastel lavender pillow underneath Mochi Cat!
  const pillow = ovalPts(180, 276, 118, 42, 0, 40);
  await stickerPoly(pillow, [212, 200, 248, 255], { targetLayer: 'body', lineSize: 5.5, halo: 15 });
  await layer('body');
  await color([188, 172, 238, 255]);
  await brush('brush', { size: 22, hardness: 0.25, opacity: 0.6 });
  await call('stroke', { points: arcPts(180, 282, 96, 26, 0.2, Math.PI - 0.2, 16) });

  const bx = 176, by = 236 + breath * 3;
  const brx = 76 * (1 + 0.035 * breath), bry = 50 * (1 - 0.035 * breath);
  const hx = 166 + nod * 3, hy = 178 + nod * 7;
  const hrx = 84, hry = 66;
  const tilt = -0.06 + nod * 0.045;

  // Curled tail resting cosily on the right side of the cushion.
  const tailPts = Array.from({ length: 12 }, (_, i) => {
    const u = i / 11;
    return [bx + 54 + Math.sin(u * Math.PI) * 28, by + 22 + u * 12 + Math.sin(TAU * t + u) * 3];
  });

  await drawMochiBase({
    bx, by, brx, bry, hx, hy, hrx, hry,
    tilt, earFlop: 0.2 + nod * 0.25, tailPts,
    shadowY: 316, shadowRx: 112, shadowAlpha: 0.18,
  });

  // Front paws tucked together under the chin on the pillow.
  await stickerPoly(ovalPts(hx - 24, hy + 58, 21, 13, 0.1, 20), CREAM, { targetLayer: 'body', lineSize: 5, halo: 10 });
  await stickerPoly(ovalPts(hx + 18, hy + 59, 21, 13, -0.1, 20), CREAM, { targetLayer: 'body', lineSize: 5, halo: 10 });

  // Peaceful closed `︶ ︶` sleepy eyes & tiny relaxed `ㅅ` mouth.
  await layer('face');
  await color(LINE);
  await brush('pen', { size: 5.5, hardness: 0.92, taper: 0.25 });
  const eyeL = arcPts(hx - 30, hy + 4, 15, 8, 0.12, Math.PI - 0.12, 14, tilt);
  const eyeR = arcPts(hx + 30, hy + 4, 15, 8, 0.12, Math.PI - 0.12, 14, tilt);
  await call('stroke', { strokes: [eyeL, eyeR] });

  const nose = rot(hx, hy, 0, 17, tilt);
  await call('draw_gradient', { type: 'radial', cx: nose[0], cy: nose[1], r: 5, from: [217, 107, 120, 255], to: [217, 107, 120, 255], shape: 'ellipse', rx: 4.5, ry: 3.4, layer: 'face' });
  await color(LINE);
  await brush('pen', { size: 4.4, hardness: 0.92 });
  await call('stroke', {
    strokes: [
      [nose, rot(hx, hy, -6, 24, tilt)],
      [nose, rot(hx, hy, 6, 24, tilt)],
    ],
  });

  // Expanding & shrinking translucent sky-blue sleep bubble attached near the nose!
  const bubbleScale = 0.5 - 0.5 * breath; // 0 -> 1 -> 0 smoothly over the breath
  const br = 13 + 13 * bubbleScale;
  const bcx = nose[0] + 12 + br * 0.78, bcy = nose[1] - 4 - br * 0.42;
  const bPoly = ovalPts(bcx, bcy, br, br * 0.94, 0, 28);
  await p.paintRegion(bPoly, WHITE, 'sticker');
  await call('stroke', { points: [...bPoly, bPoly[0]], brush: 'pen', size: 14, hardness: 0.95, color: WHITE, layer: 'sticker' });

  await p.paintRegion(bPoly, [188, 232, 255, 225], 'fx');
  await layer('fx');
  await color([78, 134, 192, 255]);
  await brush('pen', { size: 4.2, hardness: 0.92 });
  await call('stroke', { points: [...bPoly, bPoly[0]] });
  await color(WHITE);
  await brush('pen', { size: 5, hardness: 0.9 });
  await call('stroke', { points: arcPts(bcx - br * 0.25, bcy - br * 0.25, br * 0.36, br * 0.32, Math.PI * 1.05, Math.PI * 1.65, 8) });

  // Floating comic `Z` letters drifting upward on a 3-slot conveyor, scaling in and out cleanly with crisp white sticker borders!
  for (let k = 0; k < 3; k++) {
    const u = (t + k / 3) % 1;
    const env = Math.sin(Math.PI * u);
    if (env <= 0.18) continue;
    const zx = 250 + u * 46 + Math.sin(TAU * u) * 7;
    const zy = 128 - u * 76;
    const zs = (7 + 9 * u) * env;
    const zPath = [
      [zx - zs, zy - zs * 0.85],
      [zx + zs, zy - zs * 0.85],
      [zx - zs, zy + zs * 0.85],
      [zx + zs, zy + zs * 0.85],
    ];
    await stickerStrokes([zPath], [88, 105, 225], {
      targetLayer: 'fx',
      size: Math.max(3.2, 5.2 * env),
      halo: Math.max(8, 11 * env),
      opacity: 1,
    });
  }
}

export const SAMPLES = [
  { id: '01-cheer', key: 'cheer', title: '신남 응원 (Cheer)', subject: 'KakaoTalk emoticon: Mochi Cat cheering joyfully', paint: paintCheer },
  { id: '02-heart', key: 'heart', title: '하트 뿅뿅 (Heart)', subject: 'KakaoTalk emoticon: Mochi Cat hugging a pulsing heart', paint: paintHeart },
  { id: '03-sleepy', key: 'sleepy', title: '쿨쿨 잘자요 (Sleepy)', subject: 'KakaoTalk emoticon: Mochi Cat nodding off with a sleep bubble', paint: paintSleepy },
];

async function renderSample(sample, outDir) {
  const started = Date.now();
  const p = createPainter();
  await p.call('new_animation', {
    width: SIZE,
    height: SIZE,
    frames: FRAMES,
    fps: FPS,
    subject: sample.subject,
    background: 'transparent',
  });
  for (let f = 1; f <= FRAMES; f++) {
    if (f > 1) await p.call('select_frame', { frame: f });
    await p.initFrameLayers();
    await sample.paint(p, (f - 1) / FRAMES);
  }
  const webpPath = join(outDir, `${sample.id}.webp`);
  const apngPath = join(outDir, `${sample.id}.png`);
  await p.call('save_animation', { path: webpPath, loops: LOOPS, quality: 90 });
  await p.call('save_animation', { path: apngPath, loops: LOOPS });
  const webpKB = (statSync(webpPath).size / 1024).toFixed(1);
  const apngKB = (statSync(apngPath).size / 1024).toFixed(1);
  log(`${sample.id}: ${SIZE}x${SIZE}, ${FRAMES}f @ ${FPS}fps -> ${webpKB} KB WebP, ${apngKB} KB APNG in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true });
  const chosen = ONLY ? SAMPLES.filter((s) => s.id === ONLY || s.key === ONLY) : SAMPLES;
  if (!chosen.length) {
    throw new Error(`Unknown --only "${ONLY}". Choose one of: ${SAMPLES.map((s) => s.key).join(', ')}`);
  }
  for (const sample of chosen) {
    await renderSample(sample, OUT);
  }
}
