// Records every drawing step as a PNG frame (in memory, and on disk when given a folder) and turns them into a timelapse GIF.
import { mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { encodePNG } from './png.js';
import { encodeGIF } from './gif.js';
import { tileCaptions } from './tile-captions.js';

const MAX_KEPT = 600;
/** Longest side of the frames kept in memory: the timelapse GIF never shows more, so a 2K canvas costs what a 512px one does. */
export const KEEP_SIDE = 512;

export class Recorder {
  /** @param {{ dir?: string, log?: (m: string) => void }} [opts] dir: also write frames/NNNNN.png and calls.jsonl there */
  constructor({ dir, log } = {}) {
    this.dir = dir || null;
    this.log = log || (() => {});
    this.frames = []; // { png, width, height }
    this.seq = 0;
    this.started = Date.now();
    if (this.dir) {
      rmSync(join(this.dir, 'frames'), { recursive: true, force: true });
      mkdirSync(join(this.dir, 'frames'), { recursive: true });
      writeFileSync(join(this.dir, 'calls.jsonl'), '');
      this.log(`recording frames to ${this.dir}`);
    }
  }

  /** Start over (a new canvas replaces the old picture). */
  reset() { this.frames = []; }

  /** Capture the canvas as it looks now. */
  frame(canvas) {
    const { width, height } = canvas;
    const data = canvas.composite ? canvas.composite() : canvas.data; // what the viewer sees: all visible layers
    const k = Math.min(1, KEEP_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
    this.frames.push({ z: deflateSync(resize(data, width, height, w, h), { level: 1 }), width: w, height: h }); // flat paint compresses ~100x
    if (this.frames.length > MAX_KEPT) this.frames = this.frames.filter((_, i) => i % 2 === 0 || i === this.frames.length - 1);
    if (this.dir) writeFileSync(join(this.dir, 'frames', `${String(++this.seq).padStart(5, '0')}.png`), encodePNG(width, height, data, 1));
  }

  /** Log one tool call (arguments shortened so long point lists stay small). */
  call(tool, args, ok, ms, error) {
    if (!this.dir) return;
    const entry = { t: Date.now() - this.started, tool, args: shorten(args), ok, ms, ...(error && { error }), frame: this.seq };
    appendFileSync(join(this.dir, 'calls.jsonl'), JSON.stringify(entry) + '\n');
  }

  /** Timelapse GIF of the current canvas from blank to now. */
  gif(opts) {
    const last = this.frames[this.frames.length - 1];
    if (!last) throw new Error('Nothing recorded yet. Call new_canvas and draw first.');
    const same = this.frames.filter((f) => f.width === last.width && f.height === last.height);
    return timelapseGIF(last.width, last.height, same.map((f) => () => { const b = inflateSync(f.z); return new Uint8ClampedArray(b.buffer, b.byteOffset, b.length); }), opts);
  }
}

function shorten(v, depth = 0) {
  if (Array.isArray(v)) {
    if (v.length > 8 || depth > 2) return `[${v.length} items]`;
    return v.map((x) => shorten(x, depth + 1));
  }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorten(x, depth + 1)]));
  return v;
}

/** Resize RGBA pixels: nearest neighbour when enlarging (crisp pixels), area average when shrinking (thin lines survive). */
export function resize(data, w, h, W, H) {
  if (w === W && h === H) return data;
  const out = new Uint8ClampedArray(W * H * 4);
  if (W >= w && H >= h) {
    for (let y = 0; y < H; y++) {
      const sy = Math.min(h - 1, Math.floor((y * h) / H));
      for (let x = 0; x < W; x++) {
        const s = (sy * w + Math.min(w - 1, Math.floor((x * w) / W))) * 4;
        out.set(data.subarray(s, s + 4), (y * W + x) * 4);
      }
    }
    return out;
  }
  const xs = Array.from({ length: W + 1 }, (_, x) => Math.min(w, Math.round((x * w) / W)));
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor((y * h) / H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / H));
    for (let x = 0; x < W; x++) {
      const x0 = Math.min(xs[x], w - 1), x1 = Math.max(x0 + 1, xs[x + 1]);
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const s = (sy * w + sx) * 4, al = data[s + 3];
        r += data[s] * al; g += data[s + 1] * al; b += data[s + 2] * al; a += al;
      }
      const o = (y * W + x) * 4, n = (y1 - y0) * (x1 - x0);
      if (a) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
      out[o + 3] = a / n;
    }
  }
  return out;
}

/**
 * Build a timelapse GIF from frames of one canvas size.
 * @param {number} width
 * @param {number} height
 * @param {Array<() => ArrayLike<number>>} frames RGBA getters, oldest first
 * @param {{ maxFrames?: number, duration?: number, hold?: number, minSide?: number, maxSide?: number }} [opts]
 *   duration: target playback time in ms before the final hold; hold: how long the finished picture stays
 */
export function timelapseGIF(width, height, frames, { maxFrames = 150, duration = 8000, hold = 2000, minSide = 256, maxSide = 512 } = {}) {
  let picked = frames;
  if (frames.length > maxFrames) {
    picked = Array.from({ length: maxFrames }, (_, i) => frames[Math.round((i * (frames.length - 1)) / (maxFrames - 1))]);
  }
  const side = Math.max(width, height);
  const k = side < minSide ? Math.min(16, Math.ceil(minSide / side)) : side > maxSide ? maxSide / side : 1;
  const W = Math.max(1, Math.round(width * k)), H = Math.max(1, Math.round(height * k));
  const step = Math.min(400, Math.max(40, Math.round(duration / picked.length)));
  const delay = picked.map((_, i) => (i === picked.length - 1 ? hold : step));
  return encodeGIF(W, H, picked.map((get) => () => resize(get(), width, height, W, H)), { delay });
}

/**
 * Tile several timelapses into one GIF grid that plays in sync: every tile starts blank and finishes on the same frame.
 * @param {Array<{ width: number, height: number, frames: Array<() => ArrayLike<number>>, query?: string }>} clips RGBA getters per tile, oldest first
 * @param {{ cols?: number, cell?: number, gap?: number, steps?: number, duration?: number, hold?: number, background?: number[], captions?: boolean }} [opts]
 *   cell: tile side in px; gap: border between and around tiles; steps: frames in the shared timeline; captions: false drops the prompt strip under each tile
 */
export function tiledTimelapseGIF(clips, { cols = 3, cell = 256, gap = 6, steps = 60, duration = 7000, hold = 2500, background = [255, 255, 255, 255], captions: withCaptions = true } = {}) {
  if (!clips.length) throw new Error('tiledTimelapseGIF needs at least one clip');
  const rows = Math.ceil(clips.length / cols);
  const captions = withCaptions ? tileCaptions(clips, cell) : { height: 0, strips: [] };
  const rowHeight = cell + captions.height;
  const W = cols * cell + (cols + 1) * gap, H = rows * rowHeight + (rows + 1) * gap;
  const T = Math.max(2, Math.min(steps, Math.max(...clips.map((c) => c.frames.length))));
  const cache = clips.map(() => ({ i: -1, px: null }));
  const tile = (ci, t) => { // frame of clip ci at timeline step t, resized to the cell (memoized: neighbours often share a frame)
    const c = clips[ci], i = Math.round((t * (c.frames.length - 1)) / (T - 1)), m = cache[ci];
    if (m.i !== i) { m.i = i; m.px = resize(c.frames[i](), c.width, c.height, cell, cell); }
    return m.px;
  };
  const base = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) base.set(background, p * 4);
  clips.forEach((_, ci) => {
    const strip = captions.strips[ci];
    if (!strip) return;
    const ox = gap + (ci % cols) * (cell + gap), oy = gap + Math.floor(ci / cols) * (rowHeight + gap) + cell;
    for (let y = 0; y < captions.height; y++) base.set(strip.subarray(y * cell * 4, (y + 1) * cell * 4), ((oy + y) * W + ox) * 4);
  });
  const frame = (t) => {
    const out = base.slice();
    clips.forEach((_, ci) => {
      const px = tile(ci, t), ox = gap + (ci % cols) * (cell + gap), oy = gap + Math.floor(ci / cols) * (rowHeight + gap);
      for (let y = 0; y < cell; y++) out.set(px.subarray(y * cell * 4, (y + 1) * cell * 4), ((oy + y) * W + ox) * 4);
    });
    return out;
  };
  const step = Math.max(40, Math.round(duration / T));
  const delay = Array.from({ length: T }, (_, t) => (t === T - 1 ? hold : step));
  return encodeGIF(W, H, Array.from({ length: T }, (_, t) => () => frame(t)), { delay });
}
