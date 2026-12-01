// Painterly additive lighting, procedural organic textures (FBM noise), and seeded scatter / branching helpers.
// Inspired by procedural VFX & authoring patterns, rendered smoothly with full anti-aliasing for illustration & animation.
import { shapeGeometry, rasterizeShapeMask } from './canvas.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
};

export const LIGHT_KINDS = ['pool', 'beam', 'ring', 'sparkle', 'flare'];
export const TEXTURE_KINDS = ['clouds', 'watercolor', 'grain', 'wood', 'marble', 'foliage', 'ripples'];
export const SCATTER_KINDS = ['petals', 'leaves', 'snow', 'rain', 'sparks', 'bubbles', 'stars', 'bokeh', 'dust', 'branch', 'cloud'];

/** Fast deterministic seeded PRNG (Mulberry32). */
export class Rng {
  constructor(seed = 1) {
    this.state = (Math.floor(+seed || 1) ^ 0x9e3779b9) >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  chance(p) { return this.next() < p; }
  pick(list) { return list[Math.floor(this.next() * list.length)]; }
  gauss() {
    const u = Math.max(1e-7, this.next()), v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
}

/** Deterministic 2D integer hash returning [0, 1). */
function hash2(ix, iy, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1]. */
export function noise2(x, y, seed = 1) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Tileable 2D value noise wrapping with integer periods (px, py). */
export function tileNoise2(x, y, px, py, seed = 1) {
  const wrap = (v, m) => ((v % m) + m) % m;
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(ix, px), x1 = wrap(ix + 1, px);
  const y0 = wrap(iy, py), y1 = wrap(iy + 1, py);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Fractal Brownian Motion in [0, 1]. */
export function fbm(x, y, seed = 1, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Seamlessly tileable FBM in [0, 1]. */
export function tileFbm(x, y, px, py, seed = 1, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise2(x * freq, y * freq, Math.max(1, Math.round(px * freq)), Math.max(1, Math.round(py * freq)), seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

/** Deposit luminous RGB onto active layer with add, screen, or normal blending, honoring selection and alphaLock. */
function depositLightPixel(canvas, x, y, r, g, b, k, blendMode = 'add') {
  if (k <= 1e-4) return;
  const W = canvas.width, H = canvas.height;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const p = y * W + x;
  if (canvas.selection) {
    const sel = canvas.selection[p];
    if (sel <= 0) return;
    k *= sel;
    if (k <= 1e-4) return;
  }
  const layer = canvas.layers[canvas.active];
  const d = layer.data;
  const o = p * 4;
  const da = d[o + 3] / 255;
  if (layer.alphaLock && da <= 0) return;

  if (blendMode === 'normal') {
    canvas.blend(o, [clamp255(r), clamp255(g), clamp255(b), 255], clamp01(k), false);
    return;
  }

  if (blendMode === 'screen') {
    const a = clamp01(k);
    if (da <= 1e-4) {
      d[o] = clamp255(r); d[o + 1] = clamp255(g); d[o + 2] = clamp255(b); d[o + 3] = clamp255(a * 255);
      return;
    }
    const sr = (r / 255) * a, sg = (g / 255) * a, sb = (b / 255) * a;
    const dr = d[o] / 255, dg = d[o + 1] / 255, db = d[o + 2] / 255;
    d[o] = clamp255((1 - (1 - dr) * (1 - sr)) * 255);
    d[o + 1] = clamp255((1 - (1 - dg) * (1 - sg)) * 255);
    d[o + 2] = clamp255((1 - (1 - db) * (1 - sb)) * 255);
    if (!layer.alphaLock) d[o + 3] = clamp255((da + a * (1 - da)) * 255);
    return;
  }

  // 'add': luminous glow works both on opaque painted layers (additive RGB lift) and transparent lighting layers!
  if (da <= 1e-4) {
    const a = clamp01(k);
    d[o] = clamp255(r); d[o + 1] = clamp255(g); d[o + 2] = clamp255(b); d[o + 3] = clamp255(a * 255);
    return;
  }
  // If layer is partially transparent, blend existing color with luminous energy cleanly.
  const addR = r * k, addG = g * k, addB = b * k;
  const newA = layer.alphaLock ? da : clamp01(da + clamp01(k) * (1 - da));
  if (da >= 0.999) {
    d[o] = clamp255(d[o] + addR);
    d[o + 1] = clamp255(d[o + 1] + addG);
    d[o + 2] = clamp255(d[o + 2] + addB);
  } else {
    // Premultiplied additive accumulation, then unpremultiply.
    const pr = d[o] * da + addR;
    const pg = d[o + 1] * da + addG;
    const pb = d[o + 2] * da + addB;
    const invA = newA > 1e-4 ? 1 / newA : 0;
    d[o] = clamp255(pr * invA);
    d[o + 1] = clamp255(pg * invA);
    d[o + 2] = clamp255(pb * invA);
    d[o + 3] = clamp255(newA * 255);
  }
}

function defaultCoreColor(color) {
  return [
    clamp255(color[0] * 0.25 + 255 * 0.75),
    clamp255(color[1] * 0.25 + 255 * 0.75),
    clamp255(color[2] * 0.25 + 255 * 0.75),
    255,
  ];
}

/**
 * Paint smooth painterly additive lighting onto `canvas`:
 * - pool: soft radial light pool with hot core
 * - beam: glowing light ray / energy arc along points or (x0,y0)-(x1,y1)
 * - ring: glowing halo / tilted elliptical ring (optional startAngle/endAngle)
 * - sparkle: N-ray star catchlight / specular glint
 * - flare: cinematic lens flare with halo, rays, and optional anamorphic streak
 */
export function paintLightOnCanvas(canvas, opts = {}) {
  const kind = opts.kind || 'pool';
  if (!LIGHT_KINDS.includes(kind)) {
    throw new Error(`Unknown light kind "${kind}". Choose one of: ${LIGHT_KINDS.join(', ')}`);
  }
  const W = canvas.width, H = canvas.height;
  const color = opts.color || [255, 210, 120, 255];
  const core = opts.coreColor || defaultCoreColor(color);
  const intensity = clamp(opts.intensity != null ? +opts.intensity : 0.85, 0, 2);
  const blend = opts.blend || 'add';
  const colorAlpha = (color[3] ?? 255) / 255;
  const effInt = intensity * colorAlpha;
  if (effInt <= 1e-4) return;

  if (kind === 'pool') {
    const cx = opts.cx != null ? +opts.cx : W / 2;
    const cy = opts.cy != null ? +opts.cy : H / 2;
    const R = Math.max(2, +(opts.radius ?? opts.size ?? Math.min(W, H) * 0.25));
    const innerR = Math.max(0, Math.min(R * 0.9, opts.innerRadius != null ? +opts.innerRadius : R * 0.28));
    const falloff = clamp(opts.falloff != null ? +opts.falloff : 2.1, 0.5, 6);
    const x0 = Math.max(0, Math.floor(cx - R - 1)), x1 = Math.min(W - 1, Math.ceil(cx + R + 1));
    const y0 = Math.max(0, Math.floor(cy - R - 1)), y1 = Math.min(H - 1, Math.ceil(cy + R + 1));
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const d = Math.hypot(dx, dy);
        if (d >= R) continue;
        const outer = (1 - d / R) ** falloff;
        const hot = innerR > 0 && d < innerR ? (1 - d / innerR) ** 1.8 : 0;
        const mix = clamp01(hot * 0.85);
        const r = color[0] + (core[0] - color[0]) * mix;
        const g = color[1] + (core[1] - color[1]) * mix;
        const b = color[2] + (core[2] - color[2]) * mix;
        const k = (outer * 0.75 + hot * 0.55) * effInt;
        depositLightPixel(canvas, x, y, r, g, b, k, blend);
      }
    }
    return;
  }

  if (kind === 'beam') {
    const pts = Array.isArray(opts.points) && opts.points.length >= 2
      ? opts.points.map((p) => (Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y]))
      : [[+(opts.x0 ?? W * 0.15), +(opts.y0 ?? H * 0.5)], [+(opts.x1 ?? W * 0.85), +(opts.y1 ?? H * 0.5)]];
    const R = Math.max(2, +(opts.radius ?? opts.size ?? 24));
    const coreW = Math.max(0.5, Math.min(R * 0.8, +(opts.coreWidth ?? R * 0.22)));
    const taper = clamp(opts.taper != null ? +opts.taper : 0, 0, 1);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [px, py] of pts) {
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
    const x0 = Math.max(0, Math.floor(minX - R - 2)), x1 = Math.min(W - 1, Math.ceil(maxX + R + 2));
    const y0 = Math.max(0, Math.floor(minY - R - 2)), y1 = Math.min(H - 1, Math.ceil(maxY + R + 2));
    // Precompute segment lengths & cumulative arc fraction for taper.
    const segs = [];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      segs.push({ ax, ay, dx, dy, len2: dx * dx + dy * dy, start: totalLen, len });
      totalLen += len;
    }
    if (totalLen <= 1e-4) return;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        let bestD = Infinity, bestU = 0.5;
        for (const s of segs) {
          const t = s.len2 > 1e-6 ? clamp01(((px - s.ax) * s.dx + (py - s.ay) * s.dy) / s.len2) : 0;
          const cx = s.ax + s.dx * t, cy = s.ay + s.dy * t;
          const d = Math.hypot(px - cx, py - cy);
          if (d < bestD) { bestD = d; bestU = (s.start + s.len * t) / totalLen; }
        }
        const scaleR = taper > 0 ? Math.max(0.15, 1 - taper * Math.abs(bestU * 2 - 1)) : 1;
        const lr = R * scaleR, lc = coreW * scaleR;
        if (bestD >= lr) continue;
        const outer = (1 - bestD / lr) ** 2.0;
        const hot = bestD < lc ? (1 - bestD / lc) ** 1.6 : 0;
        const mix = clamp01(hot * 0.9);
        const r = color[0] + (core[0] - color[0]) * mix;
        const g = color[1] + (core[1] - color[1]) * mix;
        const b = color[2] + (core[2] - color[2]) * mix;
        const k = (outer * 0.72 + hot * 0.7) * effInt;
        depositLightPixel(canvas, x, y, r, g, b, k, blend);
      }
    }
    return;
  }

  if (kind === 'ring') {
    const cx = opts.cx != null ? +opts.cx : W / 2;
    const cy = opts.cy != null ? +opts.cy : H / 2;
    const rx = Math.max(2, +(opts.rx ?? opts.radius ?? Math.min(W, H) * 0.22));
    const ry = Math.max(2, +(opts.ry ?? rx));
    const thickness = Math.max(2, +(opts.thickness ?? opts.size ?? Math.max(8, Math.min(rx, ry) * 0.22)));
    const rad = ((+(opts.angle || 0)) * Math.PI) / 180;
    const ca = Math.cos(rad), sa = Math.sin(rad);
    const hasArc = opts.startAngle != null || opts.endAngle != null;
    const a0 = ((+(opts.startAngle ?? 0)) * Math.PI) / 180;
    const a1 = ((+(opts.endAngle ?? 360)) * Math.PI) / 180;
    const span = a1 - a0;
    const pad = Math.max(rx, ry) + thickness + 2;
    const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
    const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
    const coreW = thickness * 0.25;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - cx;
        const lx = px * ca + py * sa, ly = -px * sa + py * ca;
        const theta = Math.atan2(ly / ry, lx / rx);
        let arcMask = 1;
        if (hasArc && Math.abs(span) < TAU - 1e-4) {
          let rel = ((theta - a0) % TAU + TAU) % TAU;
          const absSpan = Math.abs(span);
          if (span < 0) rel = (TAU - rel) % TAU;
          if (rel > absSpan) continue;
          const edgeFade = Math.min(0.18, absSpan * 0.15);
          if (edgeFade > 1e-4) {
            arcMask = Math.min(smoothstep(0, edgeFade, rel), smoothstep(0, edgeFade, absSpan - rel));
          }
        }
        // Approximate Euclidean distance to ellipse at nearest parametric angle theta.
        const ex = rx * Math.cos(theta), ey = ry * Math.sin(theta);
        const d = Math.hypot(lx - ex, ly - ey);
        if (d >= thickness) continue;
        const outer = (1 - d / thickness) ** 2.0;
        const hot = d < coreW ? (1 - d / coreW) ** 1.5 : 0;
        const mix = clamp01(hot * 0.9);
        const r = color[0] + (core[0] - color[0]) * mix;
        const g = color[1] + (core[1] - color[1]) * mix;
        const b = color[2] + (core[2] - color[2]) * mix;
        const k = (outer * 0.72 + hot * 0.65) * effInt * arcMask;
        depositLightPixel(canvas, x, y, r, g, b, k, blend);
      }
    }
    return;
  }

  // 'sparkle' or 'flare'
  const cx = opts.cx != null ? +opts.cx : W / 2;
  const cy = opts.cy != null ? +opts.cy : H / 2;
  const size = Math.max(4, +(opts.size ?? opts.radius ?? (kind === 'flare' ? 80 : 32)));
  const rays = Math.max(2, Math.min(16, Math.round(+(opts.rays ?? (kind === 'flare' ? 8 : 4)))));
  const baseRad = ((+(opts.angle || 0)) * Math.PI) / 180;
  const streak = kind === 'flare' ? (opts.streak !== false) : !!opts.streak;
  const maxR = streak ? size * 1.45 : size * 1.1;
  const x0 = Math.max(0, Math.floor(cx - maxR - 2)), x1 = Math.min(W - 1, Math.ceil(cx + maxR + 2));
  const y0 = Math.max(0, Math.floor(cy - maxR - 2)), y1 = Math.min(H - 1, Math.ceil(cy + maxR + 2));
  const rayDirs = Array.from({ length: rays }, (_, i) => {
    const a = baseRad + (i * TAU) / rays;
    const len = kind === 'flare' && i % 2 === 1 ? size * 0.62 : size;
    const width = Math.max(1.2, len * (kind === 'flare' ? 0.055 : 0.085));
    return { ca: Math.cos(a), sa: Math.sin(a), len, width };
  });
  const streakCa = Math.cos(baseRad), streakSa = Math.sin(baseRad);
  const haloR = size * (kind === 'flare' ? 0.72 : 0.45);
  const coreR = Math.max(2, size * (kind === 'flare' ? 0.18 : 0.16));

  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const d = Math.hypot(dx, dy);
      if (d > maxR) continue;
      let val = 0, hot = 0;
      if (d < haloR) val += ((1 - d / haloR) ** 2.4) * (kind === 'flare' ? 0.55 : 0.48);
      if (d < coreR) hot = Math.max(hot, (1 - d / coreR) ** 1.5);
      for (const rd of rayDirs) {
        const along = dx * rd.ca + dy * rd.sa;
        if (along < 0 || along >= rd.len) continue;
        const perp = Math.abs(-dx * rd.sa + dy * rd.ca);
        const w = rd.width * (1 - (along / rd.len) * 0.85);
        if (perp > w * 3.2) continue;
        const spike = Math.exp(-perp / Math.max(0.4, w)) * ((1 - along / rd.len) ** 1.5);
        val = Math.max(val, spike * 0.9);
        if (perp < w * 0.65) hot = Math.max(hot, spike * 0.8);
      }
      if (streak) {
        const along = Math.abs(dx * streakCa + dy * streakSa);
        const perp = Math.abs(-dx * streakSa + dy * streakCa);
        const sLen = size * 1.4, sW = Math.max(1.4, size * 0.05);
        if (along < sLen && perp < sW * 4) {
          const st = Math.exp(-perp / sW) * ((1 - along / sLen) ** 1.7) * 0.55;
          val += st;
          hot = Math.max(hot, st * 0.65);
        }
      }
      if (val <= 1e-4 && hot <= 1e-4) continue;
      const mix = clamp01(hot * 0.92);
      const r = color[0] + (core[0] - color[0]) * mix;
      const g = color[1] + (core[1] - color[1]) * mix;
      const b = color[2] + (core[2] - color[2]) * mix;
      const k = (val + hot * 0.6) * effInt;
      depositLightPixel(canvas, x, y, r, g, b, k, blend);
    }
  }
}

/**
 * Paint procedural organic texture onto `canvas` (optionally clipped to a shape, honoring selection & alphaLock).
 */
export function paintTextureOnCanvas(canvas, opts = {}) {
  const kind = opts.kind || 'clouds';
  if (!TEXTURE_KINDS.includes(kind)) {
    throw new Error(`Unknown texture kind "${kind}". Choose one of: ${TEXTURE_KINDS.join(', ')}`);
  }
  const W = canvas.width, H = canvas.height;
  const color = opts.color || [255, 255, 255, 255];
  const secondary = opts.secondaryColor || null;
  const scale = Math.max(2, +(opts.scale ?? Math.max(24, Math.min(W, H) * 0.14)));
  const octaves = Math.max(1, Math.min(6, Math.round(+(opts.octaves ?? 4))));
  const contrast = clamp(opts.contrast != null ? +opts.contrast : 1.0, 0.2, 4.0);
  const threshold = clamp(opts.threshold != null ? +opts.threshold : (kind === 'clouds' ? 0.42 : 0), 0, 0.95);
  const opacity = clamp01(opts.opacity != null ? +opts.opacity : 0.75);
  const seed = Math.floor(+(opts.seed ?? 1));
  const tileable = !!opts.tileable;
  const rad = ((+(opts.angle || 0)) * Math.PI) / 180;
  const ca = Math.cos(rad), sa = Math.sin(rad);

  let bx0 = 0, by0 = 0, bx1 = W, by1 = H, shapeMask = null;
  if (opts.shape) {
    const g = shapeGeometry(opts.shape, opts.shapeArgs || opts, opts.shapeArgs?.points || opts.points);
    const rm = rasterizeShapeMask(g, W, H, 1);
    if (!rm) return;
    bx0 = rm.x0; by0 = rm.y0; bx1 = rm.x0 + rm.w; by1 = rm.y0 + rm.h;
    shapeMask = rm.mask;
  }

  const periodX = Math.max(2, Math.round(W / scale));
  const periodY = Math.max(2, Math.round(H / scale));
  const sampleFbm = (x, y, sOff = 0, oct = octaves) => {
    if (tileable) {
      return tileFbm((x / W) * periodX, (y / H) * periodY, periodX, periodY, seed + sOff, oct);
    }
    const rx = x * ca + y * sa;
    const ry = -x * sa + y * ca;
    return fbm(rx / scale, ry / scale, seed + sOff, oct);
  };

  const mw = bx1 - bx0;
  const col = [0, 0, 0, 255];
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;

  for (let y = by0; y < by1; y++) {
    const rowOff = y * W;
    const maskRow = (y - by0) * mw - bx0;
    for (let x = bx0; x < bx1; x++) {
      const m = shapeMask ? shapeMask[maskRow + x] : 1;
      if (m <= 0) continue;
      let v = 0;
      if (kind === 'clouds') {
        const n = sampleFbm(x, y, 0, octaves);
        v = smoothstep(threshold, Math.min(1, threshold + 0.45 / contrast), n);
      } else if (kind === 'watercolor') {
        const wx = (sampleFbm(x, y, 17, Math.min(3, octaves)) - 0.5) * scale * 0.7;
        const wy = (sampleFbm(x, y, 53, Math.min(3, octaves)) - 0.5) * scale * 0.7;
        const base = sampleFbm(x + wx, y + wy, 0, octaves);
        // Subtle darker pigment bloom along wet mid-edge.
        const edge = Math.exp(-((base - 0.48) ** 2) / 0.012) * 0.28;
        v = clamp01(smoothstep(threshold, Math.min(1, threshold + 0.55 / contrast), base) + edge * (base > 0.28 ? 1 : 0));
      } else if (kind === 'grain') {
        const fine = hash2(x, y, seed);
        const fiber = sampleFbm(x * 2.5, y * 2.5, 31, 2);
        v = clamp01(((fine * 0.65 + fiber * 0.35) - 0.5) * contrast + 0.5);
        if (threshold > 0) v = smoothstep(threshold, 1, v);
      } else if (kind === 'wood') {
        const rx = (x - cx) * ca + (y - cy) * sa;
        const ry = -(x - cx) * sa + (y - cy) * ca;
        const warp = sampleFbm(x, y, 11, Math.min(3, octaves)) * 2.6;
        const ring = Math.sin((rx / (scale * 0.25) + warp * 2.2 + ry * 0.004) * Math.PI);
        v = clamp01(((ring * 0.5 + 0.5) - 0.5) * contrast + 0.5);
      } else if (kind === 'marble') {
        const rx = (x - cx) * ca + (y - cy) * sa;
        const turb = sampleFbm(x, y, 19, octaves);
        const vein = Math.abs(Math.sin((rx / (scale * 0.7) + turb * 3.8) * Math.PI));
        v = clamp01(((1 - vein) ** (1.2 * contrast)));
      } else if (kind === 'foliage') {
        const n1 = sampleFbm(x, y, 7, octaves);
        const n2 = sampleFbm(x * 2.2, y * 2.2, 41, Math.max(2, octaves - 1));
        const dapple = n1 * 0.65 + n2 * 0.35;
        v = smoothstep(Math.max(0.2, threshold), Math.min(0.98, Math.max(0.2, threshold) + 0.38 / contrast), dapple);
      } else if (kind === 'ripples') {
        const dist = Math.hypot(x - cx, y - cy);
        const warp = (sampleFbm(x, y, 29, Math.min(3, octaves)) - 0.5) * scale * 0.55;
        const wave = Math.sin(((dist + warp) / Math.max(4, scale * 0.28)) * TAU) * 0.5 + 0.5;
        v = clamp01((wave - 0.5) * contrast + 0.5);
        if (threshold > 0) v = smoothstep(threshold, 1, v);
      }

      if (secondary) {
        col[0] = secondary[0] + (color[0] - secondary[0]) * v;
        col[1] = secondary[1] + (color[1] - secondary[1]) * v;
        col[2] = secondary[2] + (color[2] - secondary[2]) * v;
        col[3] = secondary[3] + (color[3] - secondary[3]) * v;
        canvas.blend((rowOff + x) * 4, col, m * opacity, false);
      } else {
        if (v <= 1e-4) continue;
        col[0] = color[0]; col[1] = color[1]; col[2] = color[2]; col[3] = color[3];
        canvas.blend((rowOff + x) * 4, col, m * opacity * v, false);
      }
    }
  }
}

/** Generate organic midpoint-displaced jagged bolt path (adapted from pixelfx shapes.bolt). */
export function buildBoltPath(rng, x0, y0, x1, y1, { jag = 0.22, depth = 5 } = {}) {
  let pts = [[x0, y0], [x1, y1]];
  let spread = Math.hypot(x1 - x0, y1 - y0) * jag;
  const iters = Math.max(1, Math.min(7, Math.round(depth)));
  for (let d = 0; d < iters; d++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const off = (rng.next() * 2 - 1) * spread;
      next.push([(ax + bx) / 2 + nx * off, (ay + by) / 2 + ny * off], pts[i + 1]);
    }
    pts = next;
    spread *= 0.54;
  }
  return pts;
}

/** Draw a smooth anti-aliased tapered stroke along `pts` directly onto `canvas`. */
function drawTaperedPath(canvas, pts, startW, endW, color, opacity = 1, glow = 0) {
  if (pts.length < 2) return;
  const W = canvas.width, H = canvas.height;
  let total = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(total);
  }
  if (total <= 1e-4) return;
  const core = defaultCoreColor(color);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const u0 = cum[i] / total, u1 = cum[i + 1] / total;
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(len * 2));
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const u = u0 + (u1 - u0) * f;
      const px = ax + dx * f, py = ay + dy * f;
      const rad = Math.max(0.5, (startW + (endW - startW) * u) * 0.5);
      const outerR = glow > 0 ? rad + glow : rad + 1;
      const x0 = Math.max(0, Math.floor(px - outerR - 1)), x1 = Math.min(W - 1, Math.ceil(px + outerR + 1));
      const y0 = Math.max(0, Math.floor(py - outerR - 1)), y1 = Math.min(H - 1, Math.ceil(py + outerR + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
          if (d >= outerR) continue;
          if (d <= rad + 0.75) {
            const cov = clamp01(rad + 0.75 - d);
            const c = glow > 0 && d < rad * 0.65 ? core : color;
            canvas.blend((y * W + x) * 4, c, cov * opacity, false);
          } else if (glow > 0) {
            const g = ((1 - (d - rad) / glow) ** 2.2) * 0.25 * opacity;
            depositLightPixel(canvas, x, y, color[0], color[1], color[2], g, 'add');
          }
        }
      }
    }
  }
}

/**
 * A cumulus that fills the silhouette the caller drew. Puffs ride along the outline (smaller on the underside,
 * so the base stays calmer than the crown), the inside is solid, and light falls from above as in the dome cloud.
 */
function paintCloudInShape(canvas, opts, rng, lit, shade, opacity) {
  const W = canvas.width, H = canvas.height;
  const g = shapeGeometry(opts.shape, opts.shapeArgs || opts, opts.shapeArgs?.points || opts.points);
  const ring = g.polygon;
  if (!ring || ring.length < 3) return { count: 0 };
  const next = (i) => ring[(i + 1) % ring.length];
  const segLen = (i) => Math.hypot(next(i)[0] - ring[i][0], next(i)[1] - ring[i][1]);
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, area2 = 0, perimeter = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i], [nx, ny] = next(i);
    bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y);
    area2 += x * ny - nx * y;
    perimeter += segLen(i);
  }
  const bh = Math.max(8, by1 - by0);
  const rMin = Math.max(2, Array.isArray(opts.size) ? +opts.size[0] : bh * 0.07);
  const rMax = Math.max(rMin, Array.isArray(opts.size) ? +opts.size[1] : (opts.size != null ? +opts.size : bh * 0.18));
  const n = Math.max(6, Math.min(240, Math.round(+(opts.count ?? perimeter / ((rMin + rMax) * 0.45)))));
  const spacing = perimeter / n;
  const inward = area2 > 0 ? 1 : -1; // y grows downward: a positive shoelace sum means the inside lies to the right of travel

  // Puffs strung along the outline, each set a little inside so it bulges past the line that was drawn.
  const puffs = [];
  let seg = 0, segStart = 0;
  for (let i = 0; i < n; i++) {
    const t = ((i + rng.range(0.2, 0.8)) / n) * perimeter;
    while (seg < ring.length - 1 && segStart + segLen(seg) < t) { segStart += segLen(seg); seg++; }
    const a = ring[seg], b = next(seg), len = Math.max(1e-6, segLen(seg));
    const u = clamp01((t - segStart) / len);
    const nx = (-(b[1] - a[1]) / len) * inward, ny = ((b[0] - a[0]) / len) * inward; // unit normal into the shape
    const under = -ny > 0.35; // the outward normal points down: this stretch is the underside
    const r = Math.max(spacing * 0.75, rng.range(rMin, rMax) * (under ? 0.55 : 1));
    puffs.push({ x: a[0] + (b[0] - a[0]) * u + nx * r * 0.62, y: a[1] + (b[1] - a[1]) * u + ny * r * 0.62, r, crown: -ny < -0.2 });
  }
  const crown = puffs.filter((p) => p.crown);
  // Cauliflower fringe: small puffs riding on the upper rim of the crown puffs.
  for (const p of crown) {
    const k = 1 + Math.floor(rng.next() * 3);
    for (let j = 0; j < k; j++) {
      const ang = -Math.PI / 2 + rng.range(-1.1, 1.1), r = p.r * rng.range(0.22, 0.4);
      puffs.push({ x: p.x + Math.cos(ang) * (p.r - r * 0.55), y: p.y + Math.sin(ang) * (p.r - r * 0.55), r });
    }
  }

  const pad = Math.ceil(rMax * 1.4) + 2;
  const x0 = Math.max(0, Math.floor(bx0 - pad)), x1 = Math.min(W - 1, Math.ceil(bx1 + pad));
  const y0 = Math.max(0, Math.floor(by0 - pad)), y1 = Math.min(H - 1, Math.ceil(by1 + pad));
  if (x1 < x0 || y1 < y0) return { count: 0 };
  const rw = x1 - x0 + 1, rh = y1 - y0 + 1;
  const cov = new Float32Array(rw * rh), dim = new Float32Array(rw * rh);
  const eachPixel = (p, fn) => {
    const ax0 = Math.max(x0, Math.floor(p.x - p.r - 1)), ax1 = Math.min(x1, Math.ceil(p.x + p.r + 1));
    const ay0 = Math.max(y0, Math.floor(p.y - p.r - 1)), ay1 = Math.min(y1, Math.ceil(p.y + p.r + 1));
    for (let y = ay0; y <= ay1; y++) {
      for (let x = ax0; x <= ax1; x++) fn((y - y0) * rw + (x - x0), x + 0.5 - p.x, y + 0.5 - p.y);
    }
  };
  for (const p of puffs) eachPixel(p, (i, dx, dy) => { const c = clamp01(0.5 - (Math.hypot(dx, dy) - p.r)); if (c > cov[i]) cov[i] = c; });
  // Volume: each crown puff shades softly on its underside, so the bumps read as round masses, not a cutout.
  for (const p of crown) {
    eachPixel(p, (i, dx, dy) => {
      const d = Math.hypot(dx, dy);
      if (d < p.r) dim[i] = Math.min(0.3, dim[i] + smoothstep(0.15, 0.95, dy / p.r) * (1 - smoothstep(0.7, 1, d / p.r)) * 0.16);
    });
  }
  const rm = rasterizeShapeMask(g, W, H, 1);
  if (rm) {
    for (let y = Math.max(y0, rm.y0); y <= Math.min(y1, rm.y0 + rm.h - 1); y++) {
      for (let x = Math.max(x0, rm.x0); x <= Math.min(x1, rm.x0 + rm.w - 1); x++) {
        const m = rm.mask[(y - rm.y0) * rm.w + (x - rm.x0)], i = (y - y0) * rw + (x - x0);
        if (m > cov[i]) cov[i] = m;
      }
    }
  }
  // Light follows the silhouette: bright under the bumpy top, shading toward the base colour.
  const top = new Float32Array(rw).fill(Infinity);
  for (let x = 0; x < rw; x++) for (let y = 0; y < rh; y++) if (cov[y * rw + x] > 0.5) { top[x] = y0 + y + 0.5; break; }
  { // smooth the crown line so lighting does not band at puff joins
    const rad = Math.max(2, Math.round(bh * 0.08)), src = top.slice();
    for (let i = 0; i < rw; i++) {
      let sum = 0, cnt = 0;
      for (let j = Math.max(0, i - rad); j <= Math.min(rw - 1, i + rad); j++) if (Number.isFinite(src[j])) { sum += src[j]; cnt++; }
      if (cnt) top[i] = sum / cnt;
    }
  }
  const col = [0, 0, 0, 255];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y - y0) * rw + (x - x0);
      if (cov[i] <= 0) continue;
      const py = y + 0.5, t = top[x - x0];
      const depthBelow = Number.isFinite(t) ? (py - t) / bh : 0, height = (py - by0) / bh;
      const light = clamp01(1 - smoothstep(0.12, 0.85, depthBelow) * 0.65 - smoothstep(0.55, 1, height) * 0.35 - dim[i]);
      for (let k = 0; k < 3; k++) col[k] = shade[k] + (lit[k] - shade[k]) * light;
      canvas.blend((y * W + x) * 4, col, cov[i] * opacity, false);
    }
  }
  return { count: puffs.length };
}

/**
 * Paint deterministic seeded organic elements, atmospheric particles, or branching paths onto `canvas`.
 */
export function paintScatterOnCanvas(canvas, opts = {}) {
  const kind = opts.kind || 'petals';
  if (!SCATTER_KINDS.includes(kind)) {
    throw new Error(`Unknown scatter kind "${kind}". Choose one of: ${SCATTER_KINDS.join(', ')}`);
  }
  const W = canvas.width, H = canvas.height;
  const rng = new Rng(opts.seed ?? 1);
  const baseColor = opts.color || (
    kind === 'petals' ? [255, 188, 210, 255] :
    kind === 'leaves' ? [92, 168, 72, 255] :
    kind === 'snow' || kind === 'stars' ? [255, 255, 255, 255] :
    kind === 'rain' ? [190, 224, 255, 210] :
    kind === 'sparks' ? [255, 170, 60, 255] :
    kind === 'bubbles' ? [200, 240, 255, 220] :
    kind === 'bokeh' ? [255, 232, 175, 180] :
    kind === 'dust' ? [255, 245, 200, 200] :
    [220, 240, 255, 255]
  );
  const palette = Array.isArray(opts.colors) && opts.colors.length ? opts.colors : [baseColor];
  const opacity = clamp01(opts.opacity != null ? +opts.opacity : 0.9);

  // Branch / lightning / crack mode
  if (kind === 'branch') {
    const from = Array.isArray(opts.from) ? [+opts.from[0], +opts.from[1]] : [W * 0.5, H * 0.1];
    const to = Array.isArray(opts.to) ? [+opts.to[0], +opts.to[1]] : [W * 0.5, H * 0.9];
    const jag = clamp(opts.jag != null ? +opts.jag : 0.2, 0.02, 0.6);
    const depth = Math.max(2, Math.min(7, Math.round(+(opts.depth ?? 5))));
    const width = Math.max(1, +(Array.isArray(opts.size) ? opts.size[1] : (opts.size ?? 5)));
    const taper = clamp(opts.taper != null ? +opts.taper : 0.75, 0, 1);
    const forkCount = Math.max(0, Math.min(16, Math.round(+(opts.forks ?? 4))));
    const glow = Math.max(0, +(opts.glow ?? 0));

    const mainPts = buildBoltPath(rng, from[0], from[1], to[0], to[1], { jag, depth });
    drawTaperedPath(canvas, mainPts, width, Math.max(0.8, width * (1 - taper)), baseColor, opacity, glow);
    const mainLen = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const mainAng = Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (let f = 0; f < forkCount; f++) {
      const idx = Math.max(1, Math.min(mainPts.length - 2, Math.floor(rng.range(0.18, 0.82) * mainPts.length)));
      const [sx, sy] = mainPts[idx];
      const frac = idx / mainPts.length;
      const side = (f % 2 === 0 ? 1 : -1) * rng.range(0.35, 0.95);
      const fLen = mainLen * rng.range(0.2, 0.45) * (1 - frac * 0.35);
      const fAng = mainAng + side;
      const ex = sx + Math.cos(fAng) * fLen, ey = sy + Math.sin(fAng) * fLen;
      const fPts = buildBoltPath(rng, sx, sy, ex, ey, { jag: jag * 1.1, depth: Math.max(2, depth - 1) });
      const fw = Math.max(1, width * (1 - frac * taper) * 0.65);
      drawTaperedPath(canvas, fPts, fw, Math.max(0.6, fw * 0.2), rng.pick(palette), opacity * 0.88, glow * 0.7);
    }
    return { count: 1 + forkCount };
  }

  // Cumulus cloud: one puffy cloud filling `area`, lit from above with a flat, shaded base.
  if (kind === 'cloud') {
    const lit = palette[0] && opts.colors ? palette[0] : (opts.color || [252, 252, 251, 255]);
    const shade = Array.isArray(opts.colors) && opts.colors[1] ? opts.colors[1] : [150, 192, 232, 255];
    // With a shape the cloud takes that silhouette instead of the stock dome.
    if (opts.shape) return paintCloudInShape(canvas, opts, rng, lit, shade, opacity);
    const area = opts.area || { x: 0, y: 0, width: W, height: H };
    const ax = +area.x || 0, ay = +area.y || 0;
    const aw = Math.max(8, +(area.width ?? W)), ah = Math.max(8, +(area.height ?? H));
    const n = Math.max(3, Math.min(160, Math.round(+(opts.count ?? Math.min(60, 10 + (aw / ah) * 10)))));
    const rMin = Array.isArray(opts.size) ? +opts.size[0] : ah * 0.1;
    const rMax = Array.isArray(opts.size) ? +opts.size[1] : (opts.size != null ? +opts.size : ah * 0.3);
    const baseY = ay + ah;
    // The base is flat overall but gently lumpy, so a cloud laid over another never shows a ruler-straight seam.
    const waves = [0, 1, 2].map((i) => ({ f: (Math.PI * 2 * (1.5 + i * 1.7 + rng.next())) / aw, ph: rng.range(0, Math.PI * 2), a: 1 / (i + 1) }));
    const lump = Math.min(ah * 0.07, 14);
    const baseAt = (x) => {
      let v = 0;
      for (const w of waves) v += Math.sin(x * w.f + w.ph) * w.a;
      const edge = Math.min(1, Math.min(x - ax, ax + aw - x) / Math.max(1, aw * 0.12)); // ends curl up a bit more
      return baseY - lump * (0.5 + 0.28 * v) - (1 - Math.max(0, edge)) * lump * 0.8;
    };
    const puffs = [];
    // Crown: puffs strung along a dome so the silhouette stays one connected mass.
    for (let i = 0; i < n; i++) {
      const u = clamp01((i + rng.range(0.1, 0.9)) / n * 0.92 + 0.04), r = rng.range(rMin, rMax);
      const crown = baseY - ah * (0.3 + 0.7 * Math.sin(Math.PI * u) ** 0.9) * rng.range(0.82, 1);
      puffs.push({ x: ax + aw * u, y: crown + r, r });
    }
    const crown = puffs.slice();
    // Body: large overlapping puffs that fill everything between the crown and the flat base.
    const fills = Math.max(3, Math.round(aw / (ah * 0.28)));
    for (let i = 0; i < fills; i++) {
      const u = (i + 0.5) / fills, r = ah * rng.range(0.32, 0.42) * (0.55 + 0.45 * Math.sin(Math.PI * u));
      puffs.push({ x: ax + aw * u, y: baseY - r * 0.6, r });
    }
    const x0 = Math.max(0, Math.floor(ax - rMax)), x1 = Math.min(W - 1, Math.ceil(ax + aw + rMax));
    const y0 = Math.max(0, Math.floor(ay - rMax)), y1 = Math.min(H - 1, Math.ceil(baseY));
    // Cauliflower fringe: small puffs riding on the upper rim of the bigger ones.
    const big = puffs.slice();
    for (const p of big) {
      if (p.y > baseY - p.r) continue;
      const k = 2 + Math.floor(rng.next() * 3);
      for (let j = 0; j < k; j++) {
        const a = -Math.PI / 2 + rng.range(-1.1, 1.1), r = p.r * rng.range(0.22, 0.4);
        puffs.push({ x: p.x + Math.cos(a) * (p.r - r * 0.55), y: p.y + Math.sin(a) * (p.r - r * 0.55), r, fringe: true });
      }
    }
    // Light follows the silhouette: bright under the bumpy top, shading toward the base colour.
    const top = new Float32Array(x1 - x0 + 1).fill(Infinity);
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      for (const p of puffs) { const dx = px - p.x; if (Math.abs(dx) < p.r) top[x - x0] = Math.min(top[x - x0], p.y - Math.sqrt(p.r * p.r - dx * dx)); }
    }
    { // smooth the crown line so lighting does not band at puff joins
      const rad = Math.max(2, Math.round(ah * 0.08)), src = top.slice();
      for (let i = 0; i < top.length; i++) {
        let sum = 0, cnt = 0;
        for (let j = Math.max(0, i - rad); j <= Math.min(top.length - 1, i + rad); j++) if (Number.isFinite(src[j])) { sum += src[j]; cnt++; }
        if (cnt) top[i] = sum / cnt;
      }
    }
    const col = [0, 0, 0, 255];
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        let sdf = Infinity;
        for (const p of puffs) { const d = Math.hypot(px - p.x, py - p.y) - p.r; if (d < sdf) sdf = d; }
        const cov = clamp01(0.5 - sdf) * clamp01(baseAt(px) - py + 0.5);
        if (cov <= 0) continue;
        const depthBelow = (py - top[x - x0]) / ah, height = (py - ay) / ah;
        let light = 1 - smoothstep(0.12, 0.85, depthBelow) * 0.65 - smoothstep(0.55, 1, height) * 0.35;
        // Volume: each crown puff shades softly on its underside, so the bumps read as round masses, not a cutout.
        for (const p of crown) {
          const dx = px - p.x, dy = py - p.y, d2 = dx * dx + dy * dy;
          if (d2 >= p.r * p.r) continue;
          light -= smoothstep(0.15, 0.95, dy / p.r) * (1 - smoothstep(0.7, 1, Math.sqrt(d2) / p.r)) * 0.16;
        }
        light = clamp01(light);
        for (let k = 0; k < 3; k++) col[k] = shade[k] + (lit[k] - shade[k]) * light;
        canvas.blend((y * W + x) * 4, col, cov * opacity, false);
      }
    }
    return { count: puffs.length };
  }

  // Area & optional shape clip
  const area = opts.area || { x: 0, y: 0, width: W, height: H };
  const ax = +area.x || 0, ay = +area.y || 0;
  const aw = Math.max(1, +(area.width ?? W)), ah = Math.max(1, +(area.height ?? H));
  let shapeMask = null, smx0 = 0, smy0 = 0, smw = 0, smh = 0;
  if (opts.shape) {
    const g = shapeGeometry(opts.shape, opts.shapeArgs || opts, opts.shapeArgs?.points || opts.points);
    const rm = rasterizeShapeMask(g, W, H, 1);
    if (!rm) return { count: 0 };
    shapeMask = rm.mask; smx0 = rm.x0; smy0 = rm.y0; smw = rm.w; smh = rm.h;
  }
  const insideClip = (px, py) => {
    if (!shapeMask) return true;
    const ix = Math.floor(px) - smx0, iy = Math.floor(py) - smy0;
    return ix >= 0 && iy >= 0 && ix < smw && iy < smh && shapeMask[iy * smw + ix] > 0.25;
  };

  const count = Math.max(1, Math.min(600, Math.round(+(opts.count ?? (kind === 'stars' ? 120 : kind === 'rain' ? 90 : 45)))));
  const defaultMin = kind === 'stars' ? 1.2 : kind === 'dust' ? 2 : kind === 'bokeh' ? 12 : 4;
  const defaultMax = kind === 'stars' ? 4.5 : kind === 'dust' ? 6 : kind === 'bokeh' ? 36 : 12;
  const minSize = Array.isArray(opts.size) ? Math.max(1, +opts.size[0]) : (opts.size != null ? Math.max(1, +opts.size * 0.55) : defaultMin);
  const maxSize = Array.isArray(opts.size) ? Math.max(minSize, +opts.size[1]) : (opts.size != null ? Math.max(minSize, +opts.size * 1.35) : defaultMax);
  const baseDeg = opts.angle != null ? +opts.angle : (kind === 'rain' ? 75 : kind === 'sparks' ? -60 : 0);
  const spreadDeg = opts.spread != null ? +opts.spread : (kind === 'rain' ? 6 : kind === 'sparks' ? 45 : 180);
  const depthBlur = opts.depthBlur !== false;

  const pickColor = () => {
    const c = rng.pick(palette);
    const jitter = rng.range(-12, 12);
    return [clamp255(c[0] + jitter), clamp255(c[1] + jitter * 0.8), clamp255(c[2] + jitter * 0.6), c[3] ?? 255];
  };

  let placed = 0;
  for (let i = 0; i < count; i++) {
    let cx, cy, ok = false;
    for (let tries = 0; tries < 12; tries++) {
      cx = ax + rng.next() * aw;
      cy = ay + rng.next() * ah;
      if (insideClip(cx, cy)) { ok = true; break; }
    }
    if (!ok) continue;
    placed++;

    const depth = rng.next(); // 0 = far, 1 = near
    const sz = minSize + (maxSize - minSize) * (depth ** 1.2);
    const col = pickColor();
    const angRad = ((baseDeg + rng.range(-spreadDeg, spreadDeg)) * Math.PI) / 180;
    const ca = Math.cos(angRad), sa = Math.sin(angRad);
    const itemOp = opacity * (0.45 + 0.55 * depth);

    if (kind === 'petals' || kind === 'leaves') {
      const rx = sz, ry = sz * (kind === 'leaves' ? rng.range(0.36, 0.52) : rng.range(0.48, 0.72));
      const pad = Math.ceil(rx + 2);
      const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
      const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
      const tipCol = [clamp255(col[0] + 30), clamp255(col[1] + 22), clamp255(col[2] + 24), col[3]];
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const lx = (dx * ca + dy * sa) / rx;
          const ly = (-dx * sa + dy * ca) / ry;
          // Tapered almond/petal implicit curve with gentle tip pinch.
          const widthAtX = kind === 'leaves'
            ? Math.max(0, 1 - lx * lx) ** 0.75
            : Math.max(0, 1 - lx * lx) ** 0.55 * (1 - 0.18 * lx);
          const distEdge = (Math.abs(ly) - widthAtX) * ry;
          if (Math.abs(lx) > 1.05 || distEdge > 1) continue;
          const cov = clamp01(1 - distEdge) * clamp01((1.05 - Math.abs(lx)) * rx);
          if (cov <= 0) continue;
          const grad = clamp01(lx * 0.5 + 0.5);
          const vein = kind === 'leaves' ? Math.exp(-((ly * ry) ** 2) / Math.max(0.5, ry * 0.3)) * 0.18 : 0;
          const r = clamp255(col[0] + (tipCol[0] - col[0]) * grad + 35 * vein);
          const g = clamp255(col[1] + (tipCol[1] - col[1]) * grad + 40 * vein);
          const b = clamp255(col[2] + (tipCol[2] - col[2]) * grad + 20 * vein);
          canvas.blend((y * W + x) * 4, [r, g, b, col[3]], cov * itemOp, false);
        }
      }
    } else if (kind === 'snow' || kind === 'dust' || kind === 'bokeh') {
      const r = sz * 0.5;
      const soft = kind === 'bokeh' ? 0.22 : (depthBlur && depth > 0.75 ? 0.65 : 0.45);
      const pad = Math.ceil(r + 2);
      const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
      const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const d = Math.hypot(dx, dy);
          if (d >= r) continue;
          const u = d / r;
          if (kind === 'bokeh') {
            const edge = smoothstep(1, 1 - soft, u);
            const rim = Math.exp(-((u - 0.86) ** 2) / 0.012) * 0.55;
            const k = (0.28 + rim) * edge * itemOp * 0.7;
            depositLightPixel(canvas, x, y, col[0], col[1], col[2], k, 'screen');
          } else if (kind === 'dust') {
            const k = ((1 - u) ** 2.2) * itemOp * 0.85;
            depositLightPixel(canvas, x, y, col[0], col[1], col[2], k, 'add');
          } else {
            const cov = smoothstep(1, Math.max(0, 1 - soft), u);
            canvas.blend((y * W + x) * 4, col, cov * itemOp, false);
          }
        }
      }
    } else if (kind === 'rain' || kind === 'sparks') {
      const len = sz * (kind === 'rain' ? rng.range(2.8, 5.2) : rng.range(1.6, 3.4));
      const thick = Math.max(0.9, sz * (kind === 'rain' ? 0.14 : 0.26));
      const pad = Math.ceil(len * 0.6 + thick * 3 + 2);
      const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
      const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
      const core = defaultCoreColor(col);
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const along = dx * ca + dy * sa;
          const perp = Math.abs(-dx * sa + dy * ca);
          const half = len * 0.5;
          if (Math.abs(along) > half + thick) continue;
          const u = clamp01((along + half) / len); // 0 = tail, 1 = head
          const localW = thick * (0.25 + 0.75 * u);
          if (kind === 'sparks') {
            const glowR = localW * 3.0;
            if (perp > glowR) continue;
            const g = Math.exp(-perp / Math.max(0.5, localW * 0.9)) * (0.25 + 0.75 * u) * (1 - Math.max(0, Math.abs(along) - half) / thick);
            const hot = perp < localW * 0.7 && u > 0.4 ? (1 - perp / (localW * 0.7)) * u : 0;
            const r = col[0] + (core[0] - col[0]) * hot;
            const gr = col[1] + (core[1] - col[1]) * hot;
            const b = col[2] + (core[2] - col[2]) * hot;
            depositLightPixel(canvas, x, y, r, gr, b, g * itemOp, 'add');
          } else {
            if (perp > localW + 1) continue;
            const cov = clamp01(localW + 0.75 - perp) * (u ** 0.7) * clamp01((half - Math.abs(along)) / Math.max(1, localW) + 0.5);
            canvas.blend((y * W + x) * 4, col, cov * itemOp * 0.75, false);
          }
        }
      }
    } else if (kind === 'bubbles') {
      const r = Math.max(2.5, sz * 0.55);
      const pad = Math.ceil(r + 2);
      const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
      const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
      const hx = -r * 0.34, hy = -r * 0.34;
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const d = Math.hypot(dx, dy);
          if (d >= r + 0.75) continue;
          const u = d / r;
          const edge = clamp01(r + 0.75 - d);
          const rim = smoothstep(0.62, 0.98, u) * 0.65;
          const body = 0.12;
          const spec = Math.exp(-((dx - hx) ** 2 + (dy - hy) ** 2) / Math.max(1, r * r * 0.08)) * 0.85;
          const a = clamp01(body + rim + spec) * edge * itemOp;
          const rr = clamp255(col[0] + (255 - col[0]) * spec);
          const gg = clamp255(col[1] + (255 - col[1]) * spec);
          const bb = clamp255(col[2] + (255 - col[2]) * spec);
          canvas.blend((y * W + x) * 4, [rr, gg, bb, 255], a, false);
        }
      }
    } else if (kind === 'stars') {
      if (rng.chance(0.18) && sz >= 2.2) {
        paintLightOnCanvas(canvas, {
          kind: 'sparkle', cx, cy, size: sz * 2.2, rays: 4, angle: rng.range(-15, 15),
          color: col, intensity: itemOp * 0.95, blend: 'add',
        });
      } else {
        const r = Math.max(0.8, sz * 0.45);
        const pad = Math.ceil(r + 2);
        const x0 = Math.max(0, Math.floor(cx - pad)), x1 = Math.min(W - 1, Math.ceil(cx + pad));
        const y0 = Math.max(0, Math.floor(cy - pad)), y1 = Math.min(H - 1, Math.ceil(cy + pad));
        for (let y = y0; y <= y1; y++) {
          const dy = y + 0.5 - cy;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - cx;
            const d = Math.hypot(dx, dy);
            if (d >= r + 1.2) continue;
            const k = ((1 - d / (r + 1.2)) ** 2) * itemOp;
            depositLightPixel(canvas, x, y, col[0], col[1], col[2], k, 'add');
          }
        }
      }
    }
  }
  return { count: placed };
}
