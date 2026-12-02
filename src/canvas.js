// Layered RGBA canvas with paint-app brushes, a color palette, shapes, a fill bucket and undo.
import { deflateSync, inflateSync } from 'node:zlib';
import { buildShapeGeometry, renderLayerEffect, blurAlpha } from './curves.js';
import { paintTextOnCanvas, layoutText } from './text.js';
import { parseHslString, adjustPixels } from './color.js';

export const MAX_SIDE = 4096;
const UNDO_LIMIT = 30;
/** Pixel bytes undo may hold on its own; big canvases keep fewer steps (at least one). */
const UNDO_BYTES = 96 * 1024 * 1024;
/** Deflated copy of each raw layer buffer already packed, so a buffer shared by many frames is compressed once. */
const packedOf = new WeakMap();
/** Whether a layer's held ops redraw exactly its pixels, keyed by the ops array (checked once per ops/pixels pair). */
const opsFaithful = new WeakMap();

/** Pixels of a layer, inflating a packed one (a fresh buffer each call). */
export function layerPixels(l) {
  if (l.data) return l.data;
  const b = inflateSync(l.z);
  return new Uint8ClampedArray(b.buffer, b.byteOffset, b.length);
}

/**
 * Brushes as a paint app offers them. size = diameter in px, opacity 0..1, hardness 0..1 (edge softness).
 * Optional: tip 'round' | 'square' | 'flat' (angled nib with aspect ratio) | 'star', grain 0..1 (paper texture),
 * spray 0..1 (fraction of pixels kept), wetEdge 0..1 (darker rim), taper 0..1 (thin ends), dash [on, off] in sizes,
 * spacing (stamp every spacing*size px) with scatter (offset in sizes) and sizeJitter 0..1, bristles (count) with dry 0..1,
 * glow 0..1 (bright core and halo), rainbow (color bands across the stroke), mode 'smudge' | 'blur' (mix what is painted), erase.
 */
export const BRUSHES = {
  pencil: { group: 'line', size: 1, opacity: 1, hardness: 1, aliased: true, description: 'Hard 1px line without anti-aliasing. Outlines and sketches.' },
  pixel: { group: 'line', size: 1, opacity: 1, hardness: 1, aliased: true, tip: 'square', description: 'Square, aliased tip that fills whole pixels. Pixel art.' },
  pen: { group: 'line', size: 3, opacity: 1, hardness: 0.9, description: 'Crisp anti-aliased ink line.' },
  ink: { group: 'line', size: 8, opacity: 1, hardness: 0.9, taper: 0.6, description: 'Ink brush that swells in the middle and thins to points at both ends. Hair, leaves, expressive lines.' },
  calligraphy: { group: 'line', size: 10, opacity: 1, hardness: 0.9, tip: 'flat', angle: -45, aspect: 0.25, description: 'Flat nib at an angle: thick and thin strokes by direction. Lettering, elegant lines.' },
  dashed: { group: 'line', size: 3, opacity: 1, hardness: 0.9, dash: [3, 2], description: 'Dashed line. Seams, paths, cut lines, motion.' },
  dotted: { group: 'line', size: 5, opacity: 1, hardness: 0.9, spacing: 2, description: 'Row of round dots. Stitches, bead strings, trails.' },
  scribble: { group: 'line', size: 7, opacity: 1, hardness: 0.95, scribble: true, density: 1, roughness: 1, description: 'Rough crayon outline of opaque overlapping short round strokes.' },
  marker: { group: 'paint', size: 12, opacity: 0.5, hardness: 0.85, description: 'Wide translucent stroke. Overlap within one stroke does not darken.' },
  highlighter: { group: 'paint', size: 16, opacity: 0.35, hardness: 1, tip: 'flat', angle: 90, aspect: 0.35, description: 'Chisel tip, very translucent. Glazes and color washes.' },
  brush: { group: 'paint', size: 10, opacity: 0.9, hardness: 0.4, description: 'Soft-edged paint brush.' },
  oil: { group: 'paint', size: 14, opacity: 1, hardness: 0.7, bristles: 9, description: 'Thick paint with visible bristle streaks. Fur, wood, grass, painterly texture.' },
  dry_brush: { group: 'paint', size: 16, opacity: 0.95, hardness: 0.6, bristles: 14, dry: 0.6, description: 'Bristles that run out of paint and break up toward the end. Bark, rough stone, weathered surfaces.' },
  watercolor: { group: 'paint', size: 20, opacity: 0.6, hardness: 0.3, wetEdge: 0.5, grain: 0.15, description: 'Soft wash with a darker drying rim. Layer it for depth.' },
  crayon: { group: 'paint', size: 8, opacity: 0.95, hardness: 0.8, grain: 0.55, description: 'Waxy stroke that skips over paper grain.' },
  charcoal: { group: 'paint', size: 14, opacity: 0.8, hardness: 0.2, grain: 0.7, description: 'Dark, smudgy, heavily textured. Shading and drama.' },
  airbrush: { group: 'effect', size: 24, opacity: 0.35, hardness: 0, spray: 0.45, description: 'Speckled soft spray for shading and gradients.' },
  splatter: { group: 'effect', size: 6, opacity: 1, hardness: 0.95, spacing: 0.4, scatter: 2, sizeJitter: 0.8, description: 'Paint droplets flung around the path. Splashes, dirt, rain, texture.' },
  sparkle: { group: 'effect', size: 14, opacity: 1, hardness: 0.9, tip: 'star', spacing: 1.6, scatter: 0.5, sizeJitter: 0.5, description: 'Four-pointed stars along the path. Glints, stars, magic.' },
  neon: { group: 'effect', size: 6, opacity: 1, hardness: 0.9, glow: 1, description: 'Bright white-hot core with a colored glow around it. Lights, signs, lasers. Best on dark backgrounds.' },
  rainbow: { group: 'effect', size: 18, opacity: 1, hardness: 0.9, rainbow: true, description: 'Six color bands side by side, red to purple. Ignores the selected color.' },
  smudge: { group: 'blend', size: 14, opacity: 0.9, hardness: 0.4, mode: 'smudge', description: 'Drags the paint already on the layer along the stroke. Soften edges, blend colors, smoke.' },
  blur: { group: 'blend', size: 14, opacity: 1, hardness: 0.5, mode: 'blur', description: 'Blurs the paint under the stroke. Soft shadows, depth of field, smooth gradients.' },
  eraser: { group: 'eraser', size: 12, opacity: 1, hardness: 0.85, erase: true, description: 'Removes paint: transparent on upper layers, the background color on the background layer. With fill it clears an area.' },
  soft_eraser: { group: 'eraser', size: 24, opacity: 0.6, hardness: 0, erase: true, description: 'Soft, partial eraser that fades paint out. Lighten or feather edges.' },
  pixel_eraser: { group: 'eraser', size: 3, opacity: 1, hardness: 1, aliased: true, tip: 'square', erase: true, description: 'Square, aliased eraser that clears whole pixels. Pixel art cleanup.' },
};

export const BRUSH_GROUPS = { line: 'Lines', paint: 'Paint', effect: 'Effects', blend: 'Blend', eraser: 'Erasers' };

/** Named palette colors, RGBA 0..255. */
export const PALETTE = {
  black: [0, 0, 0, 255], white: [255, 255, 255, 255], gray: [128, 128, 128, 255], silver: [192, 192, 192, 255],
  red: [255, 0, 0, 255], orange: [255, 140, 0, 255], yellow: [255, 220, 0, 255], lime: [0, 255, 0, 255],
  green: [0, 160, 60, 255], cyan: [0, 220, 255, 255], blue: [0, 80, 255, 255], navy: [0, 0, 128, 255],
  purple: [140, 50, 200, 255], pink: [255, 105, 180, 255], brown: [140, 80, 30, 255], skin: [255, 205, 170, 255],
  sky: [135, 206, 235, 255], transparent: [0, 0, 0, 0],
};

/** Parse a palette/custom swatch name, #rgb, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla() or [r,g,b,a?]. */
export function parseColor(input, customPalette = null) {
  if (Array.isArray(input)) {
    const [r, g, b, a = 255] = input.map(Number);
    if ([r, g, b, a].some((v) => !Number.isFinite(v))) throw new Error(`Invalid color array: ${JSON.stringify(input)}`);
    return [r, g, b, a].map(clamp255);
  }
  const s = String(input ?? '').trim().toLowerCase();
  if (customPalette && customPalette[s]) return [...customPalette[s]];
  if (PALETTE[s]) return [...PALETTE[s]];
  let m = s.match(/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 6) h += 'ff';
    return [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.every(Number.isFinite)) return [clamp255(p[0]), clamp255(p[1]), clamp255(p[2]), p.length > 3 ? clamp255(p[3] * 255) : 255];
  }
  const hsl = parseHslString(s);
  if (hsl) return hsl;
  throw new Error(`Unknown color "${input}". Use a palette/swatch name (${Object.keys(PALETTE).join(', ')}), #rrggbb[aa], rgba(r,g,b,a), hsl(h,s%,l%) or [r,g,b,a].`);
}

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(+v) ? +v : 1));

export const BLEND_MODES = [
  'normal', 'multiply', 'screen', 'overlay', 'add',
  'darken', 'lighten', 'color_dodge', 'color_burn', 'soft_light', 'hard_light',
  'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
];
const NON_SEPARABLE = new Set(['hue', 'saturation', 'color', 'luminosity']);

function blendChannel(mode, cb, cs) {
  if (mode === 'multiply') return cb * cs;
  if (mode === 'screen') return cb + cs - cb * cs;
  if (mode === 'overlay') return cb < 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
  if (mode === 'add') return Math.min(1, cb + cs);
  if (mode === 'darken') return Math.min(cb, cs);
  if (mode === 'lighten') return Math.max(cb, cs);
  if (mode === 'color_dodge') return cb === 0 ? 0 : cs >= 1 ? 1 : Math.min(1, cb / (1 - cs));
  if (mode === 'color_burn') return cb >= 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs);
  if (mode === 'hard_light') return cs < 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
  if (mode === 'soft_light') {
    const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
    return cs <= 0.5 ? cb - (1 - 2 * cs) * cb * (1 - cb) : cb + (2 * cs - 1) * (d - cb);
  }
  if (mode === 'difference') return Math.abs(cb - cs);
  if (mode === 'exclusion') return cb + cs - 2 * cb * cs;
  return cs;
}

// W3C Compositing & Blending Level 1 non-separable color helpers (0..1 RGB).
const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;
const sat = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
function clipColor(r, g, b) {
  const l = lum(r, g, b), n = Math.min(r, g, b), x = Math.max(r, g, b);
  if (n < 0) { const k = l / (l - n); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  if (x > 1) { const k = (1 - l) / (x - l); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  return [r, g, b];
}
function setLum(r, g, b, l) {
  const d = l - lum(r, g, b);
  return clipColor(r + d, g + d, b + d);
}
function setSat(r, g, b, s) {
  const c = [r, g, b];
  const idx = [0, 1, 2].sort((a, bb) => c[a] - c[bb]);
  const [iMin, iMid, iMax] = idx;
  if (c[iMax] > c[iMin]) {
    c[iMid] = ((c[iMid] - c[iMin]) * s) / (c[iMax] - c[iMin]);
    c[iMax] = s;
  } else {
    c[iMid] = c[iMax] = 0;
  }
  c[iMin] = 0;
  return c;
}
function blendNonSeparable(mode, br, bg, bb, sr, sg, sb) {
  if (mode === 'hue') {
    const [r, g, b] = setSat(sr, sg, sb, sat(br, bg, bb));
    return setLum(r, g, b, lum(br, bg, bb));
  }
  if (mode === 'saturation') {
    const [r, g, b] = setSat(br, bg, bb, sat(sr, sg, sb));
    return setLum(r, g, b, lum(br, bg, bb));
  }
  if (mode === 'color') return setLum(sr, sg, sb, lum(br, bg, bb));
  return setLum(br, bg, bb, lum(sr, sg, sb)); // luminosity
}

/** Composite src onto dst in place with layer opacity, optional blend mode, and optional base-layer clipping alpha. */
export function over(dst, src, opacity = 1, blendMode = 'normal', clipAlpha = null) {
  const k = opacity / 255;
  if ((!blendMode || blendMode === 'normal') && !clipAlpha) {
    for (let i = 0, n = dst.length; i < n; i += 4) {
      const s = src[i + 3];
      if (s === 0) continue;
      const sa = s * k;
      if (sa <= 0) continue;
      const d3 = dst[i + 3];
      if (sa >= 1 || d3 === 0) {
        dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = sa * 255;
        continue;
      }
      const da = d3 * (1 / 255), da1 = da * (1 - sa), oa = sa + da1, invOa = 1 / oa;
      dst[i] = (src[i] * sa + dst[i] * da1) * invOa;
      dst[i + 1] = (src[i + 1] * sa + dst[i + 1] * da1) * invOa;
      dst[i + 2] = (src[i + 2] * sa + dst[i + 2] * da1) * invOa;
      dst[i + 3] = oa * 255;
    }
    return;
  }
  const mode = blendMode || 'normal';
  const isNormal = mode === 'normal';
  const nonSep = NON_SEPARABLE.has(mode);
  const inv255 = 1 / 255;
  for (let i = 0, p = 0, n = dst.length; i < n; i += 4, p++) {
    const s = src[i + 3];
    if (s === 0) continue;
    const ca = clipAlpha ? clipAlpha[p] * inv255 : 1;
    if (ca <= 0) continue;
    const sa = s * k * ca;
    if (sa <= 0) continue;
    const d3 = dst[i + 3];
    if (d3 === 0) {
      dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = sa * 255;
      continue;
    }
    const da = d3 * inv255, invSa = 1 - sa, oa = sa + da * invSa, invOa = 1 / oa;
    if (isNormal) {
      const da1 = da * invSa;
      dst[i] = (src[i] * sa + dst[i] * da1) * invOa;
      dst[i + 1] = (src[i + 1] * sa + dst[i + 1] * da1) * invOa;
      dst[i + 2] = (src[i + 2] * sa + dst[i + 2] * da1) * invOa;
      dst[i + 3] = oa * 255;
      continue;
    }
    const wSrc = sa * (1 - da) * invOa * 255;
    const wMix = sa * da * invOa * 255;
    const wDst = invSa * da * invOa * 255;
    const br = dst[i] * inv255, bg = dst[i + 1] * inv255, bb = dst[i + 2] * inv255;
    const sr = src[i] * inv255, sg = src[i + 1] * inv255, sb = src[i + 2] * inv255;
    if (nonSep) {
      const bm = blendNonSeparable(mode, br, bg, bb, sr, sg, sb);
      dst[i] = wSrc * sr + wMix * bm[0] + wDst * br;
      dst[i + 1] = wSrc * sg + wMix * bm[1] + wDst * bg;
      dst[i + 2] = wSrc * sb + wMix * bm[2] + wDst * bb;
    } else {
      dst[i] = wSrc * sr + wMix * blendChannel(mode, br, sr) + wDst * br;
      dst[i + 1] = wSrc * sg + wMix * blendChannel(mode, bg, sg) + wDst * bg;
      dst[i + 2] = wSrc * sb + wMix * blendChannel(mode, bb, sb) + wDst * bb;
    }
    dst[i + 3] = oa * 255;
  }
}

// Deterministic per-pixel noise for the airbrush spray.
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const POP16 = new Uint8Array(65536);
for (let i = 1; i < 65536; i++) POP16[i] = POP16[i >> 1] + (i & 1);

function scribbleRand(i, ch, seed) {
  let h = (Math.imul(i | 0, 374761393) ^ Math.imul(ch | 0, 668265263) ^ Math.imul(((seed | 0) + 0x9e3779b9) | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generate deterministic opaque short round-capped sub-strokes [x0, y0, x1, y1, rSub, pr] along `pts` for the scribble brush.
 * Sub-stroke thickness = 20% of line width (rSub = 10%), length = 15%..60%, direction wobbles widely around path tangent,
 * longitudinal spacing follows an aperiodic renewal process (no sawtooth/bead periodicity), and open ends round off naturally.
 */
export function generateScribbleSegments(pts, brush, seed = 1) {
  if (!pts || !pts.length) return [];
  const W = Math.max(1, +(brush.size ?? 7));
  const density = Math.max(0.05, Math.min(10, Number.isFinite(+brush.density) ? +brush.density : 1));
  const rough = Math.max(0, Math.min(3, Number.isFinite(+brush.roughness) ? +brush.roughness : 1));
  const sInt = Math.trunc(Number.isFinite(+seed) ? +seed : 1) | 0;

  let L = 0;
  const cum = [0];
  const tangents = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
    const l = Math.hypot(dx, dy);
    L += l;
    cum.push(L);
    tangents.push(l > 1e-6 ? [dx / l, dy / l] : null);
  }
  let lastT = [1, 0];
  for (let i = 0; i < tangents.length; i++) { if (tangents[i]) lastT = tangents[i]; else tangents[i] = lastT; }
  for (let i = tangents.length - 1; i >= 0; i--) { if (pts[i + 1][0] !== pts[i][0] || pts[i + 1][1] !== pts[i][1]) lastT = tangents[i]; else tangents[i] = lastT; }

  const out = [];
  if (L < 1e-3) {
    const count = Math.max(5, Math.round(14 * density));
    const [cx, cy, pr = 1] = pts[0];
    const wLoc = Math.max(1, W * pr), rSub = Math.max(0.25, wLoc * 0.10);
    for (let k = 0; k < count; k++) {
      const len = wLoc * (0.15 + 0.45 * (scribbleRand(k, 1, sInt) ** 1.3));
      const ang = scribbleRand(k, 2, sInt) * Math.PI * 2;
      const maxR = Math.max(0, 0.40 * wLoc - 0.45 * len);
      const rad = Math.sqrt(scribbleRand(k, 3, sInt)) * maxR;
      const aOff = scribbleRand(k, 4, sInt) * Math.PI * 2;
      const mx = cx + Math.cos(aOff) * rad, my = cy + Math.sin(aOff) * rad;
      const dx = Math.cos(ang) * len * 0.5, dy = Math.sin(ang) * len * 0.5;
      out.push([mx - dx, my - dy, mx + dx, my + dy, rSub, pr]);
    }
    return out;
  }

  const isClosed = pts.length >= 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= Math.max(1, W * 0.25);
  const taperLen = !isClosed && brush.taper > 0 ? Math.max(W, L * brush.taper * 0.5) : 0;
  const cornerBlend = W * 0.32;
  let segIdx = 0;
  const sampleAt = (sRaw) => {
    const s = Math.max(0, Math.min(L, sRaw));
    while (segIdx < pts.length - 2 && cum[segIdx + 1] < s) segIdx++;
    while (segIdx > 0 && cum[segIdx] > s) segIdx--;
    const a = pts[segIdx], b = pts[segIdx + 1];
    const s0 = cum[segIdx], s1 = cum[segIdx + 1], sl = s1 - s0;
    const t = sl > 1e-6 ? (s - s0) / sl : 0;
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    const pr = (a[2] ?? 1) + ((b[2] ?? 1) - (a[2] ?? 1)) * t;
    let [tx, ty] = tangents[segIdx];
    const blendR = Math.min(cornerBlend, sl * 0.45);
    if (blendR > 1e-4) {
      if (s - s0 < blendR && (segIdx > 0 || isClosed)) {
        const prevT = tangents[segIdx > 0 ? segIdx - 1 : tangents.length - 1];
        const w = 0.5 * (1 - (s - s0) / blendR);
        tx = tx * (1 - w) + prevT[0] * w;
        ty = ty * (1 - w) + prevT[1] * w;
      } else if (s1 - s < blendR && (segIdx < tangents.length - 1 || isClosed)) {
        const nextT = tangents[segIdx < tangents.length - 1 ? segIdx + 1 : 0];
        const w = 0.5 * (1 - (s1 - s) / blendR);
        tx = tx * (1 - w) + nextT[0] * w;
        ty = ty * (1 - w) + nextT[1] * w;
      }
      const tl = Math.hypot(tx, ty);
      if (tl > 1e-6) { tx /= tl; ty /= tl; } else { [tx, ty] = tangents[segIdx]; }
    }
    return { x, y, tx, ty, pr };
  };

  const strokesPerW = 16 * density;
  const meanStep = W / strokesPerW;
  const sPad = isClosed ? 0 : W * 0.20;
  const sStart = -sPad, sEnd = L + sPad;
  const rCap = W * 0.36;
  let s = sStart + scribbleRand(0, 0, sInt) * meanStep;
  let k = 0;
  while (s <= sEnd && k < 250000) {
    const uStep = Math.max(0.03, Math.min(0.995, scribbleRand(k, 1, sInt)));
    const sLookup = isClosed ? ((s % L) + L) % L : s;
    const { x, y, tx, ty, pr } = sampleAt(sLookup);
    const taperMul = taperLen ? Math.sqrt(Math.max(0.04, Math.min(1, Math.max(0, s) / taperLen, Math.max(0, L - s) / taperLen))) : 1;
    const wLoc = Math.max(1, W * pr * taperMul);
    const rSub = Math.max(0.25, wLoc * 0.10);
    const len = wLoc * (0.15 + 0.45 * (scribbleRand(k, 2, sInt) ** 1.3));

    const zAng = scribbleRand(k, 3, sInt) * 2 - 1;
    const maxAngle = Math.min(Math.PI * 0.5, 1.40 * rough);
    const dTheta = (zAng < 0 ? -1 : 1) * (Math.abs(zAng) ** 1.65) * maxAngle;
    const ca = Math.cos(dTheta), sa = Math.sin(dTheta);
    const dirX = tx * ca - ty * sa, dirY = tx * sa + ty * ca;

    let capScale = 1;
    if (!isClosed && !taperLen) {
      if (s < rCap) {
        const u = Math.min(1, Math.max(0, (rCap - s) / (rCap + sPad)));
        capScale = Math.sqrt(Math.max(0.05, 1 - u * u));
      } else if (s > L - rCap) {
        const u = Math.min(1, Math.max(0, (s - (L - rCap)) / (rCap + sPad)));
        capScale = Math.sqrt(Math.max(0.05, 1 - u * u));
      }
    }

    const spread = 0.28 + 0.13 * Math.min(2.2, rough);
    const halfSpan = Math.max(wLoc * 0.02, wLoc * spread * capScale - 0.48 * len * Math.abs(sa));
    const uOff = scribbleRand(k, 4, sInt) * 2 - 1;
    const fray = rough > 0 && scribbleRand(k, 5, sInt) < 0.16 * Math.min(2, rough)
      ? 1 + 0.16 * rough * scribbleRand(k, 6, sInt)
      : 1;
    const vOff = uOff * halfSpan * fray;

    const sJit = (scribbleRand(k, 7, sInt) - 0.5) * meanStep * 1.1;
    const nx = -ty, ny = tx;
    const mx = x + tx * sJit + nx * vOff;
    const my = y + ty * sJit + ny * vOff;
    const hx = dirX * len * 0.5, hy = dirY * len * 0.5;
    out.push([mx - hx, my - hy, mx + hx, my + hy, rSub, pr]);

    s += meanStep * (-Math.log(uStep)) * Math.max(0.35, pr * taperMul);
    k++;
  }
  return out;
}

export const MAX_LAYERS = 32;

export class Canvas {
  constructor(width, height, background = [0, 0, 0, 0]) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
      throw new Error(`Canvas size must be whole numbers from 1 to ${MAX_SIDE}, got ${width}x${height}`);
    }
    this.width = width;
    this.height = height;
    const data = new Uint8ClampedArray(width * height * 4);
    const bg = parseColor(background);
    if (bg[3] > 0) for (let i = 0; i < data.length; i += 4) data.set(bg, i);
    // Layers bottom to top. Layer objects are replaced, never mutated in place, so undo entries and frames can share them.
    // paper: the color the eraser brings the background layer back to; ops: brush/shape commands held on this layer.
    this.layers = [{ name: 'Background', visible: true, opacity: 1, data, ops: [], ...(bg[3] > 0 && { paper: bg }) }];
    this.active = 0;
    this.history = [];
    this.redoHistory = [];
    this.selection = null;
    this.strokeCount = 0;
  }

  /** Pixels of the active layer: every drawing operation paints here. */
  get data() { return this.layers[this.active].data; }
  set data(v) { this.layers[this.active] = { ...this.layers[this.active], data: v }; }

  /** Fork the current layers with fresh undo history. Drawing must snapshot before writing shared pixels. */
  fork() {
    return Object.assign(Object.create(Canvas.prototype), this, { layers: this.layers.slice(), history: [], redoHistory: [], selection: null });
  }

  /**
   * Remember the current state for undo. Cheap: it keeps references to the layer objects.
   * draw=true (before painting) gives the active layer a fresh pixel copy, so only that one layer is copied.
   */
  snapshot(draw = true, layer = this.active) {
    this.history.push({ width: this.width, height: this.height, layers: this.layers.slice(), active: this.active, selection: this.selection });
    this.redoHistory = [];
    if (this.history.length > UNDO_LIMIT) this.history.shift();
    if (draw) this.layers[layer] = { ...this.layers[layer], data: this.layers[layer].data.slice() };
    while (this.history.length > 1 && this.undoBytes() > UNDO_BYTES) this.history.shift();
  }

  /** Bytes of raw pixels only the undo/redo history keeps alive. */
  undoBytes() {
    const live = new Set(this.layers.map((l) => l.data)), seen = new Set();
    let n = 0;
    for (const stack of [this.history, this.redoHistory || []]) {
      for (const h of stack) for (const l of h.layers) if (l.data && !live.has(l.data) && !seen.has(l.data)) { seen.add(l.data); n += l.data.byteLength; }
    }
    return n;
  }

  /**
   * Compress every layer and undo/redo step (an animation frame that is not selected). Layer objects are replaced, not changed,
   * so forks that share them keep their pixels. Returns the packed byte count.
   */
  pack() {
    if (this.packed) return 0;
    const done = new Map();
    const p = (l) => {
      if (!l.data) return l;
      if (!done.has(l)) {
        let z = packedOf.get(l.data);
        if (!z) { z = deflateSync(l.data, { level: 1 }); packedOf.set(l.data, z); }
        const { data, ...rest } = l;
        done.set(l, { ...rest, z });
      }
      return done.get(l);
    };
    this.layers = this.layers.map(p);
    this.history = this.history.map((h) => ({ ...h, layers: h.layers.map(p) }));
    this.redoHistory = (this.redoHistory || []).map((h) => ({ ...h, layers: h.layers.map(p) }));
    this.packed = true;
    let n = 0;
    for (const l of done.values()) n += l.z.length;
    return n;
  }

  /** Inflate what pack compressed, so the canvas can be drawn on again. */
  unpack() {
    if (!this.packed) return;
    const done = new Map(), raw = new Map();
    const u = (l) => {
      if (l.data) return l;
      if (!done.has(l)) {
        if (!raw.has(l.z)) raw.set(l.z, layerPixels(l));
        const { z, ...rest } = l;
        done.set(l, { ...rest, data: raw.get(l.z) });
      }
      return done.get(l);
    };
    this.layers = this.layers.map(u);
    this.history = this.history.map((h) => ({ ...h, layers: h.layers.map(u) }));
    this.redoHistory = (this.redoHistory || []).map((h) => ({ ...h, layers: h.layers.map(u) }));
    this.packed = false;
  }

  /** Run fn with layer i active (one undo step), then give the previous layer back. */
  onLayer(i, fn) {
    const prev = this.active;
    this.snapshot(true, i);
    this.active = i;
    try { return fn(); } finally { this.active = prev; }
  }

  /** What erasing leaves on the active layer: its paper color on the background layer, else transparent. */
  eraseColor() { return this.layers[this.active].paper ? [...this.layers[this.active].paper] : [0, 0, 0, 0]; }

  /** Erase the whole active layer. */
  clearLayer() {
    const d = this.data, p = this.eraseColor();
    if (p[3] === 0) d.fill(0); else for (let i = 0; i < d.length; i += 4) d.set(p, i);
    this.layers[this.active] = { ...this.layers[this.active], ops: [] };
  }

  /** Append one brush/shape/fill/erase operation to a layer's held operation list (recording alphaLock state at draw time). */
  pushOp(op, index = this.active) {
    const l = this.layers[index];
    const stamped = l.alphaLock && op.alphaLock == null ? { ...op, alphaLock: true } : op;
    this.layers[index] = { ...l, ops: [...(l.ops || []), stamped] };
  }

  undo() {
    const prev = this.history.pop();
    if (!prev) return false;
    (this.redoHistory ||= []).push({ width: this.width, height: this.height, layers: this.layers.slice(), active: this.active, selection: this.selection });
    if (this.redoHistory.length > UNDO_LIMIT) this.redoHistory.shift();
    if (prev.width != null) this.width = prev.width;
    if (prev.height != null) this.height = prev.height;
    this.layers = prev.layers;
    this.active = prev.active;
    this.selection = prev.selection ?? null;
    return true;
  }

  redo() {
    const next = (this.redoHistory || []).pop();
    if (!next) return false;
    this.history.push({ width: this.width, height: this.height, layers: this.layers.slice(), active: this.active, selection: this.selection });
    if (this.history.length > UNDO_LIMIT) this.history.shift();
    if (next.width != null) this.width = next.width;
    if (next.height != null) this.height = next.height;
    this.layers = next.layers;
    this.active = next.active;
    this.selection = next.selection ?? null;
    return true;
  }

  /** Move a layer to a new position in the stack (index, 'up', 'down', 'top', 'bottom', or { above | below }). */
  moveLayer(ref, target) {
    const from = this.layerIndex(ref);
    const n = this.layers.length;
    let to = from;
    if (target === 'up') to = Math.min(n - 1, from + 1);
    else if (target === 'down') to = Math.max(0, from - 1);
    else if (target === 'top') to = n - 1;
    else if (target === 'bottom') to = 0;
    else if (target && typeof target === 'object') {
      if (target.above != null) {
        const idx = this.layerIndex(target.above);
        to = from < idx ? idx : idx + 1;
      } else if (target.below != null) {
        const idx = this.layerIndex(target.below);
        to = from < idx ? idx - 1 : idx;
      }
    } else if (Number.isInteger(+target)) {
      to = Math.max(0, Math.min(n - 1, +target));
    } else {
      throw new Error('Pass to (index, "up", "down", "top", "bottom"), above, or below');
    }
    if (to === from) return from;
    this.snapshot(false);
    const activeLayer = this.layers[this.active];
    const [moved] = this.layers.splice(from, 1);
    this.layers.splice(to, 0, moved);
    this.active = this.layers.indexOf(activeLayer);
    return to;
  }

  /** Duplicate a layer (pixels, ops, blendMode, opacity, flags) right above the source and make it active. */
  duplicateLayer(ref, customName) {
    if (this.layers.length >= MAX_LAYERS) throw new Error(`At most ${MAX_LAYERS} layers`);
    const i = this.layerIndex(ref), src = this.layers[i];
    let name = customName ? String(customName).trim() : `${src.name} copy`;
    let k = 2;
    while (this.layers.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
      name = customName ? `${String(customName).trim()} ${k++}` : `${src.name} copy ${k++}`;
    }
    this.snapshot(false);
    const { z: _z, paper: _paper, ...rest } = src;
    const copy = { ...rest, name, data: layerPixels(src).slice(), ops: [...(src.ops || [])] };
    const at = i + 1;
    this.layers.splice(at, 0, copy);
    this.active = at;
    return at;
  }

  /** Apply Procreate-style color/filter adjustments (HSL, contrast, blur, noise, invert, grayscale, posterize, gradientMap) to a layer. */
  adjustLayer(ref, opts = {}) {
    const i = this.layerIndex(ref), l = this.layers[i];
    this.snapshot(false);
    const next = adjustPixels(layerPixels(l), this.width, this.height, { parseColor: (col) => parseColor(col), ...opts }, this.selection, !!l.alphaLock);
    this.layers[i] = { ...l, data: next, ops: [] };
    return i;
  }

  /** Build, combine, invert or clear a per-pixel Float32Array selection mask (0..1) on the canvas. */
  setSelection(opts = {}) {
    const { clear = false, invert = false, shape, fromLayer, magicWand, feather = 0, op = 'replace' } = opts;
    if (clear) {
      this.selection = null;
      return { active: false, pixels: 0 };
    }
    const W = this.width, H = this.height, N = W * H;
    let incoming = null;

    if (fromLayer != null) {
      const li = this.layerIndex(fromLayer);
      const px = layerPixels(this.layers[li]);
      incoming = new Float32Array(N);
      for (let p = 0; p < N; p++) incoming[p] = px[p * 4 + 3] / 255;
    } else if (magicWand) {
      const mx = Math.floor(+magicWand.x), my = Math.floor(+magicWand.y);
      const tol = +(magicWand.tolerance ?? 16);
      const sample = magicWand.sampleAll ? this.composite() : layerPixels(this.layers[this.layerIndex(magicWand.layer)]);
      const seed = this.getPixel(mx, my, sample);
      const seen = new Uint8Array(N);
      incoming = new Float32Array(N);
      const stack = [my * W + mx];
      seen[my * W + mx] = 1;
      while (stack.length) {
        const p = stack.pop(), o = p * 4;
        if (Math.abs(sample[o] - seed[0]) > tol || Math.abs(sample[o + 1] - seed[1]) > tol ||
            Math.abs(sample[o + 2] - seed[2]) > tol || Math.abs(sample[o + 3] - seed[3]) > tol) continue;
        incoming[p] = 1;
        const px = p % W, py = (p / W) | 0;
        if (px > 0 && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
        if (px < W - 1 && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
        if (py > 0 && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
        if (py < H - 1 && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
      }
    } else if (shape) {
      const g = shapeGeometry(shape, opts, opts.points);
      incoming = new Float32Array(N);
      const r = rasterizeShapeMask(g, W, H, 1);
      if (r) {
        const { mask, x0, y0, w, h } = r;
        for (let y = 0; y < h; y++) {
          incoming.set(mask.subarray(y * w, y * w + w), (y0 + y) * W + x0);
        }
      }
    }

    if (incoming && feather > 0) incoming = blurAlpha(incoming, W, H, feather);

    let next;
    if (incoming) {
      if (!this.selection || op === 'replace') {
        next = incoming;
      } else {
        next = new Float32Array(N);
        const cur = this.selection;
        for (let p = 0; p < N; p++) {
          if (op === 'add') next[p] = Math.min(1, cur[p] + incoming[p]);
          else if (op === 'subtract') next[p] = Math.max(0, cur[p] - incoming[p]);
          else if (op === 'intersect') next[p] = Math.min(cur[p], incoming[p]);
          else next[p] = incoming[p];
        }
      }
    } else if (invert && this.selection) {
      next = this.selection.slice();
    } else {
      throw new Error('Pass shape, fromLayer, magicWand, invert=true (with an active selection), or clear=true');
    }

    if (invert) {
      for (let p = 0; p < N; p++) next[p] = 1 - next[p];
    }
    let count = 0;
    for (let p = 0; p < N; p++) if (next[p] > 0.01) count++;
    this.selection = next;
    return { active: true, pixels: count, percent: +((count / N) * 100).toFixed(1) };
  }

  /** Canvas-wide actions: flip ('horizontal'|'vertical'), rotate (90|180|270|-90), crop, or resize ('scale'|'canvas'). */
  transformCanvas({ flip, rotate, crop, resize } = {}) {
    const oldW = this.width, oldH = this.height;
    let newW = oldW, newH = oldH;
    let mode = null;

    if (flip) {
      if (flip !== 'horizontal' && flip !== 'vertical') throw new Error('flip must be "horizontal" or "vertical"');
      mode = 'flip';
    } else if (rotate != null) {
      const degNorm = ((Math.round(+rotate) % 360) + 360) % 360;
      if (![90, 180, 270].includes(degNorm)) throw new Error('rotate must be 90, 180, 270 or -90');
      mode = `rot${degNorm}`;
      if (degNorm === 90 || degNorm === 270) { newW = oldH; newH = oldW; }
    } else if (crop) {
      const cx = Math.floor(+crop.x || 0), cy = Math.floor(+crop.y || 0);
      const cw = Math.round(+crop.width), ch = Math.round(+crop.height);
      if (!Number.isInteger(cw) || !Number.isInteger(ch) || cw < 1 || ch < 1 || cw > MAX_SIDE || ch > MAX_SIDE) {
        throw new Error(`crop width and height must be integers 1..${MAX_SIDE}`);
      }
      newW = cw; newH = ch; mode = 'crop';
      crop = { x: cx, y: cy, width: cw, height: ch };
    } else if (resize) {
      const rw = Math.round(+resize.width), rh = Math.round(+resize.height);
      if (!Number.isInteger(rw) || !Number.isInteger(rh) || rw < 1 || rh < 1 || rw > MAX_SIDE || rh > MAX_SIDE) {
        throw new Error(`resize width and height must be integers 1..${MAX_SIDE}`);
      }
      newW = rw; newH = rh;
      mode = resize.mode === 'canvas' ? 'resize_canvas' : 'resize_scale';
    } else {
      throw new Error('Pass flip, rotate, crop, or resize');
    }

    this.snapshot(false);
    const oldLayers = this.layers;
    this.width = newW;
    this.height = newH;
    this.selection = null;

    const anchorOff = (anchor = 'center') => {
      const dx = newW - oldW, dy = newH - oldH;
      const ax = anchor.includes('left') ? 0 : anchor.includes('right') ? dx : Math.floor(dx / 2);
      const ay = anchor.includes('top') ? 0 : anchor.includes('bottom') ? dy : Math.floor(dy / 2);
      return [ax, ay];
    };

    this.layers = oldLayers.map((l) => {
      const fresh = new Uint8ClampedArray(newW * newH * 4);
      if (l.paper && l.paper[3] > 0) for (let i = 0; i < fresh.length; i += 4) fresh.set(l.paper, i);
      return { ...l, data: fresh };
    });

    oldLayers.forEach((l, li) => {
      const src = layerPixels(l);
      if (l.ops?.length) {
        let nextOps;
        if (mode === 'flip') {
          nextOps = transformOps(l.ops, {
            dx: 0, dy: 0,
            scaleX: flip === 'horizontal' ? -1 : 1,
            scaleY: flip === 'vertical' ? -1 : 1,
            rotate: 0, ax: oldW / 2, ay: oldH / 2,
          });
        } else if (mode === 'rot90') {
          nextOps = transformOps(l.ops, { dx: (newW - oldW) / 2, dy: (newH - oldH) / 2, scaleX: 1, scaleY: 1, rotate: 90, ax: oldW / 2, ay: oldH / 2 });
        } else if (mode === 'rot180') {
          nextOps = transformOps(l.ops, { dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotate: 180, ax: oldW / 2, ay: oldH / 2 });
        } else if (mode === 'rot270') {
          nextOps = transformOps(l.ops, { dx: (newW - oldW) / 2, dy: (newH - oldH) / 2, scaleX: 1, scaleY: 1, rotate: -90, ax: oldW / 2, ay: oldH / 2 });
        } else if (mode === 'crop') {
          nextOps = transformOps(l.ops, { dx: -crop.x, dy: -crop.y, scaleX: 1, scaleY: 1, rotate: 0, ax: 0, ay: 0 });
        } else if (mode === 'resize_scale') {
          nextOps = transformOps(l.ops, { dx: 0, dy: 0, scaleX: newW / oldW, scaleY: newH / oldH, rotate: 0, ax: 0, ay: 0 });
        } else {
          const [ox, oy] = anchorOff(resize.anchor || 'center');
          nextOps = transformOps(l.ops, { dx: ox, dy: oy, scaleX: 1, scaleY: 1, rotate: 0, ax: 0, ay: 0 });
        }
        this.replayOps(li, nextOps);
        return;
      }

      const dst = this.layers[li].data;
      if (mode === 'flip') {
        for (let y = 0; y < oldH; y++) {
          const dy = flip === 'vertical' ? oldH - 1 - y : y;
          for (let x = 0; x < oldW; x++) {
            const dx = flip === 'horizontal' ? oldW - 1 - x : x;
            const s = (y * oldW + x) * 4, d = (dy * newW + dx) * 4;
            dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
          }
        }
      } else if (mode === 'rot90' || mode === 'rot180' || mode === 'rot270') {
        for (let y = 0; y < oldH; y++) {
          for (let x = 0; x < oldW; x++) {
            let dx = x, dy = y;
            if (mode === 'rot90') { dx = oldH - 1 - y; dy = x; }
            else if (mode === 'rot180') { dx = oldW - 1 - x; dy = oldH - 1 - y; }
            else { dx = y; dy = oldW - 1 - x; }
            const s = (y * oldW + x) * 4, d = (dy * newW + dx) * 4;
            dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
          }
        }
      } else if (mode === 'crop') {
        for (let y = 0; y < newH; y++) {
          const sy = y + crop.y;
          if (sy < 0 || sy >= oldH) continue;
          for (let x = 0; x < newW; x++) {
            const sx = x + crop.x;
            if (sx < 0 || sx >= oldW) continue;
            const s = (sy * oldW + sx) * 4, d = (y * newW + x) * 4;
            dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
          }
        }
      } else if (mode === 'resize_canvas') {
        const [ox, oy] = anchorOff(resize.anchor || 'center');
        for (let y = 0; y < oldH; y++) {
          const dy = y + oy;
          if (dy < 0 || dy >= newH) continue;
          for (let x = 0; x < oldW; x++) {
            const dx = x + ox;
            if (dx < 0 || dx >= newW) continue;
            const s = (y * oldW + x) * 4, d = (dy * newW + dx) * 4;
            dst[d] = src[s]; dst[d + 1] = src[s + 1]; dst[d + 2] = src[s + 2]; dst[d + 3] = src[s + 3];
          }
        }
      } else {
        // Bilinear scale
        const prevAct = this.active;
        this.active = li;
        if (!l.paper) dst.fill(0);
        this.blitImage(src, oldW, oldH, { x: 0, y: 0, width: newW, height: newH, opacity: 1, filter: resize.filter || 'bilinear' });
        this.active = prevAct;
      }
      this.layers[li] = { ...this.layers[li], data: dst, ops: [] };
    });
    return { width: this.width, height: this.height };
  }

  /** Resolve a layer by index or name (case-insensitive); default the active layer. */
  layerIndex(ref) {
    if (ref == null || ref === '') return this.active;
    if (Number.isInteger(+ref) && String(ref).trim() !== '' && this.layers[+ref]) return +ref;
    const i = this.layers.findIndex((l) => l.name.toLowerCase() === String(ref).trim().toLowerCase());
    if (i < 0) throw new Error(`No layer "${ref}". Layers: ${this.layers.map((l, k) => `${k}:${l.name}`).join(', ')}`);
    return i;
  }

  addLayer(name, opacity = 1, { blendMode = 'normal', alphaLock = false, clipToBelow = false } = {}) {
    if (this.layers.length >= MAX_LAYERS) throw new Error(`At most ${MAX_LAYERS} layers`);
    if (!BLEND_MODES.includes(blendMode)) throw new Error(`Unknown blendMode "${blendMode}". Choose one of: ${BLEND_MODES.join(', ')}`);
    name = String(name || `Layer ${this.layers.length}`).trim();
    if (this.layers.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw new Error(`A layer named "${name}" already exists`);
    this.snapshot(false);
    const at = this.active + 1;
    this.layers.splice(at, 0, {
      name, visible: true, opacity: clamp01(opacity),
      ...(blendMode !== 'normal' && { blendMode }),
      ...(alphaLock && { alphaLock: true }),
      ...(clipToBelow && { clipToBelow: true }),
      data: new Uint8ClampedArray(this.width * this.height * 4), ops: [],
    });
    this.active = at;
    return at;
  }

  selectLayer(ref) { this.active = this.layerIndex(ref); return this.active; }

  setLayer(ref, { visible, opacity, name, blendMode, alphaLock, clipToBelow } = {}) {
    const i = this.layerIndex(ref), l = this.layers[i];
    if (name != null && this.layers.some((o, k) => k !== i && o.name.toLowerCase() === String(name).trim().toLowerCase())) throw new Error(`A layer named "${name}" already exists`);
    if (blendMode != null && !BLEND_MODES.includes(blendMode)) throw new Error(`Unknown blendMode "${blendMode}". Choose one of: ${BLEND_MODES.join(', ')}`);
    this.snapshot(false);
    const next = {
      ...l,
      ...(visible != null && { visible: !!visible }),
      ...(opacity != null && { opacity: clamp01(opacity) }),
      ...(name != null && { name: String(name).trim() }),
    };
    if (blendMode != null) { if (blendMode === 'normal') delete next.blendMode; else next.blendMode = blendMode; }
    if (alphaLock != null) { if (!alphaLock) delete next.alphaLock; else next.alphaLock = true; }
    if (clipToBelow != null) { if (!clipToBelow) delete next.clipToBelow; else next.clipToBelow = true; }
    this.layers[i] = next;
    return i;
  }

  deleteLayer(ref) {
    const i = this.layerIndex(ref);
    if (this.layers.length === 1) throw new Error('Cannot delete the only layer');
    this.snapshot(false);
    this.layers.splice(i, 1);
    if (this.active >= i && this.active > 0) this.active--;
    return i;
  }

  /** Merge a layer into the one below it (keeps the lower layer's name). */
  mergeDown(ref) {
    const i = this.layerIndex(ref);
    if (i === 0) throw new Error(`"${this.layers[0].name}" is the bottom layer; nothing to merge into`);
    const top = this.layers[i], below = this.layers[i - 1];
    if (!top.visible) throw new Error(`"${top.name}" is hidden. Show it (set_layer visible=true) or delete it first`);
    this.snapshot(false);
    const belowPx = layerPixels(below), data = belowPx.slice();
    let clipAlpha = null;
    if (top.clipToBelow) {
      clipAlpha = new Uint8Array(this.width * this.height);
      for (let p = 0; p < clipAlpha.length; p++) clipAlpha[p] = belowPx[p * 4 + 3];
    }
    over(data, layerPixels(top), top.opacity, top.blendMode || 'normal', clipAlpha);
    this.layers.splice(i - 1, 2, { ...below, data, ops: [] });
    if (this.active >= i) this.active--;
    return i - 1;
  }

  /** Flatten all visible layers into one; hidden layers are dropped. */
  flatten() {
    this.snapshot(false);
    const data = this.composite();
    const { name, paper } = this.layers[0];
    this.layers = [{ name, visible: true, opacity: 1, data: data === this.layers[0].data ? data.slice() : data, ops: [], ...(paper && { paper }) }];
    this.active = 0;
  }

  /** The picture as seen: visible layers composited bottom to top, respecting blend modes and clipping masks. */
  composite() {
    const hasSpecial = this.layers.some((l) => (l.blendMode && l.blendMode !== 'normal') || l.clipToBelow);
    if (!hasSpecial) {
      const shown = this.layers.filter((l) => l.visible && l.opacity > 0);
      if (shown.length === 1 && shown[0].opacity === 1) return layerPixels(shown[0]);
      const first = shown[0]?.opacity === 1 ? shown.shift() : null;
      const out = first ? (first.data ? first.data.slice() : layerPixels(first)) : new Uint8ClampedArray(this.width * this.height * 4);
      for (const l of shown) over(out, layerPixels(l), l.opacity);
      return out;
    }
    const out = new Uint8ClampedArray(this.width * this.height * 4);
    let baseLayer = null, baseAlpha = null;
    for (let i = 0; i < this.layers.length; i++) {
      const l = this.layers[i];
      if (!l.clipToBelow || i === 0) {
        baseLayer = l.visible && l.opacity > 0 ? l : null;
        baseAlpha = null;
        if (!baseLayer) continue;
        over(out, layerPixels(l), l.opacity, l.blendMode || 'normal', null);
      } else {
        if (!baseLayer || !l.visible || l.opacity <= 0) continue;
        if (!baseAlpha) {
          const bp = layerPixels(baseLayer), bop = baseLayer.opacity;
          baseAlpha = new Uint8Array(this.width * this.height);
          for (let p = 0; p < baseAlpha.length; p++) baseAlpha[p] = Math.round(bp[p * 4 + 3] * bop);
        }
        over(out, layerPixels(l), l.opacity, l.blendMode || 'normal', baseAlpha);
      }
    }
    return out;
  }

  layerInfo() {
    return this.layers.map((l, i) => ({
      index: i, name: l.name, visible: l.visible, opacity: l.opacity, active: i === this.active,
      ...(l.blendMode && l.blendMode !== 'normal' && { blendMode: l.blendMode }),
      ...(l.alphaLock && { alphaLock: true }),
      ...(l.clipToBelow && { clipToBelow: true }),
      ...(l.ops?.length && { ops: l.ops.length }),
    }));
  }

  /** Read one pixel of the given buffer (default: the active layer). */
  getPixel(x, y, data = this.data) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) throw new Error(`Pixel (${x}, ${y}) is outside the ${this.width}x${this.height} canvas`);
    const i = (y * this.width + x) * 4;
    return Array.from(data.subarray(i, i + 4));
  }

  /** Composite color over pixel i with coverage c (0..1), or erase when erase=true (respecting selection, paper and alphaLock). */
  blend(i, color, c, erase) {
    if (this.selection) {
      c *= this.selection[i >> 2];
      if (c <= 0) return;
    }
    const d = this.data, layer = this.layers[this.active];
    if (layer.alphaLock) {
      if (d[i + 3] === 0) return;
      if (erase) {
        if (!layer.paper) return;
        color = layer.paper;
      }
      const t = Math.min(1, color[3] * (1 / 255) * c);
      if (t <= 0) return;
      const u = 1 - t;
      d[i] = d[i] * u + color[0] * t;
      d[i + 1] = d[i + 1] * u + color[1] * t;
      d[i + 2] = d[i + 2] * u + color[2] * t;
      return;
    }
    if (erase) {
      const paper = layer.paper;
      if (paper) { color = paper; } else {
        const na = d[i + 3] * (1 - c);
        d[i + 3] = na;
        if (d[i + 3] === 0) d[i] = d[i + 1] = d[i + 2] = 0;
        return;
      }
    }
    const sa = color[3] * (1 / 255) * c;
    if (sa <= 0) return;
    const d3 = d[i + 3];
    if (d3 === 0 || sa >= 1) {
      d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = sa * 255;
      return;
    }
    const da1 = d3 * (1 / 255) * (1 - sa), oa = sa + da1, invOa = 1 / oa;
    d[i] = (color[0] * sa + d[i] * da1) * invOa;
    d[i + 1] = (color[1] * sa + d[i + 1] * da1) * invOa;
    d[i + 2] = (color[2] * sa + d[i + 2] * da1) * invOa;
    d[i + 3] = oa * 255;
  }

  /** Apply a coverage mask (Float32Array over a bbox) once, so overlaps in one stroke don't accumulate. */
  applyMask(mask, x0, y0, w, h, color, erase) {
    const W = this.width;
    for (let y = 0; y < h; y++) {
      const rowOff = y * w, dstRow = (y0 + y) * W + x0;
      for (let x = 0; x < w; x++) {
        const c = mask[rowOff + x];
        if (c > 0) this.blend((dstRow + x) * 4, color, c > 1 ? 1 : c, erase);
      }
    }
  }

  /**
   * Draw a polyline with a brush. points: [[x,y], ...] or [[x,y,pressure], ...] in pixel coordinates.
   * The brush builds one coverage mask for the whole stroke (so overlaps don't darken), then paints, erases or mixes with it.
   */
  stroke(points, brush, color, seedOverride) {
    if (!Array.isArray(points) || points.length === 0) throw new Error('stroke needs at least one [x, y] point');
    let hasPressure = false;
    const pts = points.map((p) => {
      const [x, y, pr] = Array.isArray(p) ? p : [p?.x, p?.y, p?.pressure];
      if (!Number.isFinite(+x) || !Number.isFinite(+y)) throw new Error(`Invalid point ${JSON.stringify(p)}`);
      if (pr != null) {
        const clamped = Math.max(0.05, Math.min(1, +pr));
        if (clamped < 0.999) hasPressure = true;
        return [+x, +y, clamped];
      }
      return [+x, +y, 1];
    });
    const r = Math.max(0.5, brush.size / 2);
    const glowR = brush.glow ? r * (1 + 2 * brush.glow) : r;
    const scribblePad = brush.scribble ? brush.size * (0.65 + 0.25 * Math.max(0, +(brush.roughness ?? 1) - 1)) + 2 : 0;
    const pad = (brush.scribble ? scribblePad : brush.spacing ? r + (brush.scatter || 0) * brush.size : glowR) + 1;
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])) - pad));
    const x1 = Math.min(this.width, Math.ceil(Math.max(...pts.map((p) => p[0])) + pad));
    const y1 = Math.min(this.height, Math.ceil(Math.max(...pts.map((p) => p[1])) + pad));
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, i) => [pts[i], p]);
    const seed = seedOverride ?? brush.seed ?? ++this.strokeCount;
    if (x1 <= x0 || y1 <= y0) return 0;
    const w = x1 - x0, h = y1 - y0, n = w * h;
    const m = { mask: new Float32Array(n), x0, y0, w, h, pts, segs, hasPressure,
      u: brush.rainbow ? new Float32Array(n) : null, seg: brush.mode === 'smudge' ? new Int32Array(n).fill(-1) : null, core: brush.glow ? new Float32Array(n) : null };
    if (brush.scribble) this.scribbleMask(m, brush, seed);
    else if (brush.spacing) this.stampMask(m, brush, r, seed);
    else this.sweepMask(m, brush, r, glowR);
    const { mask } = m;
    if (brush.spray) for (let i = 0; i < n; i++) if (mask[i] > 0 && hash(x0 + (i % w), y0 + ((i / w) | 0), seed) > brush.spray) mask[i] = 0;
    const op = brush.opacity;
    if (op < 1) for (let i = 0; i < n; i++) mask[i] *= op;
    if (brush.mode) this.mixMask(m, brush);
    else if (brush.rainbow || brush.glow) this.paintMask(m, brush, color);
    else this.applyMask(mask, x0, y0, w, h, color, !!brush.erase);
    return segs.length;
  }

  /** Coverage of a brush tip dragged along the segments (round, square or flat nib), with pressure, taper, dashes, bristles and glow. */
  sweepMask(m, brush, r, glowR) {
    const { mask, x0, y0, w, h, segs, hasPressure, u: uBuf, seg: segBuf, core: coreBuf } = m;
    const x1 = x0 + w, y1 = y0 + h, pad = glowR + 1;
    // A flat nib is an ellipse; sweeping it is affine-invariant, so map space so the nib becomes a circle.
    const flat = brush.tip === 'flat';
    const th = ((brush.angle ?? 45) * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th), invK = 1 / Math.max(0.05, brush.aspect ?? 0.3);
    const square = brush.tip === 'square';
    // Arc length along the path (canvas pixels) drives taper, dashes and dry bristles.
    const segCount = segs.length;
    const lens = new Float64Array(segCount), cum = new Float64Array(segCount);
    let L = 0;
    for (let i = 0; i < segCount; i++) {
      const [a, b] = segs[i];
      cum[i] = L;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      lens[i] = l;
      L += l;
    }
    const taperLen = brush.taper && L > 0 ? Math.max(r * 2, L * brush.taper * 0.5) : 0;
    const invTaperLen = taperLen ? 1 / taperLen : 0;
    const invL = L ? 1 / L : 0;
    const dashOn = brush.dash ? brush.dash[0] * brush.size : 0, period = brush.dash ? (brush.dash[0] + brush.dash[1]) * brush.size : 0;
    const nb = brush.bristles || 0, dryStep = Math.max(1, r * 0.6), invDryStep = 1 / dryStep;
    const pOp = brush.pressureOpacity ? (typeof brush.pressureOpacity === 'number' ? brush.pressureOpacity : 1) : 0;
    const aliased = !!brush.aliased, hardness = brush.hardness;
    const hasGlow = !!brush.glow, wetEdge = brush.wetEdge || 0, grain = brush.grain || 0, dry = brush.dry || 0;
    const needU = !!(uBuf || nb);
    const needS = !!(taperLen || period || (nb && dry));
    const constRadius = !taperLen && !hasPressure;
    const constInner = Math.min(r * hardness, r - 0.5), constOuter = r + 0.5, constInvBand = 1 / (constOuter - constInner);
    const maxDist = hasGlow ? glowR : r + 0.5;
    const maxDist2 = maxDist * maxDist;

    for (let si = 0; si < segCount; si++) {
      const [a, b] = segs[si];
      const ax0 = a[0], ay0 = a[1], ap = a[2] ?? 1;
      const bx0 = b[0], by0 = b[1], bp = b[2] ?? 1;
      const ax = flat ? ax0 * cos + ay0 * sin : ax0;
      const ay = flat ? (-ax0 * sin + ay0 * cos) * invK : ay0;
      const bx = flat ? bx0 * cos + by0 * sin : bx0;
      const by = flat ? (-bx0 * sin + by0 * cos) * invK : by0;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const invLen2 = len2 ? 1 / len2 : 0;
      const invLen = len2 ? 1 / Math.sqrt(len2) : 0;
      const segLen = lens[si], segCum = cum[si], dp = bp - ap;
      const sx0 = Math.max(x0, Math.floor(Math.min(ax0, bx0) - pad)), sx1 = Math.min(x1, Math.ceil(Math.max(ax0, bx0) + pad));
      const sy0 = Math.max(y0, Math.floor(Math.min(ay0, by0) - pad)), sy1 = Math.min(y1, Math.ceil(Math.max(ay0, by0) + pad));
      for (let y = sy0; y < sy1; y++) {
        const py0 = y + 0.5, rowOff = (y - y0) * w - x0;
        for (let x = sx0; x < sx1; x++) {
          const px0 = x + 0.5;
          const px = flat ? px0 * cos + py0 * sin : px0;
          const py = flat ? (-px0 * sin + py0 * cos) * invK : py0;
          let t = 0;
          if (invLen2) {
            t = ((px - ax) * dx + (py - ay) * dy) * invLen2;
            if (t < 0) t = 0; else if (t > 1) t = 1;
          }
          const ox = px - (ax + t * dx), oy = py - (ay + t * dy);
          let d;
          if (square) {
            const aox = ox < 0 ? -ox : ox, aoy = oy < 0 ? -oy : oy;
            d = aox > aoy ? aox : aoy;
            if (d > maxDist) continue;
          } else {
            const d2 = ox * ox + oy * oy;
            if (d2 >= maxDist2) continue;
            d = Math.sqrt(d2);
          }
          const s = needS ? segCum + t * segLen : 0;
          if (period && s % period > dashOn) continue;
          const pr = hasPressure ? ap + dp * t : 1;
          let rr = r, c;
          if (constRadius) {
            if (aliased) c = d <= r ? 1 : 0;
            else c = d <= constInner ? 1 : d >= constOuter ? 0 : (constOuter - d) * constInvBand;
          } else {
            if (taperLen) {
              const e1 = s * invTaperLen, e2 = (L - s) * invTaperLen;
              let uT = e1 < e2 ? e1 : e2;
              if (uT > 1) uT = 1; else if (uT < 0.03) uT = 0.03;
              rr = r * Math.sqrt(uT);
              if (rr < 0.5) rr = 0.5;
            }
            if (hasPressure) {
              rr *= pr;
              if (rr < 0.5) rr = 0.5;
            }
            if (aliased) c = d <= rr ? 1 : 0;
            else {
              const inner = Math.min(rr * hardness, rr - 0.5), outer = rr + 0.5;
              c = d <= inner ? 1 : d >= outer ? 0 : (outer - d) / (outer - inner);
            }
          }
          let halo = 0;
          if (hasGlow) {
            const gR = hasPressure ? glowR * pr : glowR;
            if (d < gR) halo = (1 - d / gR) ** 1.5 * 0.7;
          }
          if (c <= 0 && halo <= 0) continue;
          let u = 0;
          if (needU) {
            u = (invLen ? (dx * oy - dy * ox) * invLen : ox) / rr;
            if (u < -1) u = -1; else if (u > 1) u = 1;
          }
          if (c > 0) {
            if (pOp > 0 && hasPressure) c *= Math.max(0.05, Math.min(1, pr ** pOp));
            if (wetEdge) c *= 1 - wetEdge * (1 - Math.min(1, d / rr));
            if (grain) c *= 1 - grain * hash(x, y, 7); // fixed seed: the same paper texture for every stroke
            if (nb) {
              const b = Math.min(nb - 1, Math.floor(((u + 1) * 0.5) * nb));
              c *= 0.5 + 0.5 * hash(b, 0, 11);
              if (dry && hash(b, Math.floor(s * invDryStep), 13) < dry * (0.3 + 0.7 * (s * invL))) c = 0;
            }
          }
          const v = c > halo ? c : halo, mi = rowOff + x;
          if (v > mask[mi]) {
            mask[mi] = v;
            if (uBuf) uBuf[mi] = u;
            if (segBuf) segBuf[mi] = si;
          }
          if (coreBuf && c > coreBuf[mi]) coreBuf[mi] = c;
        }
      }
    }
  }

  /** Coverage of separate tip stamps every spacing*size px along the path, each optionally scattered, pressure-scaled and resized. */
  stampMask(m, brush, r, seed) {
    const { mask, x0, y0, w, h, segs, hasPressure } = m;
    const step = Math.max(1, brush.spacing * brush.size), star = brush.tip === 'star';
    const pOp = brush.pressureOpacity ? (typeof brush.pressureOpacity === 'number' ? brush.pressureOpacity : 1) : 0;
    const stamps = [];
    let carry = 0; // distance already walked past the last stamp
    for (const [[ax, ay, ap = 1], [bx, by, bp = 1]] of segs) {
      const len = Math.hypot(bx - ax, by - ay);
      if (!stamps.length) stamps.push([ax, ay, ap]);
      let s = step - carry;
      for (; s <= len; s += step) {
        const u = len > 0 ? s / len : 0;
        stamps.push([ax + (bx - ax) * u, ay + (by - ay) * u, ap + (bp - ap) * u]);
      }
      carry = len - (s - step);
    }
    stamps.forEach(([sx, sy, pr = 1], k) => {
      const rnd = (j) => hash(k, j, seed);
      if (brush.scatter) {
        const a = rnd(1) * 2 * Math.PI, dist = Math.sqrt(rnd(2)) * brush.scatter * brush.size;
        sx += Math.cos(a) * dist; sy += Math.sin(a) * dist;
      }
      const rr = Math.max(0.5, r * (hasPressure ? pr : 1) * (1 - (brush.sizeJitter || 0) * rnd(3)));
      const opMul = pOp > 0 && hasPressure ? Math.max(0.05, Math.min(1, pr ** pOp)) : 1;
      const inner = Math.min(rr * brush.hardness, rr - 0.5), outer = rr + 0.5;
      const bx0 = Math.max(x0, Math.floor(sx - outer)), bx1 = Math.min(x0 + w, Math.ceil(sx + outer));
      const by0 = Math.max(y0, Math.floor(sy - outer)), by1 = Math.min(y0 + h, Math.ceil(sy + outer));
      for (let y = by0; y < by1; y++) {
        for (let x = bx0; x < bx1; x++) {
          const ox = Math.abs(x + 0.5 - sx), oy = Math.abs(y + 0.5 - sy);
          // A four-pointed star is the astroid sqrt|x| + sqrt|y| = sqrt(r).
          const d = star ? (Math.sqrt(ox) + Math.sqrt(oy)) ** 2 : Math.hypot(ox, oy);
          const c = (d <= inner ? 1 : d >= outer ? 0 : (outer - d) / (outer - inner)) * opMul;
          const mi = (y - y0) * w + (x - x0);
          if (c > mask[mi]) mask[mi] = c;
        }
      }
    });
  }

  /** Exact 4x4 subpixel union of opaque round-capped short capsules for the scribble brush (no alpha-grain texture). */
  scribbleMask(m, brush, seed) {
    const { mask, x0, y0, w, h, pts, hasPressure } = m;
    const subSegs = generateScribbleSegments(pts, brush, seed);
    if (!subSegs.length) return;
    const n = w * h;
    const bits = new Uint16Array(n);
    const pOp = brush.pressureOpacity && hasPressure ? (typeof brush.pressureOpacity === 'number' ? brush.pressureOpacity : 1) : 0;
    const prScale = pOp > 0 ? new Float32Array(n) : null;
    const x1 = x0 + w, y1 = y0 + h;

    for (let i = 0; i < subSegs.length; i++) {
      const [ax, ay, bx, by, rSub, pr] = subSegs[i];
      const reach = rSub + 0.55;
      const sx0 = Math.max(x0, Math.floor(Math.min(ax, bx) - reach));
      const sx1 = Math.min(x1, Math.ceil(Math.max(ax, bx) + reach));
      const sy0 = Math.max(y0, Math.floor(Math.min(ay, by) - reach));
      const sy1 = Math.min(y1, Math.ceil(Math.max(ay, by) + reach));
      if (sx1 <= sx0 || sy1 <= sy0) continue;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const invLen2 = len2 > 1e-8 ? 1 / len2 : 0;
      const r2 = rSub * rSub;
      const outR2 = (rSub + 0.54) * (rSub + 0.54);
      const inR2 = rSub > 0.54 ? (rSub - 0.54) * (rSub - 0.54) : -1;
      const opMul = pOp > 0 ? Math.max(0.05, Math.min(1, pr ** pOp)) : 1;

      for (let y = sy0; y < sy1; y++) {
        const rowOff = (y - y0) * w - x0;
        const pyMid = y + 0.5;
        for (let x = sx0; x < sx1; x++) {
          const mi = rowOff + x;
          let m16 = bits[mi];
          if (m16 === 0xffff && (!prScale || prScale[mi] >= opMul)) continue;
          const pxMid = x + 0.5;
          let tMid = invLen2 ? ((pxMid - ax) * dx + (pyMid - ay) * dy) * invLen2 : 0;
          if (tMid < 0) tMid = 0; else if (tMid > 1) tMid = 1;
          const oxMid = pxMid - (ax + tMid * dx), oyMid = pyMid - (ay + tMid * dy);
          const dMid2 = oxMid * oxMid + oyMid * oyMid;
          if (dMid2 > outR2) continue;
          if (dMid2 <= inR2) {
            bits[mi] = 0xffff;
            if (prScale && opMul > prScale[mi]) prScale[mi] = opMul;
            continue;
          }
          for (let sy = 0; sy < 4; sy++) {
            const py = y + (sy + 0.5) * 0.25;
            for (let sx = 0; sx < 4; sx++) {
              const bit = 1 << ((sy << 2) | sx);
              if (m16 & bit) continue;
              const px = x + (sx + 0.5) * 0.25;
              let t = invLen2 ? ((px - ax) * dx + (py - ay) * dy) * invLen2 : 0;
              if (t < 0) t = 0; else if (t > 1) t = 1;
              const ox = px - (ax + t * dx), oy = py - (ay + t * dy);
              if (ox * ox + oy * oy <= r2) m16 |= bit;
            }
          }
          bits[mi] = m16;
          if (prScale && m16 && opMul > prScale[mi]) prScale[mi] = opMul;
        }
      }
    }

    const aliased = !!brush.aliased;
    const hard = clamp01(brush.hardness ?? 0.95);
    const lo = Math.round(hard * 2.5);
    const hi = Math.max(lo + 1, Math.round(16 - hard * 7.5));
    const invSpan = 1 / (hi - lo);
    for (let i = 0; i < n; i++) {
      const k = POP16[bits[i]];
      if (!k) continue;
      let c;
      if (aliased) c = k >= 8 ? 1 : 0;
      else c = k <= lo ? 0 : k >= hi ? 1 : (k - lo) * invSpan;
      if (prScale) c *= prScale[i];
      mask[i] = c;
    }
  }

  /** Paint a mask whose color changes per pixel: rainbow bands across the stroke, or a white-hot core inside a glow. */
  paintMask({ mask, x0, y0, w, h, u, core }, brush, color) {
    const BANDS = [[255, 59, 48], [255, 149, 0], [255, 214, 10], [52, 199, 89], [0, 122, 255], [175, 82, 222]];
    const col = [0, 0, 0, color[3]];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mi = y * w + x, c = mask[mi];
        if (c <= 0) continue;
        if (u) {
          const b = BANDS[Math.min(5, Math.floor(((u[mi] + 1) / 2) * 6))];
          col[0] = b[0]; col[1] = b[1]; col[2] = b[2];
        } else {
          const t = Math.min(1, core[mi]) * 0.75;
          for (let k = 0; k < 3; k++) col[k] = color[k] + (255 - color[k]) * t;
        }
        this.blend(((y0 + y) * this.width + x0 + x) * 4, col, Math.min(1, c), false);
      }
    }
  }

  /** Mix what is already on the active layer: smudge drags it along the stroke, blur averages it. */
  mixMask({ mask, x0, y0, w, h, segs, seg }, brush) {
    const d = this.data, W = this.width, H = this.height;
    const src = d.slice();
    let sample;
    if (brush.mode === 'smudge') {
      const reach = Math.max(1, brush.size * 0.9), dirs = segs.map(([[ax, ay], [bx, by]]) => {
        const l = Math.hypot(bx - ax, by - ay);
        return l ? [(bx - ax) / l, (by - ay) / l] : null;
      });
      sample = (x, y, mi, out) => {
        const dir = seg[mi] >= 0 && dirs[seg[mi]];
        if (!dir) return false;
        out.fill(0);
        for (let j = 0; j < 5; j++) { // average the pixel and a few points behind it along the stroke: a streak, not a copy
          const sx = Math.min(W - 1, Math.max(0, Math.round(x - (dir[0] * reach * j) / 4)));
          const sy = Math.min(H - 1, Math.max(0, Math.round(y - (dir[1] * reach * j) / 4)));
          const i = (sy * W + sx) * 4, a = src[i + 3] / 255;
          for (let k = 0; k < 3; k++) out[k] += (src[i + k] * a) / 5;
          out[3] += a / 5;
        }
        return true;
      };
    } else {
      // Separable box blur of the premultiplied pixels around the stroke.
      const br = Math.max(1, Math.round(brush.size / 2.5));
      const bx0 = Math.max(0, x0 - br), by0 = Math.max(0, y0 - br), bx1 = Math.min(W, x0 + w + br), by1 = Math.min(H, y0 + h + br);
      const bw = bx1 - bx0, bh = by1 - by0, pre = new Float32Array(bw * bh * 4), tmp = new Float32Array(bw * bh * 4);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = ((by0 + y) * W + bx0 + x) * 4, o = (y * bw + x) * 4, a = src[i + 3] / 255;
        pre[o] = src[i] * a; pre[o + 1] = src[i + 1] * a; pre[o + 2] = src[i + 2] * a; pre[o + 3] = a;
      }
      const pass = (from, to, horizontal) => {
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          let n = 0; const acc = [0, 0, 0, 0];
          for (let k = -br; k <= br; k++) {
            const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
            if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
            const o = (yy * bw + xx) * 4;
            for (let q = 0; q < 4; q++) acc[q] += from[o + q];
            n++;
          }
          const o = (y * bw + x) * 4;
          for (let q = 0; q < 4; q++) to[o + q] = acc[q] / n;
        }
      };
      pass(pre, tmp, true); pass(tmp, pre, false);
      sample = (x, y, mi, out) => { const o = ((y - by0) * bw + x - bx0) * 4; for (let q = 0; q < 4; q++) out[q] = pre[o + q]; return true; };
    }
    const out = new Float32Array(4);
    const lock = !!this.layers[this.active].alphaLock;
    const sel = this.selection;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mi = y * w + x;
        const px = x0 + x, py = y0 + y;
        let c = Math.min(1, mask[mi]);
        if (sel) c *= sel[py * W + px];
        if (c <= 0) continue;
        const i = (py * W + px) * 4;
        if (lock && src[i + 3] === 0) continue;
        if (!sample(px, py, mi, out)) continue;
        const a = src[i + 3] / 255, oa = lock ? a : a + (out[3] - a) * c;
        for (let k = 0; k < 3; k++) {
          const targetRGB = out[3] > 0 && lock ? (out[k] / out[3]) * a : out[k];
          d[i + k] = oa > 0 ? (src[i + k] * a + (targetRGB - src[i + k] * a) * c) / oa : 0;
        }
        if (!lock) d[i + 3] = oa * 255;
      }
    }
  }

  /** Fill a polygon (even-odd rule) with 4x4 supersampling for smooth edges. */
  fillPolygon(points, color, opacity = 1, erase = false) {
    if (!Array.isArray(points) || points.length < 3) throw new Error('A filled polygon needs at least 3 points');
    const r = rasterizePolygonMask(points, this.width, this.height, opacity);
    if (r) this.applyMask(r.mask, r.x0, r.y0, r.w, r.h, color, erase);
  }

  fillEllipse(cx, cy, rx, ry, color, opacity = 1, erase = false) {
    const r = rasterizeEllipseMask(cx, cy, rx, ry, this.width, this.height, opacity);
    if (r) this.applyMask(r.mask, r.x0, r.y0, r.w, r.h, color, erase);
  }

  fillRotatedEllipse(cx, cy, rx, ry, rad, color, opacity = 1, erase = false) {
    const r = rasterizeRotatedEllipseMask(cx, cy, rx, ry, rad, this.width, this.height, opacity);
    if (r) this.applyMask(r.mask, r.x0, r.y0, r.w, r.h, color, erase);
  }

  fillShapeGeometry(g, color, opacity = 1, erase = false) {
    if (g.ellipse) this.fillEllipse(...g.ellipse, color, opacity, erase);
    else if (g.rotatedEllipse) this.fillRotatedEllipse(...g.rotatedEllipse, color, opacity, erase);
    else this.fillPolygon(g.polygon, color, opacity, erase);
  }

  fillCoverage(x0, y0, x1, y1, inside, color, opacity, erase = false) {
    if (x1 <= x0 || y1 <= y0) return;
    const w = x1 - x0, h = y1 - y0, mask = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let n = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x0 + x + (sx + 0.5) / 4, y0 + y + (sy + 0.5) / 4)) n++;
        mask[y * w + x] = (n / 16) * opacity;
      }
    }
    this.applyMask(mask, x0, y0, w, h, color, erase);
  }

  /** Paint a linear or radial multi-stop gradient across the canvas or clipped to `shape` geometry. */
  drawGradient({ type = 'linear', gradientType, x0 = 0, y0 = 0, x1 = 0, y1 = this.height, cx = this.width / 2, cy = this.height / 2, r, r0 = 0, stops, opacity = 1, shape, shapeArgs } = {}) {
    const gType = gradientType || type;
    if (!Array.isArray(stops) || stops.length < 2) throw new Error('drawGradient needs at least 2 color stops');
    const sorted = stops.map((s) => ({ offset: clamp01(s.offset), color: Array.isArray(s.color) ? s.color : parseColor(s.color) })).sort((a, b) => a.offset - b.offset);
    const W = this.width, H = this.height;
    let bx0 = 0, by0 = 0, bx1 = W, by1 = H, shapeMask = null;
    if (shape) {
      const g = shapeGeometry(shape, shapeArgs || {}, shapeArgs?.points);
      const rm = rasterizeShapeMask(g, W, H, 1);
      if (!rm) return;
      bx0 = rm.x0; by0 = rm.y0; bx1 = rm.x0 + rm.w; by1 = rm.y0 + rm.h;
      shapeMask = rm.mask;
    }
    // Precompute a 1024-entry RGBA LUT for fast per-pixel gradient evaluation.
    const LUT_N = 1024, lut = new Float32Array(LUT_N * 4);
    let si = 0;
    for (let i = 0; i < LUT_N; i++) {
      const t = i / (LUT_N - 1);
      while (si + 1 < sorted.length - 1 && sorted[si + 1].offset < t) si++;
      const a = sorted[si], b = sorted[si + 1];
      const u = b.offset <= a.offset ? (t >= b.offset ? 1 : 0) : Math.max(0, Math.min(1, (t - a.offset) / (b.offset - a.offset)));
      for (let k = 0; k < 4; k++) lut[i * 4 + k] = a.color[k] + (b.color[k] - a.color[k]) * u;
    }
    const ox0 = +x0, oy0 = +y0, dx = +x1 - ox0, dy = +y1 - oy0, len2 = dx * dx + dy * dy, invLen2 = len2 > 0 ? 1 / len2 : 0;
    const isRadial = gType === 'radial', rcx = +cx, rcy = +cy;
    const radOuter = Number.isFinite(+r) && +r > 0 ? +r : Math.hypot(W, H) / 2;
    const radInner = Math.max(0, Math.min(radOuter - 1e-3, +r0 || 0));
    const invRadSpan = 1 / (radOuter - radInner);
    const mw = bx1 - bx0, col = [0, 0, 0, 0], op = clamp01(opacity), lutMax = LUT_N - 1;
    for (let y = by0; y < by1; y++) {
      const py = y + 0.5, dstRow = y * W, maskRow = (y - by0) * mw - bx0;
      const linY = (py - oy0) * dy, rdy = py - rcy, rdy2 = rdy * rdy;
      for (let x = bx0; x < bx1; x++) {
        const cov = shapeMask ? shapeMask[maskRow + x] * op : op;
        if (cov <= 0) continue;
        const px = x + 0.5;
        let t;
        if (isRadial) {
          const rdx = px - rcx;
          t = (Math.sqrt(rdx * rdx + rdy2) - radInner) * invRadSpan;
        } else {
          t = invLen2 > 0 ? ((px - ox0) * dx + linY) * invLen2 : 0;
        }
        const tc = t < 0 ? 0 : t > 1 ? 1 : t;
        const li = Math.round(tc * lutMax) << 2;
        col[0] = lut[li]; col[1] = lut[li + 1]; col[2] = lut[li + 2]; col[3] = lut[li + 3];
        this.blend((dstRow + x) * 4, col, cov, false);
      }
    }
  }

  /** Apply an outline (sticker border), drop shadow or outer glow to layer `index` (or composite onto `targetIndex`). */
  applyLayerEffect(srcPixels, opts, targetIndex = this.active) {
    const fx = renderLayerEffect(srcPixels, this.width, this.height, opts);
    if (opts.exceptMask) for (let k = 0; k < opts.exceptMask.length; k++) if (opts.exceptMask[k] > 0) fx[k * 4 + 3] = Math.round(fx[k * 4 + 3] * (1 - opts.exceptMask[k]));
    const dst = this.layers[targetIndex];
    const base = dst.data.slice();
    // Effect goes UNDER existing paint when applied in-place on the source layer; OVER when written to a dedicated backing layer.
    if (opts.behind !== false) {
      const combined = fx.slice();
      if (dst.paper && dst.paper[3] > 0) {
        const paperBuf = new Uint8ClampedArray(this.width * this.height * 4);
        for (let i = 0; i < paperBuf.length; i += 4) paperBuf.set(dst.paper, i);
        over(paperBuf, fx, 1);
        over(paperBuf, base, 1);
        this.layers[targetIndex] = { ...dst, data: paperBuf };
        return;
      }
      over(combined, base, 1);
      this.layers[targetIndex] = { ...dst, data: combined };
    } else {
      over(base, fx, 1);
      this.layers[targetIndex] = { ...dst, data: base };
    }
  }

  /** Render text onto the active layer. */
  drawText(opts) {
    return paintTextOnCanvas(this, opts);
  }

  /** Blit an external RGBA image onto the active layer at (x, y) with optional width/height scaling (bilinear or nearest). */
  blitImage(srcRGBA, srcW, srcH, { x = 0, y = 0, width = srcW, height = srcH, opacity = 1, filter = 'bilinear' } = {}) {
    const dw = Math.max(1, Math.round(+width)), dh = Math.max(1, Math.round(+height));
    const ox = Math.round(+x), oy = Math.round(+y), op = clamp01(opacity);
    const W = this.width, H = this.height, col = [0, 0, 0, 0];
    for (let dy = 0; dy < dh; dy++) {
      const py = oy + dy;
      if (py < 0 || py >= H) continue;
      const sy = ((dy + 0.5) * srcH) / dh - 0.5;
      for (let dx = 0; dx < dw; dx++) {
        const px = ox + dx;
        if (px < 0 || px >= W) continue;
        const sx = ((dx + 0.5) * srcW) / dw - 0.5;
        if (filter === 'nearest' || (dw === srcW && dh === srcH)) {
          const ix = Math.max(0, Math.min(srcW - 1, Math.floor(((dx + 0.5) * srcW) / dw)));
          const iy = Math.max(0, Math.min(srcH - 1, Math.floor(((dy + 0.5) * srcH) / dh)));
          const si = (iy * srcW + ix) * 4;
          col[0] = srcRGBA[si]; col[1] = srcRGBA[si + 1]; col[2] = srcRGBA[si + 2]; col[3] = srcRGBA[si + 3];
        } else {
          const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx))), x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
          const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy))), y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
          const fx = Math.max(0, Math.min(1, sx - x0)), fy = Math.max(0, Math.min(1, sy - y0));
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
          const i00 = (y0 * srcW + x0) * 4, i10 = (y0 * srcW + x1) * 4, i01 = (y1 * srcW + x0) * 4, i11 = (y1 * srcW + x1) * 4;
          const a00 = (srcRGBA[i00 + 3] / 255) * w00, a10 = (srcRGBA[i10 + 3] / 255) * w10;
          const a01 = (srcRGBA[i01 + 3] / 255) * w01, a11 = (srcRGBA[i11 + 3] / 255) * w11;
          const aSum = a00 + a10 + a01 + a11;
          if (aSum <= 0) continue;
          for (let k = 0; k < 3; k++) {
            col[k] = (srcRGBA[i00 + k] * a00 + srcRGBA[i10 + k] * a10 + srcRGBA[i01 + k] * a01 + srcRGBA[i11 + k] * a11) / aSum;
          }
          col[3] = aSum * 255;
        }
        if (col[3] > 0) this.blend((py * W + px) * 4, col, op, false);
      }
    }
  }

  /**
   * Flood fill the contiguous region around (x, y) within tolerance, optionally sampling a reference layer/composite and expanding edges.
   * closeGaps (px) keeps the paint inside an outline whose lines do not quite meet: openings up to about twice that wide count as closed.
   * report, when given, receives { edges } = how many canvas edges the filled region touches (4 usually means it leaked out).
   */
  floodFill(x, y, color, tolerance = 0, opacity = 1, { sampleData = null, expand = 0, closeGaps = 0, report = null } = {}) {
    x = Math.floor(x); y = Math.floor(y);
    const { width: W, height: H, data: d } = this;
    const ref = sampleData || d;
    const seed = this.getPixel(x, y, ref);
    const lock = !!this.layers[this.active].alphaLock;
    const sel = this.selection;
    const match = (p) => {
      const i = p * 4;
      return Math.abs(ref[i] - seed[0]) <= tolerance && Math.abs(ref[i + 1] - seed[1]) <= tolerance &&
        Math.abs(ref[i + 2] - seed[2]) <= tolerance && Math.abs(ref[i + 3] - seed[3]) <= tolerance;
    };
    const seen = new Uint8Array(W * H);
    const inRegion = new Uint8Array(W * H);
    const region = [];
    const gap = Math.max(0, Math.min(16, Math.round(+closeGaps || 0)));
    // Gap closing: the roomy part of the shape (more than `gap` px from any line) cannot be left through a narrow
    // opening. The band along the lines then goes to whichever roomy area reaches it first, so thin tips and
    // corners inside the shape still fill completely while the paint stops at the opening.
    let far = null, start = y * W + x;
    if (gap > 0 && x >= 0 && y >= 0 && x < W && y < H && match(start)) {
      const dist = new Uint16Array(W * H);
      for (let p = 0; p < W * H; p++) dist[p] = match(p) ? 65535 : 0;
      for (let py = 0, p = 0; py < H; py++) {
        for (let px = 0; px < W; px++, p++) {
          if (!dist[p]) continue;
          if (px > 0 && dist[p - 1] + 1 < dist[p]) dist[p] = dist[p - 1] + 1;
          if (py > 0 && dist[p - W] + 1 < dist[p]) dist[p] = dist[p - W] + 1;
        }
      }
      for (let py = H - 1, p = W * H - 1; py >= 0; py--) {
        for (let px = W - 1; px >= 0; px--, p--) {
          if (!dist[p]) continue;
          if (px < W - 1 && dist[p + 1] + 1 < dist[p]) dist[p] = dist[p + 1] + 1;
          if (py < H - 1 && dist[p + W] + 1 < dist[p]) dist[p] = dist[p + W] + 1;
        }
      }
      // A click right next to a line starts from the nearest roomy pixel; a shape too thin to have one fills plainly.
      let from = dist[start] > gap ? start : -1;
      if (from < 0) {
        const near = new Uint8Array(W * H);
        let ring = [start];
        near[start] = 1;
        for (let step = 0; step < gap * 2 + 2 && from < 0 && ring.length; step++) {
          const next = [];
          for (const p of ring) {
            const px = p % W, py = (p / W) | 0;
            for (const q of [px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1, py > 0 ? p - W : -1, py < H - 1 ? p + W : -1]) {
              if (q < 0 || near[q] || !dist[q]) continue;
              near[q] = 1;
              if (dist[q] > gap) { from = q; break; }
              next.push(q);
            }
            if (from >= 0) break;
          }
          ring = next;
        }
      }
      if (from >= 0) { far = dist; start = from; }
    }
    if (far) {
      const label = new Uint8Array(W * H), queue = new Int32Array(W * H);
      let head = 0, tail = 0;
      const spread = (ok) => {
        while (head < tail) {
          const p = queue[head++], px = p % W, py = (p / W) | 0, l = label[p];
          for (const q of [px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1, py > 0 ? p - W : -1, py < H - 1 ? p + W : -1]) {
            if (q >= 0 && !label[q] && ok(q)) { label[q] = l; queue[tail++] = q; }
          }
        }
      };
      label[start] = 1;
      queue[tail++] = start;
      spread((q) => far[q] > gap); // 1: the roomy area the click is in
      for (let p = 0; p < W * H; p++) if (!label[p] && far[p] > gap) { label[p] = 2; queue[tail++] = p; } // 2: every other roomy area
      head = 0;
      spread((q) => far[q] > 0); // the band along the lines, nearest side first
      for (let p = 0; p < W * H; p++) if (label[p] === 1) { inRegion[p] = 1; region.push(p); }
    }
    const stack = far ? [] : [start];
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop();
      if (!match(p)) continue;
      inRegion[p] = 1;
      region.push(p);
      const px = p % W, py = (p / W) | 0;
      if (px > 0 && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (px < W - 1 && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (py > 0 && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
      if (py < H - 1 && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
    }
    if (report) {
      let l = 0, r = 0, t = 0, b = 0;
      for (const p of region) {
        const px = p % W, py = (p / W) | 0;
        if (px === 0) l = 1; else if (px === W - 1) r = 1;
        if (py === 0) t = 1; else if (py === H - 1) b = 1;
      }
      report.edges = l + r + t + b;
    }
    // Optional anti-alias halo expansion (1..8 px) for clean ColorDrop coloring under lineart layers.
    const expSteps = Math.max(0, Math.min(8, Math.round(+expand || 0)));
    if (expSteps > 0 && region.length) {
      let frontier = region.slice();
      for (let step = 0; step < expSteps; step++) {
        const next = [];
        for (const p of frontier) {
          const px = p % W, py = (p / W) | 0;
          const tryAdd = (q) => { if (!inRegion[q]) { inRegion[q] = 1; region.push(q); next.push(q); } };
          if (px > 0) tryAdd(p - 1);
          if (px < W - 1) tryAdd(p + 1);
          if (py > 0) tryAdd(p - W);
          if (py < H - 1) tryAdd(p + W);
        }
        frontier = next;
        if (!frontier.length) break;
      }
    }
    // Replace (not composite) for an opaque fill so the region becomes exactly the chosen color, unless alphaLock or selection is active.
    let written = 0;
    for (const p of region) {
      if (sel && sel[p] <= 0) continue;
      written++;
      if (!lock && opacity >= 1 && (!sel || sel[p] >= 1)) d.set(color, p * 4);
      else this.blend(p * 4, color, opacity, false);
    }
    return written;
  }

  /** Nearest-neighbour upscaled copy for viewing small (pixel-art) canvases. */
  scaled(scale, data = this.composite()) {
    if (scale === 1) return data;
    const W = this.width * scale, out = new Uint8ClampedArray(W * this.height * scale * 4);
    for (let y = 0; y < this.height * scale; y++) {
      for (let x = 0; x < W; x++) {
        const s = (((y / scale) | 0) * this.width + ((x / scale) | 0)) * 4;
        out.set(data.subarray(s, s + 4), (y * W + x) * 4);
      }
    }
    return out;
  }

  /** Bounding box and center of a layer's held strokes/shapes, falling back to painted pixels or canvas center. */
  layerBounds(index = this.active, srcLayer = this.layers[index]) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const eat = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
    for (const op of srcLayer.ops || []) {
      if (op.strokes) for (const s of op.strokes) for (const [x, y] of s) eat(x, y);
      if (op.shape && op.args) {
        if (op.args.angle) {
          const g = shapeGeometry(op.shape, op.args, op.args.points);
          for (const [x, y] of g.outline) eat(x, y);
        } else if (op.shape === 'ellipse' || op.shape === 'arc') {
          const { cx, cy, rx, ry = rx } = op.args; eat(cx - rx, cy - ry); eat(cx + rx, cy + ry);
        } else if (op.shape === 'rectangle' || op.shape === 'rounded_rectangle') {
          const { x, y, width, height } = op.args; eat(x, y); eat(x + width, y + height);
        } else if (op.shape === 'polygon') {
          for (const [x, y] of op.args.points) eat(x, y);
        }
      }
      if (op.type === 'fill') eat(op.x, op.y);
      if (op.type === 'text') {
        for (const [x, y] of layoutText(op).corners) eat(x, y);
      }
      if (op.type === 'gradient' && op.shape) {
        const g = shapeGeometry(op.shape, op.shapeArgs, op.shapeArgs?.points);
        for (const [x, y] of g.outline) eat(x, y);
      }
    }
    if (!Number.isFinite(x0)) {
      const px = layerPixels(srcLayer), W = this.width, H = this.height;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3] > 0) eat(x, y);
    }
    if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: this.width, y1: this.height, cx: this.width / 2, cy: this.height / 2, empty: true };
    return { x0: +x0.toFixed(1), y0: +y0.toFixed(1), x1: +x1.toFixed(1), y1: +y1.toFixed(1), cx: +((x0 + x1) / 2).toFixed(1), cy: +((y0 + y1) / 2).toFixed(1) };
  }

  /** Re-render a list of held brush/shape operations onto a fresh pixel buffer for layer index (no undo side-effects). */
  replayOps(index, ops) {
    const prev = this.active, target = this.layers[index];
    const savedLock = !!target.alphaLock;
    const data = new Uint8ClampedArray(this.width * this.height * 4);
    if (target.paper && target.paper[3] > 0) for (let i = 0; i < data.length; i += 4) data.set(target.paper, i);
    this.layers[index] = { ...target, data, ops };
    this.active = index;
    try {
      for (const op of ops) {
        if (!!this.layers[index].alphaLock !== !!op.alphaLock) {
          this.layers[index] = { ...this.layers[index], alphaLock: !!op.alphaLock };
        }
        if (op.type === 'stroke') {
          op.strokes.forEach((pts, k) => this.stroke(pts, op.brush, op.color, op.seeds?.[k]));
        } else if (op.type === 'shape') {
          const g = shapeGeometry(op.shape, op.args, op.args.points);
          if (op.fill) this.fillShapeGeometry(g, op.color, op.brush.opacity, !!op.erase);
          if (op.outline) this.stroke(g.outline, op.outlineBrush || op.brush, op.outlineColor || op.color, op.seed);
        } else if (op.type === 'fill') {
          this.floodFill(op.x, op.y, op.erase ? this.eraseColor() : op.color, op.tolerance ?? 0, op.opacity ?? 1, { expand: op.expand ?? 0, closeGaps: op.closeGaps ?? 0 });
        } else if (op.type === 'erase') {
          if (op.shape) {
            const g = shapeGeometry(op.shape, op.args, op.args.points);
            this.fillShapeGeometry(g, [0, 0, 0, 0], op.brush.opacity, true);
          }
          if (op.strokes) op.strokes.forEach((pts, k) => this.stroke(pts, op.brush, [0, 0, 0, 255], op.seeds?.[k]));
        } else if (op.type === 'gradient') {
          this.drawGradient(op);
        } else if (op.type === 'text') {
          this.drawText(op);
        } else if (op.type === 'effect') {
          this.applyLayerEffect(this.layers[index].data, op, index);
        }
      }
    } finally {
      const cur = this.layers[index];
      if (savedLock) this.layers[index] = { ...cur, alphaLock: true };
      else { const { alphaLock: _al, ...rest } = cur; this.layers[index] = rest; }
      this.active = prev;
    }
  }

  /**
   * True when replaying a layer's held ops onto a blank buffer gives back its pixels. It is false when the layer also holds
   * raster paint the ops do not describe (a loaded image, a duplicated or adjusted layer, paint confined by a selection):
   * re-stroking those ops alone would drop that paint, so the layer must be warped as pixels instead.
   * Returns from transformLayer say which path ran: 'ops' (re-stroked), 'pixels' (warped) or 'wrap'.
   */
  opsReproduce(index, srcLayer = this.layers[index]) {
    const pixels = srcLayer.data ?? srcLayer.z;
    const hit = opsFaithful.get(srcLayer.ops);
    if (hit && hit.pixels === pixels) return hit.ok;
    const saved = this.layers[index];
    let ok = false;
    try {
      this.layers[index] = { ...srcLayer };
      this.replayOps(index, srcLayer.ops);
      const got = this.layers[index].data, want = layerPixels(srcLayer);
      let off = 0;
      for (let i = 0; i < want.length; i++) if (Math.abs(got[i] - want[i]) > 2 && ++off > want.length / 10000) break;
      ok = off <= want.length / 10000;
    } finally {
      this.layers[index] = saved;
    }
    opsFaithful.set(srcLayer.ops, { pixels, ok });
    return ok;
  }

  /** Transform one layer in place: re-strokes held brush ops cleanly when they reproduce the layer, otherwise warps/wraps its pixels. */
  transformLayer(index, { dx = 0, dy = 0, scaleX = 1, scaleY = 1, flipX = false, flipY = false, rotate = 0, anchor, wrap = false, opacity } = {}, srcLayer = this.layers[index]) {
    const sx = flipX ? -(+scaleX) : +scaleX;
    const sy = flipY ? -(+scaleY) : +scaleY;
    if ([dx, dy, sx, sy, rotate].some((v) => !Number.isFinite(+v))) throw new Error('dx, dy, scaleX, scaleY and rotate must be finite numbers');
    const dst = this.layers[index], nextOpacity = opacity != null ? clamp01(opacity) : dst.opacity;
    if (wrap) {
      const data = shiftPixels(layerPixels(srcLayer), this.width, this.height, +dx, +dy, true, dst.paper);
      this.layers[index] = { ...dst, opacity: nextOpacity, data, ops: [] };
      return 'wrap';
    }
    const restroke = !!srcLayer.ops?.length && this.opsReproduce(index, srcLayer);
    const b = this.layerBounds(index, restroke ? srcLayer : { ...srcLayer, ops: [] });
    const [ax, ay] = Array.isArray(anchor) && anchor.length >= 2 ? [+anchor[0], +anchor[1]] : [b.cx, b.cy];
    if (restroke) {
      const ops = transformOps(srcLayer.ops, { dx: +dx, dy: +dy, scaleX: sx, scaleY: sy, rotate: +rotate, ax, ay });
      this.layers[index] = { ...dst, opacity: nextOpacity };
      this.replayOps(index, ops);
      return 'ops';
    }
    const data = (+rotate === 0 && sx === 1 && sy === 1)
      ? shiftPixels(layerPixels(srcLayer), this.width, this.height, +dx, +dy, false, dst.paper)
      : warpPixels(layerPixels(srcLayer), this.width, this.height, { dx: +dx, dy: +dy, scaleX: sx, scaleY: sy, rotate: +rotate, ax, ay }, dst.paper);
    this.layers[index] = { ...dst, opacity: nextOpacity, data, ops: [] };
    return 'pixels';
  }
}

/** Rectangle, rounded_rectangle, ellipse, arc or polygon from tool arguments. */
export function shapeGeometry(shape, a, poly = a?.points) {
  return buildShapeGeometry(shape, a, poly);
}

/** Add a horizontal subpixel interval [qStart, qEnd) on a 4x4 subrow into `mask` at `rowOff`. */
function addSubrowSpan(mask, rowOff, qStart, qEnd, step) {
  if (qEnd <= qStart) return;
  const px0 = qStart >> 2;
  const px1 = (qEnd - 1) >> 2;
  if (px0 === px1) {
    mask[rowOff + px0] += (qEnd - qStart) * step;
    return;
  }
  mask[rowOff + px0] += (4 - (qStart & 3)) * step;
  const full = 4 * step;
  for (let x = px0 + 1; x < px1; x++) mask[rowOff + x] += full;
  mask[rowOff + px1] += (((qEnd - 1) & 3) + 1) * step;
}

/** Exact 4x4 supersampled scanline rasterizer for an arbitrary polygon (even-odd rule, Active Edge Table). */
function rasterizePolygonMask(points, W, H, scale = 1) {
  const nPts = points.length;
  if (nPts < 3) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < nPts; i++) {
    const x = +points[i][0], y = +points[i][1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(W, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(H, Math.ceil(maxY));
  if (x1 <= x0 || y1 <= y0) return null;

  const w = x1 - x0, h = y1 - y0, subRows = h * 4, maxQ = w * 4;
  const mask = new Float32Array(w * h);
  const edgeYMin = new Float64Array(nPts);
  const edgeXTop = new Float64Array(nPts);
  const edgeInvSlope = new Float64Array(nPts);
  const edgeEndSr = new Int32Array(nPts);
  const edgeNext = new Int32Array(nPts);
  const bucketHead = new Int32Array(subRows).fill(-1);

  let eCount = 0;
  for (let i = 0, j = nPts - 1; i < nPts; j = i++) {
    const xi = +points[i][0], yi = +points[i][1];
    const xj = +points[j][0], yj = +points[j][1];
    if (yi === yj) continue;
    let xTop, yTop, xBot, yBot;
    if (yi < yj) { xTop = xi; yTop = yi; xBot = xj; yBot = yj; }
    else { xTop = xj; yTop = yj; xBot = xi; yBot = yi; }
    let srStart = Math.max(0, Math.floor((yTop - y0) * 4 - 0.5));
    while (srStart < subRows && y0 + (srStart + 0.5) * 0.25 < yTop) srStart++;
    let srEnd = Math.min(subRows, Math.ceil((yBot - y0) * 4 - 0.5) + 1);
    while (srEnd > srStart && !(y0 + (srEnd - 1 + 0.5) * 0.25 < yBot)) srEnd--;
    if (srStart >= srEnd) continue;
    const e = eCount++;
    edgeYMin[e] = yTop;
    edgeXTop[e] = xTop;
    edgeInvSlope[e] = (xBot - xTop) / (yBot - yTop);
    edgeEndSr[e] = srEnd;
    edgeNext[e] = bucketHead[srStart];
    bucketHead[srStart] = e;
  }
  if (eCount === 0) return { mask, x0, y0, w, h };

  const active = [];
  const xs = [];
  const step = 0.0625; // 1 / 16 (exact binary power)
  for (let sr = 0; sr < subRows; sr++) {
    let write = 0;
    for (let k = 0; k < active.length; k++) {
      const e = active[k];
      if (edgeEndSr[e] > sr) active[write++] = e;
    }
    active.length = write;
    for (let e = bucketHead[sr]; e !== -1; e = edgeNext[e]) active.push(e);
    const len = active.length;
    if (len < 2) continue;
    const py = y0 + (sr + 0.5) * 0.25;
    xs.length = len;
    for (let k = 0; k < len; k++) {
      const e = active[k];
      xs[k] = edgeXTop[e] + (py - edgeYMin[e]) * edgeInvSlope[e];
    }
    // Insertion sort is fastest for small active edge counts per scanline.
    for (let k = 1; k < len; k++) {
      const v = xs[k];
      let m = k - 1;
      while (m >= 0 && xs[m] > v) { xs[m + 1] = xs[m]; m--; }
      xs[m + 1] = v;
    }
    const rowOff = (sr >> 2) * w;
    for (let k = 0; k + 1 < len; k += 2) {
      const xL = xs[k], xR = xs[k + 1];
      let qStart = Math.max(0, Math.ceil((xL - x0) * 4 - 0.5));
      while (qStart > 0 && x0 + (qStart - 0.5) * 0.25 >= xL) qStart--;
      while (qStart < maxQ && x0 + (qStart + 0.5) * 0.25 < xL) qStart++;
      let qEnd = Math.min(maxQ, Math.ceil((xR - x0) * 4 - 0.5));
      while (qEnd < maxQ && x0 + (qEnd + 0.5) * 0.25 < xR) qEnd++;
      while (qEnd > qStart && !(x0 + (qEnd - 0.5) * 0.25 < xR)) qEnd--;
      addSubrowSpan(mask, rowOff, qStart, qEnd, step);
    }
  }
  if (scale !== 1) for (let i = 0; i < mask.length; i++) mask[i] *= scale;
  return { mask, x0, y0, w, h };
}

/** Exact 4x4 supersampled analytical scanline rasterizer for an axis-aligned ellipse. */
function rasterizeEllipseMask(cx, cy, rx, ry, W, H, scale = 1) {
  if (!(rx > 0) || !(ry > 0)) return null;
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(H, Math.ceil(cy + ry));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, subRows = h * 4, maxQ = w * 4;
  const mask = new Float32Array(w * h);
  const invRy = 1 / ry, step = 0.0625;
  for (let sr = 0; sr < subRows; sr++) {
    const py = y0 + (sr + 0.5) * 0.25;
    const ny = (py - cy) * invRy;
    const rem = 1 - ny * ny;
    if (rem < 0) continue;
    const dx = rx * Math.sqrt(rem);
    const xL = cx - dx, xR = cx + dx;
    const qStart = Math.max(0, Math.ceil((xL - x0) * 4 - 0.5));
    const qEnd = Math.min(maxQ, Math.floor((xR - x0) * 4 - 0.5) + 1);
    addSubrowSpan(mask, (sr >> 2) * w, qStart, qEnd, step);
  }
  if (scale !== 1) for (let i = 0; i < mask.length; i++) mask[i] *= scale;
  return { mask, x0, y0, w, h };
}

/** Exact 4x4 supersampled analytical scanline rasterizer for a rotated ellipse. */
function rasterizeRotatedEllipseMask(cx, cy, rx, ry, rad, W, H, scale = 1) {
  if (!(rx > 0) || !(ry > 0)) return null;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const bx = Math.hypot(rx * cos, ry * sin), by = Math.hypot(rx * sin, ry * cos);
  const x0 = Math.max(0, Math.floor(cx - bx)), x1 = Math.min(W, Math.ceil(cx + bx));
  const y0 = Math.max(0, Math.floor(cy - by)), y1 = Math.min(H, Math.ceil(cy + by));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, subRows = h * 4, maxQ = w * 4;
  const mask = new Float32Array(w * h);
  const invRx2 = 1 / (rx * rx), invRy2 = 1 / (ry * ry);
  const A = cos * cos * invRx2 + sin * sin * invRy2;
  const Bcoeff = 2 * cos * sin * (invRx2 - invRy2);
  const Ccoeff = sin * sin * invRx2 + cos * cos * invRy2;
  const inv2A = 0.5 / A, step = 0.0625;
  for (let sr = 0; sr < subRows; sr++) {
    const dy = y0 + (sr + 0.5) * 0.25 - cy;
    const B = Bcoeff * dy;
    const C = Ccoeff * dy * dy - 1;
    const disc = B * B - 4 * A * C;
    if (disc < 0) continue;
    const s = Math.sqrt(disc);
    const xL = cx + (-B - s) * inv2A, xR = cx + (-B + s) * inv2A;
    const qStart = Math.max(0, Math.ceil((xL - x0) * 4 - 0.5));
    const qEnd = Math.min(maxQ, Math.floor((xR - x0) * 4 - 0.5) + 1);
    addSubrowSpan(mask, (sr >> 2) * w, qStart, qEnd, step);
  }
  if (scale !== 1) for (let i = 0; i < mask.length; i++) mask[i] *= scale;
  return { mask, x0, y0, w, h };
}

/** Rasterize shapeGeometry (`ellipse`, `rotatedEllipse`, or `polygon`) into a 4x4 supersampled mask. */
export function rasterizeShapeMask(g, W, H, scale = 1) {
  if (g.ellipse) return rasterizeEllipseMask(g.ellipse[0], g.ellipse[1], g.ellipse[2], g.ellipse[3], W, H, scale);
  if (g.rotatedEllipse) return rasterizeRotatedEllipseMask(g.rotatedEllipse[0], g.rotatedEllipse[1], g.rotatedEllipse[2], g.rotatedEllipse[3], g.rotatedEllipse[4], W, H, scale);
  return rasterizePolygonMask(g.polygon, W, H, scale);
}

function warpPixels(src, W, H, { dx, dy, scaleX, scaleY, rotate, ax, ay }, paper) {
  const out = new Uint8ClampedArray(W * H * 4);
  if (paper && paper[3] > 0) for (let i = 0; i < out.length; i += 4) out.set(paper, i);
  if (scaleX === 0 || scaleY === 0) return out;
  const rad = (rotate * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ux = x - dx - ax, uy = y - dy - ay;
      const sx = ax + (ux * cos + uy * sin) / scaleX;
      const sy = ay + (-ux * sin + uy * cos) / scaleY;
      if (sx < -0.5 || sx >= W - 0.5 || sy < -0.5 || sy >= H - 0.5) continue;
      const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx))), x1 = Math.max(0, Math.min(W - 1, x0 + 1));
      const y0 = Math.max(0, Math.min(H - 1, Math.floor(sy))), y1 = Math.max(0, Math.min(H - 1, y0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0)), fy = Math.max(0, Math.min(1, sy - y0));
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const i00 = (y0 * W + x0) * 4, i10 = (y0 * W + x1) * 4, i01 = (y1 * W + x0) * 4, i11 = (y1 * W + x1) * 4;
      const a00 = (src[i00 + 3] / 255) * w00, a10 = (src[i10 + 3] / 255) * w10, a01 = (src[i01 + 3] / 255) * w01, a11 = (src[i11 + 3] / 255) * w11;
      const aSum = a00 + a10 + a01 + a11;
      if (aSum <= 0) continue;
      const di = (y * W + x) * 4;
      const col = [
        (src[i00] * a00 + src[i10] * a10 + src[i01] * a01 + src[i11] * a11) / aSum,
        (src[i00 + 1] * a00 + src[i10 + 1] * a10 + src[i01 + 1] * a01 + src[i11 + 1] * a11) / aSum,
        (src[i00 + 2] * a00 + src[i10 + 2] * a10 + src[i01 + 2] * a01 + src[i11 + 2] * a11) / aSum,
      ];
      if (paper && paper[3] > 0) {
        const da = out[di + 3] / 255, oa = aSum + da * (1 - aSum);
        for (let k = 0; k < 3; k++) out[di + k] = (col[k] * aSum + out[di + k] * da * (1 - aSum)) / oa;
        out[di + 3] = oa * 255;
      } else {
        out[di] = col[0]; out[di + 1] = col[1]; out[di + 2] = col[2]; out[di + 3] = aSum * 255;
      }
    }
  }
  return out;
}

function shiftPixels(src, W, H, dx, dy, wrap, paper) {
  const out = new Uint8ClampedArray(W * H * 4);
  if (wrap) {
    const ox = ((Math.round(dx) % W) + W) % W, oy = ((Math.round(dy) % H) + H) % H;
    for (let y = 0; y < H; y++) {
      const dyRow = ((y + oy) % H) * W * 4, syRow = y * W * 4, right = (W - ox) * 4;
      if (right > 0) out.set(src.subarray(syRow, syRow + right), dyRow + ox * 4);
      if (ox > 0) out.set(src.subarray(syRow + right, syRow + W * 4), dyRow);
    }
    return out;
  }
  if (paper && paper[3] > 0) for (let i = 0; i < out.length; i += 4) out.set(paper, i);
  const ix = Math.round(dx), iy = Math.round(dy);
  const sx0 = Math.max(0, -ix), sx1 = Math.min(W, W - ix), sy0 = Math.max(0, -iy), sy1 = Math.min(H, H - iy);
  if (sx1 <= sx0 || sy1 <= sy0) return out;
  const span = (sx1 - sx0) * 4;
  for (let sy = sy0; sy < sy1; sy++) out.set(src.subarray((sy * W + sx0) * 4, (sy * W + sx0) * 4 + span), ((sy + iy) * W + sx0 + ix) * 4);
  return out;
}

function transformOps(ops, { dx, dy, scaleX, scaleY, rotate, ax, ay }) {
  const rad = (rotate * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const sizeScale = Math.sqrt(Math.max(0.01, Math.abs(scaleX * scaleY)));
  const mirrored = scaleX * scaleY < 0;
  const pt = (p) => {
    const ux = (p[0] - ax) * scaleX, uy = (p[1] - ay) * scaleY;
    const nx = +(ax + ux * cos - uy * sin + dx).toFixed(2);
    const ny = +(ay + ux * sin + uy * cos + dy).toFixed(2);
    return p.length >= 3 ? [nx, ny, p[2]] : [nx, ny];
  };
  const scaleBrush = (b) => ({
    ...b,
    size: Math.max(1, +(b.size * sizeScale).toFixed(2)),
    ...(b.tip === 'flat' && (rotate || mirrored) ? { angle: (mirrored ? -(b.angle ?? 45) : (b.angle ?? 45)) + rotate } : {}),
  });
  const mirrorAngle = (a) => {
    if (scaleX < 0 && scaleY < 0) return a + 180;
    if (scaleX < 0) return 180 - a;
    if (scaleY < 0) return -a;
    return a;
  };
  const mapShape = (shape, args) => {
    if (shape === 'polygon') return { shape: 'polygon', args: { ...args, points: args.points.map(pt), angle: 0 } };
    if (shape === 'rectangle' || shape === 'rounded_rectangle') {
      const cx = args.x + args.width / 2, cy = args.y + args.height / 2;
      const [ncx, ncy] = pt([cx, cy]);
      const nw = +(Math.abs(args.width * scaleX)).toFixed(2), nh = +(Math.abs(args.height * scaleY)).toFixed(2);
      const nextAngle = (mirrored ? -(args.angle || 0) : (args.angle || 0)) + rotate;
      return { shape, args: { ...args, x: +(ncx - nw / 2).toFixed(2), y: +(ncy - nh / 2).toFixed(2), width: nw, height: nh,
        ...(args.radius != null && { radius: +(args.radius * sizeScale).toFixed(2) }), ...(nextAngle && { angle: nextAngle }) } };
    }
    if (shape === 'arc') {
      const [ncx, ncy] = pt([args.cx, args.cy]);
      let sa = args.startAngle ?? 0, ea = args.endAngle ?? 180;
      if (scaleX < 0 || scaleY < 0) {
        const na = mirrorAngle(sa), nb = mirrorAngle(ea);
        sa = na; ea = nb;
      }
      const nextAngle = (mirrored ? -(args.angle || 0) : (args.angle || 0)) + rotate;
      return { shape: 'arc', args: { ...args, cx: ncx, cy: ncy, rx: Math.max(0.5, +(Math.abs(args.rx * scaleX)).toFixed(2)),
        ry: Math.max(0.5, +(Math.abs((args.ry ?? args.rx) * scaleY)).toFixed(2)), startAngle: sa, endAngle: ea, angle: nextAngle } };
    }
    const { cx, cy, rx, ry } = args;
    const [ncx, ncy] = pt([cx, cy]);
    const nextAngle = (mirrored ? -(args.angle || 0) : (args.angle || 0)) + rotate;
    return { shape: 'ellipse', args: { cx: ncx, cy: ncy, rx: Math.max(0.5, +(Math.abs(rx * scaleX)).toFixed(2)),
      ry: Math.max(0.5, +(Math.abs(ry * scaleY)).toFixed(2)), ...(nextAngle && { angle: nextAngle }) } };
  };
  return ops.map((op) => {
    if (op.type === 'stroke') {
      return {
        ...op,
        brush: scaleBrush(op.brush),
        strokes: op.strokes.map((s) => s.map(pt)),
        ...(op.rawStrokes && { rawStrokes: op.rawStrokes.map((s) => s.map(pt)) }),
      };
    }
    if (op.type === 'shape') {
      return {
        ...op,
        ...mapShape(op.shape, op.args),
        brush: scaleBrush(op.brush),
        ...(op.outlineBrush && { outlineBrush: scaleBrush(op.outlineBrush) }),
      };
    }
    if (op.type === 'fill') { const [nx, ny] = pt([op.x, op.y]); return { ...op, x: Math.round(nx), y: Math.round(ny) }; }
    if (op.type === 'erase') {
      return {
        ...op,
        brush: scaleBrush(op.brush),
        ...(op.shape ? mapShape(op.shape, op.args) : {}),
        ...(op.strokes ? { strokes: op.strokes.map((s) => s.map(pt)) } : {}),
        ...(op.rawStrokes ? { rawStrokes: op.rawStrokes.map((s) => s.map(pt)) } : {}),
      };
    }
    if (op.type === 'gradient') {
      const next = { ...op };
      if (op.type === 'gradient' && op.gradientType === 'radial') {
        const [ncx, ncy] = pt([op.cx, op.cy]);
        Object.assign(next, { cx: ncx, cy: ncy, r: +(op.r * sizeScale).toFixed(2), r0: +((op.r0 || 0) * sizeScale).toFixed(2) });
      } else {
        const [nx0, ny0] = pt([op.x0, op.y0]), [nx1, ny1] = pt([op.x1, op.y1]);
        Object.assign(next, { x0: nx0, y0: ny0, x1: nx1, y1: ny1 });
      }
      if (op.shape) { const ms = mapShape(op.shape, op.shapeArgs); next.shape = ms.shape; next.shapeArgs = ms.args; }
      return next;
    }
    if (op.type === 'text') {
      const [nx, ny] = pt([op.x, op.y]);
      return { ...op, x: nx, y: ny, size: Math.max(5, +(op.size * sizeScale).toFixed(2)), angle: (op.angle || 0) + rotate,
        ...(op.outlineWidth > 0 && { outlineWidth: +(op.outlineWidth * sizeScale).toFixed(2) }) };
    }
    if (op.type === 'effect') {
      return { ...op, size: op.crisp ? Math.max(1, Math.round(op.size * sizeScale)) : +(op.size * sizeScale).toFixed(2),
        blur: +((op.blur || 0) * sizeScale).toFixed(2),
        dx: +((op.dx || 0) * scaleX).toFixed(2), dy: +((op.dy || 0) * scaleY).toFixed(2) };
    }
    return op;
  });
}
