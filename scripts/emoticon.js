#!/usr/bin/env node
// Paints three animated sticker samples (360x360, transparent RGBA, 24 frames at 12 fps, <= 650 KB WebP)
// through the MCP drawing tools: Cozy Capybara ("Capy") cheering with a bouncing yuzu, hugging a pulsing heart,
// and relaxing in a hot spring with a sleep bubble.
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

// Cozy Capybara illustration palette
const LINE = '#432818';
const FUR_TOP = '#ce935a';
const FUR_BOT = '#a66938';
const BELLY = '#eed4b4';
const SNOUT_TOP = '#995c2e';
const SNOUT_BOT = '#7c4520';
const EAR_IN = '#dfa080';
const BLUSH = '#f28482';
const YUZU_TOP = '#ffc300';
const YUZU_BOT = '#f77f00';
const LEAF = '#40916c';
const HEART_TOP = '#ff6b8b';
const HEART_BOT = '#d62839';
const GOLD = '#ffd166';
const CORAL = '#ff8fab';
const WATER_TOP = '#90e0ef';
const WATER_BOT = '#48cae4';
const WATER_LINE = '#caf0f8';
const TOWEL = '#fffdf8';
const TOWEL_SHADE = '#e6ddd0';
const WHITE = '#ffffff';

function rot(cx, cy, dx, dy, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

function arcPts(cx, cy, rx, ry, a0, a1, n = 20, rotAng = 0) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return rot(cx, cy, Math.cos(a) * rx, Math.sin(a) * ry, rotAng);
  });
}

const ovalPts = (cx, cy, rx, ry, rotAng = 0, n = 32) => arcPts(cx, cy, rx, ry, 0, TAU, n, rotAng);

/** Chunky rounded-trapezoid capybara head silhouette centered at (cx, cy). */
function capyHeadPts(cx, cy, rx, ry, rotAng = 0, n = 36) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    // Slightly flatter crown, fuller lower cheeks (distinctive capybara silhouette!)
    const widen = sa > 0 ? 1 + 0.08 * sa : 1 - 0.04 * (-sa);
    const flatTop = sa < 0 ? 0.94 : 1.03;
    return rot(cx, cy, ca * rx * widen, sa * ry * flatTop, rotAng);
  });
}

/** Smooth plump heart polygon centered at (cx, cy). */
function heartPts(cx, cy, r, rotAng = 0, n = 44) {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU;
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    return rot(cx, cy, (x / 16) * r, (y / 16) * r, rotAng);
  });
}

/** Four-pointed sparkle star polygon. */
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

  async function initFrameLayers() {
    await call('set_layer', { name: 'sticker' });
    await call('add_layer', { name: 'shadow' });
    await call('add_layer', { name: 'body' });
    await call('add_layer', { name: 'face' });
    await call('add_layer', { name: 'fx' });
  }

  /** Paint a soft gradient-filled region + smooth closed brush outline. */
  async function region(pts, fromCol, toCol, targetLayer, { outline = true, lineSize = 5.5, lineColor = LINE } = {}) {
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of pts) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
    await call('draw_gradient', {
      type: 'linear', x0: 0, y0: minY, x1: 0, y1: maxY + 1,
      from: fromCol, to: toCol ?? fromCol,
      shape: 'polygon', points: pts, layer: targetLayer,
    });
    if (outline) {
      await call('stroke', {
        points: pts, closed: true, brush: 'pen', size: lineSize, hardness: 0.92,
        color: lineColor, layer: targetLayer,
      });
    }
  }

  /** Paint Capybara's iconic yuzu tangerine + green leaf at (yx, yy). */
  async function paintYuzu(yx, yy, scale = 1, tilt = 0, targetLayer = 'fx') {
    const rx = 21 * scale, ry = 17.5 * scale;
    const pts = ovalPts(yx, yy, rx, ry, tilt, 28);
    await region(pts, YUZU_TOP, YUZU_BOT, targetLayer, { lineSize: 4.5 });
    // Specular shine dot
    const hi = rot(yx, yy, -rx * 0.34, -ry * 0.3, tilt);
    await call('stroke', { points: [hi], brush: 'pen', size: 6.5 * scale, color: '#fff3b0', opacity: 0.85, layer: targetLayer });
    // Stem + tilted fresh green leaf
    const stem0 = rot(yx, yy, 0, -ry * 0.85, tilt);
    const stem1 = rot(yx, yy, 2 * scale, -ry * 1.18, tilt);
    await call('stroke', { points: [stem0, stem1], brush: 'pen', size: 3.5 * scale, color: LINE, layer: targetLayer });
    const leafC = rot(yx, yy, 11 * scale, -ry * 1.06, tilt);
    const leafPts = ovalPts(leafC[0], leafC[1], 11 * scale, 5.5 * scale, tilt - 0.38, 18);
    await region(leafPts, '#52b788', LEAF, targetLayer, { lineSize: 3.5 });
  }

  /** Paint Capybara's core body, head, ears, snout, cheeks, and eyes. */
  async function paintCapyBase({
    cx = 180, bodyY = 238, bodyRx = 76, bodyRy = 60, bodyTilt = 0,
    headX = 180, headY = 152, headRx = 72, headRy = 55, headTilt = 0,
    earWiggle = 0, eyeMode = 'happy', mouthMode = 'smile', showFeet = true,
    showShadow = true, shadowScale = 1,
  }) {
    // Soft translucent ground shadow
    if (showShadow) {
      const shPts = ovalPts(cx, 314, 72 * shadowScale, 15 * shadowScale, 0, 28);
      await call('draw_gradient', {
        type: 'linear', from: 'rgba(67, 40, 24, 0.2)', to: 'rgba(67, 40, 24, 0.2)',
        shape: 'polygon', points: shPts, layer: 'shadow',
      });
    }

    // Stubby back feet
    if (showFeet) {
      for (const side of [-1, 1]) {
        const fc = rot(cx, bodyY, side * 36, bodyRy * 0.86, bodyTilt);
        await region(ovalPts(fc[0], fc[1], 20, 12, bodyTilt + side * 0.1, 20), SNOUT_TOP, SNOUT_BOT, 'body', { lineSize: 5 });
      }
    }

    // Plump pear-shaped caramel body
    const bPts = ovalPts(cx, bodyY, bodyRx, bodyRy, bodyTilt, 36);
    await region(bPts, FUR_TOP, FUR_BOT, 'body', { lineSize: 6 });

    // Soft cream belly highlight
    const belC = rot(cx, bodyY, 0, bodyRy * 0.14, bodyTilt);
    await region(ovalPts(belC[0], belC[1], bodyRx * 0.52, bodyRy * 0.56, bodyTilt, 24), BELLY, '#e4c39e', 'body', { outline: false });

    // Rounded small capybara ears tucked on upper sides of the head
    for (const side of [-1, 1]) {
      const ec = rot(headX, headY, side * (headRx * 0.72), -headRy * 0.72, headTilt);
      const eAng = headTilt + side * (0.38 + earWiggle);
      await region(ovalPts(ec[0], ec[1], 18, 15, eAng, 22), SNOUT_TOP, SNOUT_BOT, 'body', { lineSize: 5.2 });
      const ic = rot(ec[0], ec[1], -side * 2, 1.5, eAng);
      await region(ovalPts(ic[0], ic[1], 9.5, 7.5, eAng, 16), EAR_IN, EAR_IN, 'body', { outline: false });
    }

    // Capybara chunky head
    const hPts = capyHeadPts(headX, headY, headRx, headRy, headTilt, 36);
    await region(hPts, '#d79e64', FUR_BOT, 'face', { lineSize: 6 });

    // Warm lighter forehead highlight
    const fhC = rot(headX, headY, 0, -headRy * 0.34, headTilt);
    await region(ovalPts(fhC[0], fhC[1], headRx * 0.48, headRy * 0.24, headTilt, 20), 'rgba(255, 236, 209, 0.32)', 'rgba(255, 236, 209, 0)', 'face', { outline: false });

    // Rosy airbrush cheeks
    for (const side of [-1, 1]) {
      const ch = rot(headX, headY, side * 45, 11, headTilt);
      await call('stroke', { points: [ch], brush: 'airbrush', size: 28, opacity: 0.55, color: BLUSH, layer: 'face' });
    }

    // Distinctive wide warm-brown capybara snout
    const snC = rot(headX, headY, 0, 16, headTilt);
    await region(ovalPts(snC[0], snC[1], 32, 22, headTilt, 28), SNOUT_TOP, SNOUT_BOT, 'face', { lineSize: 4.2 });

    // Nose & cute mouth on snout
    const noseC = rot(headX, headY, 0, 7.5, headTilt);
    await region(ovalPts(noseC[0], noseC[1], 11.5, 7, headTilt, 18), LINE, LINE, 'face', { outline: false });
    // Tiny nostril highlight
    const nh = rot(noseC[0], noseC[1], -3.5, -1.8, headTilt);
    await call('stroke', { points: [nh], brush: 'pen', size: 3.2, color: '#9c6644', layer: 'face' });

    if (mouthMode === 'cheer') {
      // Open excited smile
      const mC = rot(headX, headY, 0, 23, headTilt);
      const mPts = [
        ...arcPts(mC[0], mC[1] - 2, 13, 12, 0.08, Math.PI - 0.08, 12, headTilt),
        rot(mC[0], mC[1] - 2, -13, 0, headTilt),
      ];
      await region(mPts, '#ff758f', '#c9184a', 'face', { lineSize: 3.8 });
    } else {
      // Classic gentle capybara Y-smile
      const mTop = rot(headX, headY, 0, 14.5, headTilt);
      const mMid = rot(headX, headY, 0, 21.5, headTilt);
      const mL = rot(headX, headY, -10.5, 25.5, headTilt);
      const mR = rot(headX, headY, 10.5, 25.5, headTilt);
      await call('stroke', {
        strokes: [[mTop, mMid], [mL, rot(headX, headY, -5, 25, headTilt), mMid, rot(headX, headY, 5, 25, headTilt), mR]],
        smooth: true, brush: 'pen', size: 4, color: LINE, layer: 'face',
      });
    }

    // Expressive eyes
    for (const side of [-1, 1]) {
      const ex = side * 34, ey = -8;
      if (eyeMode === 'happy') {
        const p0 = rot(headX, headY, ex - 10, ey + 3, headTilt);
        const p1 = rot(headX, headY, ex, ey - 7, headTilt);
        const p2 = rot(headX, headY, ex + 10, ey + 3, headTilt);
        await call('stroke', { points: [p0, p1, p2], smooth: true, brush: 'pen', size: 5.2, color: LINE, layer: 'face' });
      } else if (eyeMode === 'shiny') {
        const ec = rot(headX, headY, ex, ey, headTilt);
        await call('stroke', { points: [ec], brush: 'pen', size: 17, color: LINE, layer: 'face' });
        await call('stroke', { points: [rot(ec[0], ec[1], -3, -3.2, headTilt)], brush: 'pen', size: 5.5, color: WHITE, layer: 'face' });
        await call('stroke', { points: [rot(ec[0], ec[1], 2.8, 2.8, headTilt)], brush: 'pen', size: 2.8, color: WHITE, layer: 'face' });
      } else {
        // Serene horizontal capybara snooze eyes
        const p0 = rot(headX, headY, ex - 11, ey + 1, headTilt);
        const p1 = rot(headX, headY, ex, ey + 4.5, headTilt);
        const p2 = rot(headX, headY, ex + 11, ey + 1, headTilt);
        await call('stroke', { points: [p0, p1, p2], smooth: true, brush: 'pen', size: 5, color: LINE, layer: 'face' });
      }
    }

    return { snC, noseC };
  }

  /** Generate unified crisp white Euclidean sticker halo behind all artwork (zero clipping on dark or light chats). */
  async function finishStickerHalo() {
    await call('layer_effect', {
      effect: 'outline', layer: 'all', targetLayer: 'sticker', size: 9, color: WHITE,
    });
  }

  return { call, initFrameLayers, region, paintYuzu, paintCapyBase, finishStickerHalo };
}

// 1) Cheer ("Yay!"): Capybara bouncing joyfully with raised paws, hopping yuzu tangerine & sparkling stars!
async function paintCheer(p, t) {
  const phase = t * TAU;
  const bounce = Math.abs(Math.sin(phase)); // 2 lively hops per 2s loop
  const squash = Math.cos(phase * 2);
  const sway = Math.sin(phase);
  const hopY = -bounce * 20;
  const headTilt = sway * 0.08;
  const bodyRx = 76 - squash * 4;
  const bodyRy = 60 + squash * 4;
  const headX = 180 + sway * 7;
  const headY = 158 + hopY * 1.12;

  await p.paintCapyBase({
    cx: 180 + sway * 4,
    bodyY: 242 + hopY,
    bodyRx, bodyRy,
    bodyTilt: sway * 0.04,
    headX, headY,
    headRx: 72, headRy: 55,
    headTilt,
    earWiggle: bounce * 0.14,
    eyeMode: 'happy',
    mouthMode: 'cheer',
    shadowScale: 1 - bounce * 0.18,
  });

  // Raised waving front paws!
  for (const side of [-1, 1]) {
    const wave = Math.sin(phase * 2 + (side > 0 ? 0.5 : 0)) * 0.22;
    const px = 180 + sway * 5 + side * 78;
    const py = 198 + hopY - bounce * 10;
    await p.region(ovalPts(px, py, 20, 14, side * (-0.55 + wave), 22), SNOUT_TOP, SNOUT_BOT, 'fx', { lineSize: 5 });
    // Tiny paw pads
    const pad = rot(px, py, side * 2, -2, side * (-0.55 + wave));
    await p.call('stroke', { points: [pad], brush: 'pen', size: 7, color: EAR_IN, layer: 'fx' });
  }

  // Bouncing yuzu tangerine on top of head with springy follow-through delay!
  const yuzuBounce = Math.abs(Math.sin(phase - 0.35));
  const yTop = rot(headX, headY, 0, -68 - yuzuBounce * 16, headTilt);
  await p.paintYuzu(yTop[0], yTop[1], 1.05, headTilt * 1.4 + sway * 0.1, 'fx');

  // Orbiting golden sparkles & celebration accents (kept cleanly inside 24..336 bounds)
  const stars = [
    { x: 56, y: 92 + Math.sin(phase) * 9, r: 16 + 4 * Math.sin(phase * 2), col: GOLD, a: phase * 0.5 },
    { x: 306, y: 102 + Math.cos(phase) * 9, r: 18 + 4 * Math.cos(phase * 2), col: GOLD, a: -phase * 0.5 },
    { x: 54, y: 244 + Math.cos(phase) * 7, r: 12 + 3 * Math.sin(phase * 2 + 1), col: CORAL, a: phase },
    { x: 308, y: 238 + Math.sin(phase) * 7, r: 13 + 3 * Math.cos(phase * 2 + 1), col: '#ff9f1c', a: -phase },
  ];
  for (const s of stars) {
    await p.region(starPts(s.x, s.y, s.r, s.r * 0.36, s.a), s.col, s.col, 'fx', { lineSize: 3.5 });
  }

  await p.finishStickerHalo();
}

// 2) Heart ("Love!"): Capybara cuddling a big glossy pulsing heart with floating mini hearts!
async function paintHeart(p, t) {
  const phase = t * TAU;
  const sway = Math.sin(phase);
  // Double-beat pulse (lub-dub)
  const beat = Math.max(0, Math.sin(phase * 2)) ** 2 * 0.16 + Math.max(0, Math.sin(phase * 2 - 0.7)) ** 2 * 0.08;
  const bob = Math.cos(phase * 2) * 3.5;
  const headX = 180 + sway * 6;
  const headY = 148 + bob;
  const headTilt = sway * 0.09;

  await p.paintCapyBase({
    cx: 180 + sway * 3,
    bodyY: 242 + bob * 0.7,
    bodyRx: 76, bodyRy: 59,
    bodyTilt: sway * 0.03,
    headX, headY,
    headRx: 72, headRy: 54,
    headTilt,
    earWiggle: beat * 0.2,
    eyeMode: 'shiny',
    mouthMode: 'smile',
    shadowScale: 1,
  });

  // Perched yuzu gently rocking with head tilt
  const yPos = rot(headX, headY, 0, -64, headTilt);
  await p.paintYuzu(yPos[0], yPos[1], 0.98, headTilt * 1.25, 'fx');

  // Big pulsing heart held right against the chest (covers 180, 210!)
  const hr = 44 * (1 + beat);
  const hx = 180 + sway * 4, hy = 236 + bob * 0.6;
  await p.region(heartPts(hx, hy, hr, -sway * 0.07), HEART_TOP, HEART_BOT, 'fx', { lineSize: 5.5 });
  // Glossy heart highlight arc
  await p.call('stroke', {
    points: arcPts(hx - hr * 0.35, hy - hr * 0.2, hr * 0.22, hr * 0.16, Math.PI * 1.05, Math.PI * 1.65, 8, -sway * 0.07),
    brush: 'pen', size: 6.5, color: '#ffd6e0', opacity: 0.9, layer: 'fx',
  });

  // Cozy paws hugging both sides of the heart
  for (const side of [-1, 1]) {
    const px = hx + side * (hr * 0.88);
    const py = hy + 6;
    await p.region(ovalPts(px, py, 20, 14, side * 0.25, 20), SNOUT_TOP, SNOUT_BOT, 'fx', { lineSize: 4.8 });
  }

  // Two floating mini hearts drifting seamlessly upward on a conveyor
  for (let k = 0; k < 2; k++) {
    const u = (t + k * 0.5) % 1;
    const env = Math.sin(Math.PI * u);
    if (env <= 0.15) continue;
    const side = k === 0 ? 1 : -1;
    const fx = 180 + side * (114 + Math.sin(TAU * u) * 8);
    const fy = 166 - u * 96;
    const fr = (11 + 8 * env) * env;
    await p.region(heartPts(fx, fy, fr, side * 0.18 * Math.sin(TAU * u), 28), HEART_TOP, HEART_BOT, 'fx', { lineSize: 3.4 });
  }

  await p.finishStickerHalo();
}

// 3) Sleepy ("Chill Zzz"): Capybara relaxing in a warm hot-spring pool with spa towel, yuzu, sleep bubble & floating Zzz!
async function paintSleepy(p, t) {
  const phase = t * TAU;
  const breath = Math.cos(phase); // 1 -> -1 -> 1 deep slow breath
  const headY = 168 + breath * 4.5;
  const headTilt = Math.sin(phase) * 0.04;

  // Warm glowing hot-spring bath pool at bottom
  const poolPts = ovalPts(180, 272, 128, 42, 0, 36);
  await p.region(poolPts, WATER_TOP, WATER_BOT, 'shadow', { lineSize: 5, lineColor: '#0077b6' });

  // Animated concentric water ripples inside the pool
  const rScale = 0.78 + 0.14 * ((t * 2) % 1);
  const ripplePts = ovalPts(180, 276, 108 * rScale, 28 * rScale, 0, 32);
  await p.call('stroke', {
    points: ripplePts, closed: true, brush: 'pen', size: 3.8, color: WATER_LINE, opacity: 0.75, layer: 'shadow',
  });

  // Capybara soaking happily in the pool (body partially submerged)
  const { noseC } = await p.paintCapyBase({
    cx: 180,
    bodyY: 244 + breath * 2.5,
    bodyRx: 78 - breath * 2.5,
    bodyRy: 48 + breath * 2,
    headX: 180, headY,
    headRx: 73, headRy: 54,
    headTilt,
    earWiggle: -0.08 + breath * 0.05,
    eyeMode: 'sleepy',
    mouthMode: 'smile',
    showFeet: false,
    showShadow: false,
  });

  // Foreground water wave lapping smoothly over the lower belly
  const waveY = 278 + Math.sin(phase) * 2.5;
  const frontWater = [
    [66, waveY],
    [118, waveY + 6 + Math.cos(phase) * 2],
    [180, waveY + 2 - Math.cos(phase) * 2],
    [242, waveY + 6 + Math.cos(phase) * 2],
    [294, waveY],
  ];
  await p.call('stroke', { points: frontWater, smooth: true, brush: 'pen', size: 6, color: WATER_LINE, opacity: 0.9, layer: 'fx' });

  // Folded spa towel + yuzu balanced right on Capybara's serene head!
  const tC = rot(180, headY, 0, -54, headTilt);
  const towelPts = [
    rot(tC[0], tC[1], -34, -8, headTilt),
    rot(tC[0], tC[1], 34, -8, headTilt),
    rot(tC[0], tC[1], 38, 9, headTilt),
    rot(tC[0], tC[1], -38, 9, headTilt),
  ];
  await p.region(towelPts, TOWEL, TOWEL_SHADE, 'fx', { lineSize: 4.5 });
  const yC = rot(180, headY, 0, -76, headTilt);
  await p.paintYuzu(yC[0], yC[1], 0.95, headTilt, 'fx');

  // Inflating & deflating translucent sky-blue sleep bubble at the nose
  const bScale = 0.5 - 0.5 * breath;
  const br = 12 + 14 * bScale;
  const bcx = noseC[0] + 15 + br * 0.72, bcy = noseC[1] - 2 - br * 0.3;
  const bPts = ovalPts(bcx, bcy, br, br * 0.94, 0, 26);
  await p.region(bPts, 'rgba(202, 240, 248, 0.86)', 'rgba(144, 224, 239, 0.82)', 'fx', { lineSize: 4, lineColor: '#0077b6' });
  await p.call('stroke', {
    points: arcPts(bcx - br * 0.24, bcy - br * 0.24, br * 0.35, br * 0.3, Math.PI * 1.05, Math.PI * 1.65, 8),
    brush: 'pen', size: 4.5, color: WHITE, layer: 'fx',
  });

  // Three crisp floating `Z` letters drifting upward smoothly
  for (let k = 0; k < 3; k++) {
    const u = (t + k / 3) % 1;
    const env = Math.sin(Math.PI * u);
    if (env <= 0.18) continue;
    const zx = 256 + u * 44 + Math.sin(TAU * u) * 6;
    const zy = 124 - u * 78;
    const zs = (7 + 9 * u) * env;
    const zPts = [
      [zx - zs, zy - zs * 0.85],
      [zx + zs, zy - zs * 0.85],
      [zx - zs, zy + zs * 0.85],
      [zx + zs, zy + zs * 0.85],
    ];
    await p.call('stroke', {
      points: zPts, brush: 'pen', size: Math.max(3.5, 5.4 * env), color: '#5e60ce', layer: 'fx',
    });
  }

  await p.finishStickerHalo();
}

export const SAMPLES = [
  { id: '01-cheer', key: 'cheer', title: 'Yay!', subject: 'Animated sticker: Cozy Capybara cheering with a bouncing yuzu', paint: paintCheer },
  { id: '02-heart', key: 'heart', title: 'Love!', subject: 'Animated sticker: Cozy Capybara hugging a pulsing heart', paint: paintHeart },
  { id: '03-sleepy', key: 'sleepy', title: 'Chill Zzz', subject: 'Animated sticker: Cozy Capybara relaxing in a hot spring with a sleep bubble', paint: paintSleepy },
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
