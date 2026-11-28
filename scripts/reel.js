#!/usr/bin/env node
// Paints a 5-second vertical reel through the drawing tools: glowing jellyfish pulsing in the deep sea, 24 fps, seamless loop.
// Writes examples/reel/reel.mp4 (1440x2560 H.264) and examples/reel/preview.gif (small looping preview for the README).
//   node scripts/reel.js                       # full 2K reel (a few minutes)
//   node scripts/reel.js --width 360 --out /tmp/reel   # quick small draft with the same picture
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DrawingBoard } from '../src/tools.js';
import { resize } from '../src/recorder.js';
import { encodeGIF } from '../src/gif.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const log = (m) => process.stderr.write(`[reel] ${m}\n`);
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const W = Number(opt('--width', 1440)), H = Math.round((W * 16) / 9), FPS = 24, FRAMES = 120;
const OUT = resolve(opt('--out', join(ROOT, 'examples/reel')));
const s = W / 1440, TAU = Math.PI * 2;

/** Seeded random numbers, so every run paints the same reel. */
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const rgba = (c, a) => [c[0], c[1], c[2], Math.round(a * 255)];

// No timelapse here: the reel is the movie, and recording after every stroke would double the render time.
const recorder = { frame() {}, call() {}, reset() {}, frames: [] };
const board = new DrawingBoard({ recorder, log: (m) => { if (/failed|packed frame 1 /.test(m)) log(m); } });
async function call(name, args) {
  const r = await board.call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return r.content.at(-1).text;
}
const brush = (b, o = {}) => call('select_brush', { brush: b, ...o });
const color = (c) => call('select_color', { color: c });

const JELLIES = [
  { x: 0.56, y: 0.36, r: 0.19, c: [96, 232, 255], phase: 0, drift: 0.025 },
  { x: 0.27, y: 0.63, r: 0.115, c: [255, 112, 206], phase: 0.37, drift: 0.03 },
  { x: 0.79, y: 0.76, r: 0.085, c: [176, 136, 255], phase: 0.68, drift: 0.035 },
  { x: 0.18, y: 0.2, r: 0.05, c: [120, 200, 255], phase: 0.15, drift: 0.02, far: true },
];
// Marine snow drifts on small loops and twinkles; bubbles rise once per loop so frame 120 runs into frame 1.
const SNOW = Array.from({ length: 110 }, () => ({ x: rnd() * W, y: rnd() * H, r: (8 + rnd() * 36) * s, ph: rnd(), k: 1 + Math.floor(rnd() * 2) }));
const BUBBLES = Array.from({ length: 14 }, () => ({ x: rnd() * W, y: rnd() * H, size: (6 + rnd() * 10) * s, sway: (10 + rnd() * 25) * s, ph: rnd() }));

/** Static backdrop on frame 1: deep water gradient, light shafts from the surface, dark corners. */
async function backdrop() {
  const stops = [[0, [14, 78, 118]], [0.35, [6, 34, 66]], [0.7, [3, 13, 32]], [1, [1, 4, 12]]];
  const at = (y) => { let i = 0; while (stops[i + 1][0] < y) i++; const [a, ca] = stops[i], [b, cb] = stops[i + 1]; return mix(ca, cb, (y - a) / (b - a)); };
  const bands = 96;
  for (let i = 0; i < bands; i++) {
    await color(rgba(at((i + 0.5) / bands), 1));
    await call('draw_shape', { shape: 'rectangle', x: 0, y: Math.floor((i * H) / bands), width: W, height: Math.ceil(H / bands) + 1 });
  }
  await call('add_layer', { name: 'light' });
  for (const [x, top, spread, a] of [[0.22, 0.05, 0.16, 0.05], [0.48, 0.1, 0.22, 0.06], [0.7, 0.04, 0.13, 0.045], [0.9, 0.08, 0.18, 0.035]]) {
    for (let k = 0; k < 3; k++) { // three nested shafts give a soft edge; slices fade them out with depth
      const w = top * W * (1 - k * 0.3), sp = spread * W * (1 - k * 0.3), end = H * (0.8 - k * 0.1), slices = 8;
      const edge = (v) => [x * W - w / 2 + (-sp * 0.6 - (-w / 2)) * v, x * W + w / 2 + (sp - w / 2) * v];
      for (let i = 0; i < slices; i++) {
        const [l0, r0] = edge(i / slices), [l1, r1] = edge((i + 1) / slices);
        await color(rgba([170, 225, 255], a * (1 - i / slices) ** 1.3));
        await call('draw_shape', { shape: 'polygon', points: [[l0, (end * i) / slices], [r0, (end * i) / slices], [r1, (end * (i + 1)) / slices], [l1, (end * (i + 1)) / slices]] });
      }
    }
  }
  await brush('brush', { size: 900 * s, hardness: 0, opacity: 0.55 });
  await color([0, 2, 8, 255]);
  await call('stroke', { strokes: [[[-150 * s, H * 0.55], [-150 * s, H * 1.05]], [[W + 150 * s, H * 0.5], [W + 150 * s, H * 1.05]], [[0, H + 200 * s], [W, H + 200 * s]]] });
  await call('add_layer', { name: 'life' });
}

/** Dome with a scalloped rim, as polygon points. */
function bell(cx, cy, rx, ry, wob) {
  const pts = [];
  for (let i = 0; i <= 24; i++) { const a = Math.PI + (i / 24) * Math.PI; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  for (let i = 0; i <= 16; i++) { const u = 1 - i / 16; pts.push([cx - rx + 2 * rx * u, cy + ry * (0.16 + 0.08 * Math.abs(Math.sin(u * Math.PI * 4 + wob)))]); }
  return pts;
}

/** A wavy line hanging from (x, y): the wave travels down and grows toward the tip. */
function hang(x, y, len, amp, phase, waves = 1.6, n = 28) {
  return Array.from({ length: n + 1 }, (_, i) => { const u = i / n; return [x + Math.sin(phase - u * waves * TAU) * amp * u, y + len * u]; });
}

async function jelly(j, t) {
  const p = Math.sin(TAU * (2 * t + j.phase)); // two pulses per loop
  const R = j.r * W, cx = j.x * W + Math.sin(TAU * (t + j.phase)) * j.drift * W;
  const cy = j.y * H - Math.sin(TAU * (2 * t + j.phase) - 0.9) * R * 0.14;
  const rx = R * (1 + 0.08 * p), ry = R * 0.78 * (1 - 0.1 * p), fade = j.far ? 0.55 : 1;
  const light = mix(j.c, [255, 255, 255], 0.55);
  // Glow around the body.
  await brush('brush', { size: R * 3.4, hardness: 0, opacity: 0.16 * fade });
  await color(rgba(j.c, 1));
  await call('stroke', { points: [[cx, cy + R * 0.3]] });
  await brush('brush', { size: R * 2, hardness: 0, opacity: 0.18 * fade });
  await call('stroke', { points: [[cx, cy]] });
  // Long thin tentacles, then frilly oral arms, behind the bell.
  const rim = cy + ry * 0.18, tw = TAU * (2 * t + j.phase);
  await brush('neon', { size: Math.max(1.5, 3.2 * s * (R / (0.19 * W)) ** 0.5), opacity: 0.75 * fade });
  await color(rgba(j.c, 1));
  await call('stroke', { strokes: Array.from({ length: 10 }, (_, i) => {
    const u = (i + 0.5) / 10, x = cx - rx * 0.92 + 2 * rx * 0.92 * u;
    return hang(x, rim, R * (2.4 + 0.7 * Math.sin(i * 2.1)), R * 0.22, tw + i * 0.7, 1.4);
  }) });
  await brush('ink', { size: R * 0.13, opacity: 0.6 * fade, taper: 0.7 });
  await color(rgba(light, 1));
  await call('stroke', { strokes: Array.from({ length: 4 }, (_, i) => hang(cx - R * 0.27 + i * R * 0.18, rim - ry * 0.05, R * (1.5 + 0.25 * (i % 2)), R * 0.16, tw * 1 + i * 1.3 + 0.6, 2.2)) });
  // The translucent bell, a brighter inner dome and its rim.
  await color(rgba(j.c, 0.4 * fade));
  await call('draw_shape', { shape: 'polygon', points: bell(cx, cy, rx, ry, tw) });
  await color(rgba(light, 0.28 * fade));
  await call('draw_shape', { shape: 'polygon', points: bell(cx, cy + ry * 0.06, rx * 0.68, ry * 0.7, tw + 1) });
  await brush('neon', { size: Math.max(2, 5 * s * (R / (0.19 * W)) ** 0.5), opacity: 0.9 * fade });
  await color(rgba(j.c, 1));
  await call('stroke', { points: bell(cx, cy, rx, ry, tw).slice(25) });
  // Four petal-shaped gonads seen through the bell, and a glint on top.
  await brush('pen', { size: Math.max(1.5, R * 0.025), opacity: 0.7 * fade });
  await color(rgba(light, 1));
  await call('stroke', { strokes: [0, 1, 2, 3].map((k) => Array.from({ length: 17 }, (_, i) => { // four horseshoes in a ring, like a moon jelly
    const d = Math.PI / 4 + (k * Math.PI) / 2, a = (i / 16) * TAU, ox = Math.cos(d) * rx * 0.16, oy = Math.sin(d) * ry * 0.13;
    const u = Math.cos(a) * rx * 0.1, v = Math.sin(a) * rx * 0.05; // an oval pointing away from the center
    return [cx + ox + u * Math.cos(d) - v * Math.sin(d), cy - ry * 0.38 + oy + (u * Math.sin(d) + v * Math.cos(d)) * (ry / rx)];
  })) });
  await brush('brush', { size: R * 0.09, hardness: 0.2, opacity: 0.55 * fade });
  await color([255, 255, 255, 255]);
  await call('stroke', { points: Array.from({ length: 9 }, (_, i) => { const a = Math.PI * 1.18 + (i / 8) * 0.42 * Math.PI; return [cx + rx * 0.78 * Math.cos(a), cy + ry * 0.78 * Math.sin(a)]; }) });
}

async function life(t) {
  for (const level of [0.35, 0.7]) { // two twinkle levels share one stroke call each
    const pts = SNOW.filter((p) => (Math.sin(TAU * (p.k * t + p.ph)) > 0) === (level > 0.5))
      .map((p) => [[(p.x + Math.cos(TAU * (t + p.ph)) * p.r + W) % W, (p.y + Math.sin(TAU * (t + p.ph)) * p.r + H) % H]]);
    await brush('brush', { size: 7 * s, hardness: 0.3, opacity: level });
    await color([200, 235, 255, 255]);
    if (pts.length) await call('stroke', { strokes: pts });
  }
  await brush('pen', { size: 2.2 * s, opacity: 0.55 });
  await color([190, 235, 255, 255]);
  await call('stroke', { strokes: BUBBLES.map((b) => {
    const y = ((b.y - t * H) % H + H) % H, x = b.x + Math.sin(TAU * (2 * t + b.ph)) * b.sway;
    return Array.from({ length: 13 }, (_, i) => [x + Math.cos((i / 12) * TAU) * b.size, y + Math.sin((i / 12) * TAU) * b.size]);
  }) });
  for (const j of JELLIES) await jelly(j, t);
}

const started = Date.now();
mkdirSync(OUT, { recursive: true });
await call('new_animation', { width: W, height: H, frames: FRAMES, fps: FPS, subject: 'glowing jellyfish in the deep sea', background: '#030d20' });
await backdrop();
log(`backdrop painted in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (let f = 2; f <= FRAMES + 1; f++) {
  const n = f > FRAMES ? 1 : f; // frame 1 is the backdrop's own frame: paint its life layer last, after every copy was taken
  if (n !== 1) { await call('select_frame', { frame: n, copyFrom: 1 }); await call('select_layer', { layer: 'life' }); }
  else await call('select_frame', { frame: 1 });
  await life((n - 1) / FRAMES);
  if (n % 12 === 0) log(`frame ${n}/${FRAMES} after ${((Date.now() - started) / 1000).toFixed(0)}s`);
}
log(await call('save_video', { path: join(OUT, 'reel.mp4') }));
// Preview GIF: a quarter of 1080p width, every frame, for the README (GitHub plays GIFs inline, not MP4s from the repo).
const pw = Number(opt('--preview', 270)), ph = Math.round((pw * 16) / 9), { frames, blank } = board.animation;
const gif = encodeGIF(pw, ph, frames.map((fr) => () => resize((fr ?? blank).composite(), W, H, pw, ph)), { delay: 1000 / FPS });
writeFileSync(join(OUT, 'preview.gif'), gif);
log(`preview.gif ${pw}x${ph} (${Math.round(gif.length / 1024)} KB); done in ${((Date.now() - started) / 1000).toFixed(0)}s`);
