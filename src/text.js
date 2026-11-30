// Global Unicode text renderer:
// 1. Pixel mode: crisp 5x7 pixel-art bitmap font.
// 2. System typography (default): native OS / system text shaping (macOS Cocoa/CoreText, Linux rsvg-convert/Pango, Windows System.Drawing)
//    supporting ALL Unicode languages, scripts, RTL/BiDi, Indic/Arabic/Thai shaping, CJK, and Emoji with zero npm dependencies.
// 3. Pure-JS vector stroke fallback: Latin + NFD European diacritics, Greek, Cyrillic, Japanese Kana, Korean Hangul, and global symbols.
import { execFileSync } from 'node:child_process';
import { renderLayerEffect } from './curves.js';
import { decodePNG } from './png.js';

// 5x7 bitmap glyphs for pixel font & UI overlays (grid rulers, animation sheet numbers).
const PIXEL_GLYPHS = {
  A: [14,17,17,31,17,17,17], B: [30,17,17,30,17,17,30], C: [14,17,16,16,16,17,14],
  D: [30,17,17,17,17,17,30], E: [31,16,16,30,16,16,31], F: [31,16,16,30,16,16,16],
  G: [14,17,16,23,17,17,15], H: [17,17,17,31,17,17,17], I: [14,4,4,4,4,4,14],
  J: [7,2,2,2,2,18,12], K: [17,18,20,24,20,18,17], L: [16,16,16,16,16,16,31],
  M: [17,27,21,21,17,17,17], N: [17,25,25,21,19,19,17], O: [14,17,17,17,17,17,14],
  P: [30,17,17,30,16,16,16], Q: [14,17,17,17,21,18,13], R: [30,17,17,30,20,18,17],
  S: [15,16,16,14,1,1,30], T: [31,4,4,4,4,4,4], U: [17,17,17,17,17,17,14],
  V: [17,17,17,17,17,10,4], W: [17,17,17,21,21,21,10], X: [17,17,10,4,10,17,17],
  Y: [17,17,10,4,4,4,4], Z: [31,1,2,4,8,16,31],
  a: [0,0,14,1,15,17,15], b: [16,16,22,25,17,17,30], c: [0,0,14,17,16,17,14],
  d: [1,1,13,19,17,17,15], e: [0,0,14,17,31,16,14], f: [6,9,8,28,8,8,8],
  g: [0,0,15,17,15,1,14], h: [16,16,22,25,17,17,17], i: [4,0,12,4,4,4,14],
  j: [2,0,6,2,2,18,12], k: [16,16,18,20,24,20,18], l: [12,4,4,4,4,4,14],
  m: [0,0,26,21,21,21,21], n: [0,0,22,25,17,17,17], o: [0,0,14,17,17,17,14],
  p: [0,0,30,17,30,16,16], q: [0,0,15,17,15,1,1], r: [0,0,22,25,16,16,16],
  s: [0,0,15,16,14,1,30], t: [8,8,28,8,8,9,6], u: [0,0,17,17,17,19,13],
  v: [0,0,17,17,17,10,4], w: [0,0,17,17,21,21,10], x: [0,0,17,10,4,10,17],
  y: [0,0,17,17,15,1,14], z: [0,0,31,2,4,8,31],
  0: [14,17,19,21,25,17,14], 1: [4,12,4,4,4,4,14], 2: [14,17,1,2,4,8,31],
  3: [30,1,1,14,1,1,30], 4: [2,6,10,18,31,2,2], 5: [31,16,16,30,1,1,30],
  6: [6,8,16,30,17,17,14], 7: [31,1,2,4,8,8,8], 8: [14,17,17,14,17,17,14],
  9: [14,17,17,15,1,2,12],
  ' ': [0,0,0,0,0,0,0], '!': [4,4,4,4,4,0,4], '?': [14,17,1,2,4,0,4],
  '.': [0,0,0,0,0,0,4], ',': [0,0,0,0,0,4,8], ':': [0,0,4,0,0,4,0], ';': [0,0,4,0,0,4,8],
  "'": [4,4,8,0,0,0,0], '"': [10,10,10,0,0,0,0], '`': [8,4,0,0,0,0,0],
  '-': [0,0,0,31,0,0,0], '_': [0,0,0,0,0,0,31], '/': [1,1,2,4,8,16,16],
  '\\': [16,16,8,4,2,1,1], '(': [2,4,8,8,8,4,2], ')': [8,4,2,2,2,4,8],
  '[': [14,8,8,8,8,8,14], ']': [14,2,2,2,2,2,14], '{': [6,8,8,16,8,8,6], '}': [12,2,2,1,2,2,12],
  '<': [1,2,4,8,4,2,1], '>': [16,8,4,2,4,8,16], '|': [4,4,4,4,4,4,4],
  '+': [0,4,4,31,4,4,0], '=': [0,0,31,0,31,0,0], '*': [0,17,10,31,10,17,0],
  '#': [10,10,31,10,31,10,10], '&': [12,18,20,8,21,18,13], '@': [14,17,23,21,23,16,14],
  '%': [24,25,2,4,8,19,3], '$': [4,15,20,14,5,30,4], '^': [4,10,17,0,0,0,0], '~': [0,0,9,22,0,0,0],
};

/** Stamp tiny 5x7 ASCII labels onto an RGBA buffer (used by view_canvas grid & frame sheet). */
export function stampTinyText(rgba, W, H, str, left, top, scale = 1, fg = [255, 255, 255, 255], bg = [0, 0, 0, 170]) {
  const s = Math.max(1, Math.round(scale));
  const text = String(str);
  const bw = text.length * 6 * s + s, bh = 7 * s + 2 * s;
  if (bg) {
    for (let dy = 0; dy < bh; dy++) {
      const py = top + dy - s;
      if (py < 0 || py >= H) continue;
      for (let dx = 0; dx < bw; dx++) {
        const px = left + dx - s;
        if (px < 0 || px >= W) continue;
        const o = (py * W + px) * 4, sa = bg[3] / 255, da = rgba[o + 3] / 255, oa = sa + da * (1 - sa);
        for (let k = 0; k < 3; k++) rgba[o + k] = (bg[k] * sa + rgba[o + k] * da * (1 - sa)) / oa;
        rgba[o + 3] = oa * 255;
      }
    }
  }
  let x = left;
  for (const ch of text) {
    const rows = PIXEL_GLYPHS[ch] || PIXEL_GLYPHS['?'];
    rows.forEach((bits, r) => {
      for (let c = 0; c < 5; c++) {
        if (!(bits & (16 >> c))) continue;
        for (let dy = 0; dy < s; dy++) {
          const py = top + r * s + dy;
          if (py < 0 || py >= H) continue;
          for (let dx = 0; dx < s; dx++) {
            const px = x + c * s + dx;
            if (px < 0 || px >= W) continue;
            rgba.set(fg, (py * W + px) * 4);
          }
        }
      }
    });
    x += 6 * s;
  }
}

// Helper for smooth ellipse arcs inside normalized [0..1]x[0..1] glyph boxes.
function oval(cx, cy, rx, ry, a0 = 0, a1 = 360, steps = 16) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const th = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(th), cy + ry * Math.sin(th)]);
  }
  return pts;
}

// Normalized vector strokes in [0..1] width x [0..1] cap-height (descenders go to 1.25).
const ASCII_STROKES = {
  A: [[[0.08, 1], [0.5, 0.04], [0.92, 1]], [[0.22, 0.66], [0.78, 0.66]]],
  B: [[[0.14, 0.04], [0.14, 1]], [[0.14, 0.04], [0.62, 0.04], ...oval(0.62, 0.27, 0.26, 0.23, -90, 90, 10), [0.14, 0.5]], [[0.14, 0.5], [0.66, 0.5], ...oval(0.66, 0.75, 0.28, 0.25, -90, 90, 10), [0.14, 1]]],
  C: [oval(0.55, 0.52, 0.42, 0.48, 35, 325, 18)],
  D: [[[0.14, 0.04], [0.14, 1]], [[0.14, 0.04], [0.52, 0.04], ...oval(0.52, 0.52, 0.4, 0.48, -90, 90, 14), [0.14, 1]]],
  E: [[[0.84, 0.04], [0.14, 0.04], [0.14, 1], [0.86, 1]], [[0.14, 0.5], [0.74, 0.5]]],
  F: [[[0.84, 0.04], [0.14, 0.04], [0.14, 1]], [[0.14, 0.5], [0.74, 0.5]]],
  G: [[...oval(0.54, 0.52, 0.42, 0.48, 30, 335, 18), [0.92, 0.54], [0.56, 0.54]]],
  H: [[[0.14, 0.04], [0.14, 1]], [[0.86, 0.04], [0.86, 1]], [[0.14, 0.5], [0.86, 0.5]]],
  I: [[[0.26, 0.04], [0.74, 0.04]], [[0.5, 0.04], [0.5, 1]], [[0.26, 1], [0.74, 1]]],
  J: [[[0.3, 0.04], [0.82, 0.04]], [[0.68, 0.04], [0.68, 0.74], ...oval(0.42, 0.74, 0.26, 0.26, 0, 175, 10)]],
  K: [[[0.14, 0.04], [0.14, 1]], [[0.86, 0.04], [0.18, 0.56]], [[0.36, 0.42], [0.88, 1]]],
  L: [[[0.16, 0.04], [0.16, 1], [0.86, 1]]],
  M: [[[0.1, 1], [0.1, 0.04], [0.5, 0.62], [0.9, 0.04], [0.9, 1]]],
  N: [[[0.14, 1], [0.14, 0.04], [0.86, 1], [0.86, 0.04]]],
  O: [oval(0.5, 0.52, 0.4, 0.48, 0, 360, 20)],
  P: [[[0.14, 1], [0.14, 0.04], [0.6, 0.04], ...oval(0.6, 0.29, 0.28, 0.25, -90, 90, 10), [0.14, 0.54]]],
  Q: [oval(0.5, 0.5, 0.4, 0.46, 0, 360, 20), [[0.58, 0.68], [0.92, 1.04]]],
  R: [[[0.14, 1], [0.14, 0.04], [0.6, 0.04], ...oval(0.6, 0.28, 0.28, 0.24, -90, 90, 10), [0.14, 0.52]], [[0.54, 0.52], [0.88, 1]]],
  S: [[...oval(0.5, 0.28, 0.34, 0.24, 330, 110, 12), ...oval(0.5, 0.75, 0.36, 0.25, -80, 155, 12)]],
  T: [[[0.08, 0.04], [0.92, 0.04]], [[0.5, 0.04], [0.5, 1]]],
  U: [[[0.14, 0.04], [0.14, 0.68], ...oval(0.5, 0.68, 0.36, 0.32, 180, 0, 12), [0.86, 0.04]]],
  V: [[[0.1, 0.04], [0.5, 1], [0.9, 0.04]]],
  W: [[[0.06, 0.04], [0.28, 1], [0.5, 0.34], [0.72, 1], [0.94, 0.04]]],
  X: [[[0.12, 0.04], [0.88, 1]], [[0.88, 0.04], [0.12, 1]]],
  Y: [[[0.1, 0.04], [0.5, 0.52], [0.9, 0.04]], [[0.5, 0.52], [0.5, 1]]],
  Z: [[[0.12, 0.04], [0.88, 0.04], [0.12, 1], [0.88, 1]]],
  a: [[...oval(0.48, 0.46, 0.3, 0.14, 200, 360, 8), [0.78, 1]], oval(0.46, 0.79, 0.32, 0.21, 0, 360, 16)],
  b: [[[0.16, 0.02], [0.16, 1]], oval(0.5, 0.66, 0.34, 0.34, 0, 360, 16)],
  c: [oval(0.54, 0.66, 0.36, 0.34, 38, 322, 16)],
  d: [[[0.84, 0.02], [0.84, 1]], oval(0.5, 0.66, 0.34, 0.34, 0, 360, 16)],
  e: [[[0.14, 0.66], [0.86, 0.66], ...oval(0.5, 0.66, 0.36, 0.34, 0, -315, 16)]],
  f: [[...oval(0.62, 0.2, 0.22, 0.18, 340, 180, 8), [0.4, 1]], [[0.18, 0.42], [0.72, 0.42]]],
  g: [oval(0.5, 0.64, 0.34, 0.31, 0, 360, 16), [[0.84, 0.33], [0.84, 1.02], ...oval(0.5, 1.02, 0.34, 0.22, 0, 165, 10)]],
  h: [[[0.16, 0.02], [0.16, 1]], [[0.16, 0.56], ...oval(0.5, 0.56, 0.34, 0.24, 180, 360, 10), [0.84, 1]]],
  i: [[[0.5, 0.34], [0.5, 1]], [[0.5, 0.12], [0.5, 0.14]]],
  j: [[[0.58, 0.34], [0.58, 1.04], ...oval(0.36, 1.04, 0.22, 0.2, 0, 165, 8)], [[0.58, 0.12], [0.58, 0.14]]],
  k: [[[0.18, 0.02], [0.18, 1]], [[0.8, 0.34], [0.22, 0.72]], [[0.4, 0.6], [0.84, 1]]],
  l: [[[0.46, 0.02], [0.46, 0.88], ...oval(0.58, 0.88, 0.12, 0.12, 180, 75, 6)]],
  m: [[[0.08, 1], [0.08, 0.34]], [[0.08, 0.52], ...oval(0.29, 0.52, 0.21, 0.18, 180, 360, 8), [0.5, 1]], [[0.5, 0.52], ...oval(0.71, 0.52, 0.21, 0.18, 180, 360, 8), [0.92, 1]]],
  n: [[[0.16, 0.34], [0.16, 1]], [[0.16, 0.56], ...oval(0.5, 0.56, 0.34, 0.22, 180, 360, 10), [0.84, 1]]],
  o: [oval(0.5, 0.66, 0.36, 0.34, 0, 360, 16)],
  p: [[[0.16, 0.34], [0.16, 1.24]], oval(0.5, 0.66, 0.34, 0.32, 0, 360, 16)],
  q: [[[0.84, 0.34], [0.84, 1.24]], oval(0.5, 0.66, 0.34, 0.32, 0, 360, 16)],
  r: [[[0.22, 0.34], [0.22, 1]], [[0.22, 0.58], ...oval(0.54, 0.56, 0.32, 0.22, 180, 330, 8)]],
  s: [[...oval(0.5, 0.5, 0.3, 0.16, 335, 115, 10), ...oval(0.5, 0.83, 0.32, 0.17, -75, 155, 10)]],
  t: [[[0.46, 0.12], [0.46, 0.86], ...oval(0.64, 0.86, 0.18, 0.14, 180, 65, 8)], [[0.2, 0.36], [0.76, 0.36]]],
  u: [[[0.16, 0.34], [0.16, 0.78], ...oval(0.5, 0.78, 0.34, 0.22, 180, 0, 10), [0.84, 0.34]], [[0.84, 0.34], [0.84, 1]]],
  v: [[[0.12, 0.34], [0.5, 1], [0.88, 0.34]]],
  w: [[[0.06, 0.34], [0.28, 1], [0.5, 0.52], [0.72, 1], [0.94, 0.34]]],
  x: [[[0.16, 0.34], [0.84, 1]], [[0.84, 0.34], [0.16, 1]]],
  y: [[[0.14, 0.34], [0.5, 0.98]], [[0.86, 0.34], [0.34, 1.24]]],
  z: [[[0.16, 0.34], [0.84, 0.34], [0.16, 1], [0.84, 1]]],
  0: [oval(0.5, 0.52, 0.38, 0.48, 0, 360, 18)],
  1: [[[0.26, 0.22], [0.52, 0.04], [0.52, 1]], [[0.24, 1], [0.8, 1]]],
  2: [[...oval(0.5, 0.3, 0.34, 0.26, 200, 35, 12), [0.14, 1], [0.88, 1]]],
  3: [[...oval(0.48, 0.28, 0.32, 0.24, 210, 90, 12), ...oval(0.5, 0.75, 0.36, 0.25, -90, 155, 12)]],
  4: [[[0.68, 1], [0.68, 0.04], [0.12, 0.7], [0.9, 0.7]]],
  5: [[[0.82, 0.04], [0.2, 0.04], [0.16, 0.48], ...oval(0.5, 0.72, 0.36, 0.28, -110, 150, 12)]],
  6: [[...oval(0.54, 0.5, 0.38, 0.46, 325, 180, 10), ...oval(0.5, 0.7, 0.36, 0.3, 180, 540, 16)]],
  7: [[[0.12, 0.04], [0.88, 0.04], [0.38, 1]]],
  8: [oval(0.5, 0.27, 0.32, 0.23, 0, 360, 14), oval(0.5, 0.74, 0.37, 0.26, 0, 360, 16)],
  9: [oval(0.5, 0.34, 0.36, 0.3, 0, 360, 16), [...oval(0.46, 0.54, 0.38, 0.46, 0, 145, 10)]],
  '!': [[[0.5, 0.04], [0.5, 0.72]], [[0.5, 0.96], [0.5, 0.99]]],
  '?': [[...oval(0.5, 0.28, 0.34, 0.24, 200, 45, 12), [0.5, 0.58], [0.5, 0.72]], [[0.5, 0.96], [0.5, 0.99]]],
  '.': [[[0.5, 0.95], [0.5, 0.99]]],
  ',': [[[0.52, 0.94], [0.42, 1.16]]],
  ':': [[[0.5, 0.36], [0.5, 0.4]], [[0.5, 0.94], [0.5, 0.98]]],
  ';': [[[0.5, 0.36], [0.5, 0.4]], [[0.52, 0.94], [0.42, 1.16]]],
  '-': [[[0.2, 0.54], [0.8, 0.54]]],
  '_': [[[0.08, 1.04], [0.92, 1.04]]],
  '+': [[[0.5, 0.24], [0.5, 0.84]], [[0.18, 0.54], [0.82, 0.54]]],
  '=': [[[0.18, 0.38], [0.82, 0.38]], [[0.18, 0.7], [0.82, 0.7]]],
  '/': [[[0.82, 0.04], [0.18, 1.04]]],
  '\\': [[[0.18, 0.04], [0.82, 1.04]]],
  '(': [oval(0.68, 0.54, 0.32, 0.52, 115, 245, 12)],
  ')': [oval(0.32, 0.54, 0.32, 0.52, -65, 65, 12)],
  '[': [[[0.68, 0.04], [0.32, 0.04], [0.32, 1.04], [0.68, 1.04]]],
  ']': [[[0.32, 0.04], [0.68, 0.04], [0.68, 1.04], [0.32, 1.04]]],
  "'": [[[0.5, 0.04], [0.46, 0.28]]],
  '"': [[[0.34, 0.04], [0.32, 0.28]], [[0.66, 0.04], [0.64, 0.28]]],
  '~': [[...oval(0.32, 0.54, 0.18, 0.12, 180, 360, 8), ...oval(0.68, 0.54, 0.18, 0.12, 180, 0, 8)]],
  '*': [[[0.5, 0.2], [0.5, 0.68]], [[0.24, 0.32], [0.76, 0.56]], [[0.76, 0.32], [0.24, 0.56]]],
  '#': [[[0.34, 0.1], [0.26, 0.96]], [[0.74, 0.1], [0.66, 0.96]], [[0.12, 0.38], [0.88, 0.38]], [[0.1, 0.68], [0.86, 0.68]]],
  '%': [oval(0.28, 0.24, 0.14, 0.14, 0, 360, 10), [[0.82, 0.08], [0.18, 0.96]], oval(0.72, 0.8, 0.14, 0.14, 0, 360, 10)],
  '@': [oval(0.52, 0.56, 0.18, 0.18, 0, 360, 12), [[0.7, 0.38], [0.7, 0.72], ...oval(0.8, 0.72, 0.1, 0.1, 180, 20, 6), ...oval(0.5, 0.54, 0.42, 0.44, 15, -230, 18)]],
  '&': [[...oval(0.48, 0.26, 0.22, 0.18, 60, -240, 12), [0.88, 1]], [...oval(0.44, 0.74, 0.3, 0.24, 240, 40, 12), [0.88, 0.58]]],
  '$': [[...oval(0.5, 0.3, 0.32, 0.2, 335, 115, 10), ...oval(0.5, 0.74, 0.34, 0.22, -75, 155, 10)], [[0.5, 0], [0.5, 1.08]]],
  '€': [oval(0.58, 0.52, 0.38, 0.46, 35, 325, 16), [[0.1, 0.42], [0.72, 0.42]], [[0.1, 0.62], [0.68, 0.62]]],
  '£': [[...oval(0.58, 0.24, 0.24, 0.2, 340, 180, 10), [0.34, 0.98], [0.86, 0.98]], [[0.16, 0.56], [0.72, 0.56]]],
  '¥': [[[0.14, 0.04], [0.5, 0.5], [0.86, 0.04]], [[0.5, 0.5], [0.5, 1]], [[0.2, 0.58], [0.8, 0.58]], [[0.2, 0.76], [0.8, 0.76]]],
  '₩': [[[0.08, 0.04], [0.28, 1], [0.5, 0.32], [0.72, 1], [0.92, 0.04]], [[0.06, 0.46], [0.94, 0.46]], [[0.06, 0.66], [0.94, 0.66]]],
  '°': [oval(0.5, 0.22, 0.16, 0.16, 0, 360, 10)],
  '±': [[[0.5, 0.18], [0.5, 0.66]], [[0.2, 0.42], [0.8, 0.42]], [[0.2, 0.86], [0.8, 0.86]]],
  '×': [[[0.2, 0.28], [0.8, 0.82]], [[0.8, 0.28], [0.2, 0.82]]],
  '÷': [[[0.18, 0.54], [0.82, 0.54]], [[0.5, 0.26], [0.5, 0.3]], [[0.5, 0.78], [0.5, 0.82]]],
  '→': [[[0.1, 0.54], [0.88, 0.54]], [[0.64, 0.3], [0.88, 0.54], [0.64, 0.78]]],
  '←': [[[0.9, 0.54], [0.12, 0.54]], [[0.36, 0.3], [0.12, 0.54], [0.36, 0.78]]],
  '↑': [[[0.5, 0.9], [0.5, 0.12]], [[0.26, 0.36], [0.5, 0.12], [0.74, 0.36]]],
  '↓': [[[0.5, 0.1], [0.5, 0.88]], [[0.26, 0.64], [0.5, 0.88], [0.74, 0.64]]],
  '<': [[[0.78, 0.2], [0.22, 0.54], [0.78, 0.88]]],
  '>': [[[0.22, 0.2], [0.78, 0.54], [0.22, 0.88]]],
  '|': [[[0.5, 0.02], [0.5, 1.04]]],
  '^': [[[0.2, 0.42], [0.5, 0.06], [0.8, 0.42]]],
  '♥': [[[0.5, 0.94], [0.12, 0.52], ...oval(0.31, 0.34, 0.19, 0.18, 180, 360, 8), ...oval(0.69, 0.34, 0.19, 0.18, 180, 360, 8), [0.88, 0.52], [0.5, 0.94]]],
  '★': [[[0.5, 0.06], [0.62, 0.38], [0.95, 0.38], [0.68, 0.58], [0.79, 0.92], [0.5, 0.72], [0.21, 0.92], [0.32, 0.58], [0.05, 0.38], [0.38, 0.38], [0.5, 0.06]]],
  '·': [[[0.5, 0.52], [0.5, 0.55]]],
  '…': [[[0.2, 0.95], [0.2, 0.98]], [[0.5, 0.95], [0.5, 0.98]], [[0.8, 0.95], [0.8, 0.98]]],
  '—': [[[0.06, 0.54], [0.94, 0.54]]],
  '–': [[[0.14, 0.54], [0.86, 0.54]]],
  '¡': [[[0.5, 0.98], [0.5, 0.3]], [[0.5, 0.08], [0.5, 0.12]]],
  '¿': [[...oval(0.5, 0.76, 0.34, 0.24, 20, -135, 12), [0.5, 0.46], [0.5, 0.32]], [[0.5, 0.08], [0.5, 0.12]]],
  'ß': [[[0.18, 1], [0.18, 0.22], ...oval(0.46, 0.22, 0.28, 0.18, 180, 90, 10), ...oval(0.54, 0.72, 0.3, 0.28, -90, 145, 10)]],
  'ø': [oval(0.5, 0.66, 0.34, 0.32, 0, 360, 14), [[0.2, 1], [0.8, 0.32]]],
  'Ø': [oval(0.5, 0.52, 0.38, 0.46, 0, 360, 16), [[0.14, 1], [0.86, 0.04]]],
  'ł': [[[0.48, 0.02], [0.48, 0.98]], [[0.26, 0.62], [0.7, 0.38]]],
  'Ł': [[[0.2, 0.04], [0.2, 1], [0.86, 1]], [[0.1, 0.6], [0.56, 0.36]]],
  '。': [oval(0.32, 0.8, 0.14, 0.14, 0, 360, 10)],
  '、': [[[0.22, 0.74], [0.42, 0.96]]],
  '「': [[[0.72, 0.08], [0.28, 0.08], [0.28, 0.64]]],
  '」': [[[0.72, 0.36], [0.72, 0.92], [0.28, 0.92]]],
  '・': [[[0.5, 0.5], [0.5, 0.53]]],
  'ー': [[[0.12, 0.5], [0.88, 0.5]]],
};

// Combining diacritical marks (used via Unicode NFD decomposition for European / Vietnamese / Turkish Latin scripts).
const DIACRITICS = {
  '\u0300': (y) => [[[0.36, y - 0.18], [0.56, y - 0.04]]], // grave `
  '\u0301': (y) => [[[0.64, y - 0.18], [0.44, y - 0.04]]], // acute ´
  '\u0302': (y) => [[[0.3, y - 0.05], [0.5, y - 0.19], [0.7, y - 0.05]]], // circumflex ^
  '\u0303': (y) => [[[0.28, y - 0.08], [0.42, y - 0.16], [0.58, y - 0.06], [0.72, y - 0.14]]], // tilde ~
  '\u0304': (y) => [[[0.26, y - 0.1], [0.74, y - 0.1]]], // macron ¯
  '\u0306': (y) => [[[0.3, y - 0.16], [0.5, y - 0.04], [0.7, y - 0.16]]], // breve ˘
  '\u0307': (y) => [[[0.5, y - 0.12], [0.5, y - 0.09]]], // dot above
  '\u0308': (y) => [[[0.34, y - 0.12], [0.34, y - 0.09]], [[0.66, y - 0.12], [0.66, y - 0.09]]], // diaeresis ¨
  '\u030a': (y) => [oval(0.5, y - 0.12, 0.1, 0.08, 0, 360, 8)], // ring above °
  '\u030c': (y) => [[[0.3, y - 0.18], [0.5, y - 0.04], [0.7, y - 0.18]]], // caron ˇ
  '\u0327': () => [[[0.52, 1.0], [0.46, 1.12], [0.58, 1.16], [0.42, 1.22]]], // cedilla ¸
  '\u0323': () => [[[0.5, 1.14], [0.5, 1.17]]], // dot below
};

// Greek & Cyrillic vector glyphs for pure-JS fallback.
const EXTRA_SCRIPTS = {
  // Greek uppercase & lowercase
  Α: ASCII_STROKES.A, Β: ASCII_STROKES.B, Ε: ASCII_STROKES.E, Ζ: ASCII_STROKES.Z, Η: ASCII_STROKES.H,
  Ι: ASCII_STROKES.I, Κ: ASCII_STROKES.K, Μ: ASCII_STROKES.M, Ν: ASCII_STROKES.N, Ο: ASCII_STROKES.O,
  Ρ: ASCII_STROKES.P, Τ: ASCII_STROKES.T, Υ: ASCII_STROKES.Y, Χ: ASCII_STROKES.X,
  Γ: [[[0.16, 1], [0.16, 0.04], [0.84, 0.04]]],
  Δ: [[[0.1, 1], [0.5, 0.04], [0.9, 1], [0.1, 1]]],
  Θ: [oval(0.5, 0.52, 0.4, 0.48, 0, 360, 18), [[0.24, 0.52], [0.76, 0.52]]],
  Λ: [[[0.1, 1], [0.5, 0.04], [0.9, 1]]],
  Ξ: [[[0.14, 0.06], [0.86, 0.06]], [[0.24, 0.52], [0.76, 0.52]], [[0.14, 0.98], [0.86, 0.98]]],
  Π: [[[0.16, 1], [0.16, 0.06], [0.84, 0.06], [0.84, 1]]],
  Σ: [[[0.86, 0.06], [0.14, 0.06], [0.56, 0.52], [0.14, 0.98], [0.86, 0.98]]],
  Φ: [oval(0.5, 0.52, 0.36, 0.32, 0, 360, 16), [[0.5, 0.04], [0.5, 1]]],
  Ψ: [[[0.5, 0.04], [0.5, 1]], [[0.14, 0.12], [0.14, 0.46], ...oval(0.5, 0.46, 0.36, 0.24, 180, 0, 10), [0.86, 0.12]]],
  Ω: [[...oval(0.5, 0.48, 0.4, 0.44, 130, 410, 18)], [[0.1, 0.98], [0.34, 0.98]], [[0.66, 0.98], [0.9, 0.98]]],
  α: [oval(0.42, 0.66, 0.3, 0.32, 0, 360, 14), [[0.84, 0.34], [0.68, 0.98], [0.88, 0.98]]],
  β: [[[0.2, 1.2], [0.2, 0.16], ...oval(0.5, 0.24, 0.26, 0.18, 180, 90, 10), ...oval(0.52, 0.72, 0.3, 0.26, -90, 160, 10)]],
  γ: [[[0.16, 0.34], [0.5, 0.96], [0.84, 0.34]], [[0.5, 0.96], [0.5, 1.22]]],
  δ: [oval(0.5, 0.7, 0.34, 0.28, 0, 360, 14), [[0.76, 0.12], [0.36, 0.08], [0.28, 0.22], [0.76, 0.54]]],
  ε: [oval(0.54, 0.5, 0.3, 0.16, 30, 270, 10), oval(0.54, 0.82, 0.32, 0.18, 90, 330, 10)],
  ζ: [[[0.26, 0.14], [0.76, 0.14], [0.22, 0.72], ...oval(0.48, 0.86, 0.26, 0.18, 180, 0, 8), [0.58, 1.18]]],
  η: [[[0.18, 0.34], [0.18, 1]], [[0.18, 0.56], ...oval(0.5, 0.56, 0.32, 0.22, 180, 360, 10), [0.82, 1.22]]],
  θ: [oval(0.5, 0.56, 0.34, 0.44, 0, 360, 16), [[0.18, 0.56], [0.82, 0.56]]],
  ι: [[[0.5, 0.34], [0.5, 0.88], ...oval(0.62, 0.88, 0.12, 0.12, 180, 60, 6)]],
  κ: ASCII_STROKES.k,
  λ: [[[0.22, 0.08], [0.82, 1]], [[0.52, 0.54], [0.18, 1]]],
  μ: [[[0.2, 0.34], [0.2, 1.22]], [[0.2, 0.76], ...oval(0.52, 0.76, 0.32, 0.22, 180, 0, 10), [0.84, 0.34], [0.84, 1]]],
  ν: ASCII_STROKES.v,
  ξ: [[[0.26, 0.14], [0.76, 0.14]], oval(0.5, 0.44, 0.26, 0.16, 200, 90, 8), oval(0.5, 0.78, 0.3, 0.18, 220, 40, 8), [[0.56, 0.96], [0.46, 1.2]]],
  ο: ASCII_STROKES.o,
  π: [[[0.12, 0.38], [0.88, 0.38]], [[0.32, 0.38], [0.32, 1]], [[0.68, 0.38], [0.68, 1]]],
  ρ: [oval(0.5, 0.66, 0.32, 0.32, 0, 360, 14), [[0.18, 0.66], [0.18, 1.22]]],
  σ: [oval(0.46, 0.66, 0.32, 0.32, 0, 360, 14), [[0.46, 0.34], [0.88, 0.34]]],
  ς: [oval(0.54, 0.62, 0.34, 0.3, 35, 315, 14), [[0.54, 0.92], [0.66, 1.18]]],
  τ: [[[0.16, 0.36], [0.84, 0.36]], [[0.5, 0.36], [0.5, 0.88], ...oval(0.64, 0.88, 0.14, 0.12, 180, 60, 6)]],
  υ: ASCII_STROKES.u,
  φ: [oval(0.5, 0.66, 0.34, 0.3, 0, 360, 14), [[0.5, 0.32], [0.5, 1.22]]],
  χ: [[[0.18, 0.34], [0.82, 1.2]], [[0.82, 0.34], [0.18, 1.2]]],
  ψ: [[[0.5, 0.28], [0.5, 1.22]], [[0.16, 0.38], [0.16, 0.74], ...oval(0.5, 0.74, 0.34, 0.24, 180, 0, 10), [0.84, 0.38]]],
  ω: [[[0.1, 0.36], [0.1, 0.78], ...oval(0.3, 0.78, 0.2, 0.2, 180, 0, 8), [0.5, 0.54], ...oval(0.7, 0.78, 0.2, 0.2, 180, 0, 8), [0.9, 0.36]]],
  // Cyrillic uppercase & lowercase
  А: ASCII_STROKES.A, В: ASCII_STROKES.B, Е: ASCII_STROKES.E, К: ASCII_STROKES.K, М: ASCII_STROKES.M,
  Н: ASCII_STROKES.H, О: ASCII_STROKES.O, Р: ASCII_STROKES.P, С: ASCII_STROKES.C, Т: ASCII_STROKES.T,
  Х: ASCII_STROKES.X, а: ASCII_STROKES.a, е: ASCII_STROKES.e, о: ASCII_STROKES.o, р: ASCII_STROKES.p,
  с: ASCII_STROKES.c, у: ASCII_STROKES.y, х: ASCII_STROKES.x,
  Б: [[[0.82, 0.04], [0.16, 0.04], [0.16, 1], [0.6, 1], ...oval(0.6, 0.74, 0.26, 0.26, 90, -90, 10), [0.16, 0.48]]],
  Г: [[[0.18, 1], [0.18, 0.04], [0.86, 0.04]]],
  Д: [[[0.18, 0.88], [0.3, 0.06], [0.78, 0.06], [0.78, 0.88]], [[0.08, 1.06], [0.08, 0.88], [0.92, 0.88], [0.92, 1.06]]],
  Ж: [[[0.5, 0.04], [0.5, 1]], [[0.1, 0.06], [0.9, 0.98]], [[0.9, 0.06], [0.1, 0.98]]],
  З: ASCII_STROKES['3'],
  И: [[[0.14, 0.04], [0.14, 1], [0.86, 0.04], [0.86, 1]]],
  Й: [[[0.14, 0.14], [0.14, 1], [0.86, 0.14], [0.86, 1]], [[0.34, 0.02], [0.5, 0.09], [0.66, 0.02]]],
  Л: [[[0.12, 1], [0.34, 0.04], [0.84, 0.04], [0.84, 1]]],
  П: [[[0.16, 1], [0.16, 0.04], [0.84, 0.04], [0.84, 1]]],
  У: [[[0.14, 0.04], [0.52, 0.6]], [[0.86, 0.04], [0.3, 1]]],
  Ф: [oval(0.5, 0.5, 0.38, 0.3, 0, 360, 14), [[0.5, 0.04], [0.5, 1]]],
  Ц: [[[0.14, 0.04], [0.14, 0.9], [0.82, 0.9], [0.82, 0.04]], [[0.82, 0.9], [0.92, 0.9], [0.92, 1.08]]],
  Ч: [[[0.16, 0.04], [0.16, 0.44], [0.32, 0.58], [0.84, 0.58]], [[0.84, 0.04], [0.84, 1]]],
  Ш: [[[0.1, 0.04], [0.1, 1], [0.9, 1], [0.9, 0.04]], [[0.5, 0.04], [0.5, 1]]],
  Щ: [[[0.1, 0.04], [0.1, 0.92], [0.84, 0.92], [0.84, 0.04]], [[0.47, 0.04], [0.47, 0.92]], [[0.84, 0.92], [0.94, 0.92], [0.94, 1.08]]],
  Ы: [[[0.1, 0.04], [0.1, 1], [0.42, 1], ...oval(0.42, 0.74, 0.2, 0.24, 90, -90, 8), [0.1, 0.5]], [[0.86, 0.04], [0.86, 1]]],
  Ь: [[[0.18, 0.04], [0.18, 1], [0.6, 1], ...oval(0.6, 0.74, 0.24, 0.26, 90, -90, 10), [0.18, 0.48]]],
  Э: [oval(0.46, 0.52, 0.38, 0.46, -135, 135, 14), [[0.34, 0.52], [0.84, 0.52]]],
  Ю: [[[0.1, 0.04], [0.1, 1]], [[0.1, 0.52], [0.34, 0.52]], oval(0.62, 0.52, 0.28, 0.46, 0, 360, 14)],
  Я: [[[0.84, 1], [0.84, 0.04], [0.42, 0.04], ...oval(0.42, 0.28, 0.26, 0.24, -90, -270, 10), [0.84, 0.52]], [[0.48, 0.52], [0.16, 1]]],
  б: [oval(0.5, 0.7, 0.34, 0.28, 0, 360, 14), [[0.2, 0.62], [0.28, 0.16], [0.82, 0.06]]],
  в: [[[0.2, 0.34], [0.2, 1], [0.62, 1], ...oval(0.62, 0.82, 0.22, 0.18, 90, -90, 8), [0.2, 0.64]], [[0.2, 0.34], [0.58, 0.34], ...oval(0.58, 0.49, 0.2, 0.15, -90, 90, 8), [0.2, 0.64]]],
  г: [[[0.22, 1], [0.22, 0.34], [0.82, 0.34]]],
  д: [[[0.22, 0.88], [0.32, 0.34], [0.78, 0.34], [0.78, 0.88]], [[0.1, 1.08], [0.1, 0.88], [0.9, 0.88], [0.9, 1.08]]],
  ж: [[[0.5, 0.34], [0.5, 1]], [[0.12, 0.34], [0.88, 1]], [[0.88, 0.34], [0.12, 1]]],
  з: [[...oval(0.46, 0.5, 0.26, 0.16, 210, 90, 8), ...oval(0.5, 0.82, 0.3, 0.18, -90, 155, 8)]],
  и: [[[0.18, 0.34], [0.18, 1], [0.82, 0.34], [0.82, 1]]],
  й: [[[0.18, 0.38], [0.18, 1], [0.82, 0.38], [0.82, 1]], [[0.34, 0.16], [0.5, 0.24], [0.66, 0.16]]],
  к: [[[0.2, 0.34], [0.2, 1]], [[0.8, 0.34], [0.22, 0.68]], [[0.38, 0.58], [0.84, 1]]],
  л: [[[0.14, 1], [0.36, 0.34], [0.82, 0.34], [0.82, 1]]],
  м: [[[0.1, 1], [0.1, 0.34], [0.5, 0.74], [0.9, 0.34], [0.9, 1]]],
  н: [[[0.18, 0.34], [0.18, 1]], [[0.82, 0.34], [0.82, 1]], [[0.18, 0.66], [0.82, 0.66]]],
  п: [[[0.18, 1], [0.18, 0.34], [0.82, 0.34], [0.82, 1]]],
  т: [[[0.12, 0.34], [0.88, 0.34]], [[0.5, 0.34], [0.5, 1]]],
  ф: [oval(0.5, 0.66, 0.34, 0.26, 0, 360, 12), [[0.5, 0.2], [0.5, 1.2]]],
  ц: [[[0.16, 0.34], [0.16, 0.92], [0.8, 0.92], [0.8, 0.34]], [[0.8, 0.92], [0.9, 0.92], [0.9, 1.1]]],
  ч: [[[0.18, 0.34], [0.18, 0.62], [0.34, 0.72], [0.82, 0.72]], [[0.82, 0.34], [0.82, 1]]],
  ш: [[[0.1, 0.34], [0.1, 1], [0.9, 1], [0.9, 0.34]], [[0.5, 0.34], [0.5, 1]]],
  щ: [[[0.1, 0.34], [0.1, 0.92], [0.82, 0.92], [0.82, 0.34]], [[0.46, 0.34], [0.46, 0.92]], [[0.82, 0.92], [0.92, 0.92], [0.92, 1.1]]],
  ы: [[[0.12, 0.34], [0.12, 1], [0.42, 1], ...oval(0.42, 0.8, 0.18, 0.18, 90, -90, 8), [0.12, 0.62]], [[0.84, 0.34], [0.84, 1]]],
  ь: [[[0.2, 0.34], [0.2, 1], [0.6, 1], ...oval(0.6, 0.8, 0.22, 0.2, 90, -90, 8), [0.2, 0.6]]],
  э: [oval(0.46, 0.66, 0.34, 0.32, -135, 135, 12), [[0.34, 0.66], [0.8, 0.66]]],
  ю: [[[0.12, 0.34], [0.12, 1]], [[0.12, 0.66], [0.34, 0.66]], oval(0.62, 0.66, 0.26, 0.32, 0, 360, 12)],
  я: [[[0.82, 1], [0.82, 0.34], [0.42, 0.34], ...oval(0.42, 0.51, 0.24, 0.17, -90, -270, 8), [0.82, 0.68]], [[0.48, 0.68], [0.18, 1]]],
};

// Hangul Jamo primitives in [0..1]x[0..1] box, scaled into syllable sub-boxes.
const CONSONANT = {
  ㄱ: [[[0.1, 0.12], [0.9, 0.12], [0.9, 0.9]]],
  ㄴ: [[[0.12, 0.1], [0.12, 0.88], [0.9, 0.88]]],
  ㄷ: [[[0.88, 0.12], [0.12, 0.12], [0.12, 0.88], [0.9, 0.88]]],
  ㄹ: [[[0.1, 0.1], [0.88, 0.1], [0.88, 0.48], [0.12, 0.48], [0.12, 0.88], [0.9, 0.88]]],
  ㅁ: [[[0.12, 0.12], [0.88, 0.12], [0.88, 0.88], [0.12, 0.88], [0.12, 0.12]]],
  ㅂ: [[[0.14, 0.08], [0.14, 0.88], [0.86, 0.88], [0.86, 0.08]], [[0.14, 0.46], [0.86, 0.46]]],
  ㅅ: [[[0.5, 0.12], [0.1, 0.9]], [[0.5, 0.28], [0.9, 0.9]]],
  ㅇ: [oval(0.5, 0.5, 0.38, 0.38, 0, 360, 16)],
  ㅈ: [[[0.12, 0.14], [0.88, 0.14]], [[0.5, 0.14], [0.1, 0.9]], [[0.5, 0.34], [0.9, 0.9]]],
  ㅊ: [[[0.32, 0.04], [0.68, 0.04]], [[0.12, 0.24], [0.88, 0.24]], [[0.5, 0.24], [0.1, 0.92]], [[0.5, 0.42], [0.9, 0.92]]],
  ㅋ: [[[0.1, 0.12], [0.88, 0.12], [0.88, 0.9]], [[0.12, 0.48], [0.88, 0.48]]],
  ㅌ: [[[0.88, 0.12], [0.12, 0.12], [0.12, 0.88], [0.9, 0.88]], [[0.12, 0.48], [0.84, 0.48]]],
  ㅍ: [[[0.08, 0.14], [0.92, 0.14]], [[0.3, 0.14], [0.3, 0.86]], [[0.7, 0.14], [0.7, 0.86]], [[0.06, 0.86], [0.94, 0.86]]],
  ㅎ: [[[0.32, 0.04], [0.68, 0.04]], [[0.08, 0.22], [0.92, 0.22]], oval(0.5, 0.62, 0.34, 0.3, 0, 360, 14)],
};

function mapBox(strokes, x0, y0, x1, y1) {
  const w = x1 - x0, h = y1 - y0;
  return strokes.map((s) => s.map(([x, y]) => [x0 + x * w, y0 + y * h]));
}

function pairConsonant(a, b, x0, y0, x1, y1) {
  const xm = (x0 + x1) / 2;
  return [...mapBox(CONSONANT[a], x0, y0, xm - 0.01, y1), ...mapBox(CONSONANT[b], xm + 0.01, y0, x1, y1)];
}

const CHO_LIST = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JONG_LIST = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const DOUBLE_MAP = { ㄲ: ['ㄱ', 'ㄱ'], ㄸ: ['ㄷ', 'ㄷ'], ㅃ: ['ㅂ', 'ㅂ'], ㅆ: ['ㅅ', 'ㅅ'], ㅉ: ['ㅈ', 'ㅈ'],
  ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄶ: ['ㄴ', 'ㅎ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'],
  ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅀ: ['ㄹ', 'ㅎ'], ㅄ: ['ㅂ', 'ㅅ'] };

function drawConsonantBox(sym, x0, y0, x1, y1) {
  if (DOUBLE_MAP[sym]) return pairConsonant(DOUBLE_MAP[sym][0], DOUBLE_MAP[sym][1], x0, y0, x1, y1);
  return mapBox(CONSONANT[sym] || CONSONANT.ㅇ, x0, y0, x1, y1);
}

function vertVowel(v, x0, y0, x1, y1) {
  const xm = x0 + (x1 - x0) * 0.42, xr = x1 - (x1 - x0) * 0.08, ym = (y0 + y1) / 2, dy = (y1 - y0) * 0.14;
  switch (v) {
    case 'ㅏ': return [[[xm, y0], [xm, y1]], [[xm, ym], [xr, ym]]];
    case 'ㅐ': return [[[x0 + (x1 - x0) * 0.25, y0], [x0 + (x1 - x0) * 0.25, y1]], [[x0 + (x1 - x0) * 0.25, ym], [xr, ym]], [[xr, y0], [xr, y1]]];
    case 'ㅑ': return [[[xm, y0], [xm, y1]], [[xm, ym - dy], [xr, ym - dy]], [[xm, ym + dy], [xr, ym + dy]]];
    case 'ㅒ': return [[[x0 + (x1 - x0) * 0.22, y0], [x0 + (x1 - x0) * 0.22, y1]], [[x0 + (x1 - x0) * 0.22, ym - dy], [xr, ym - dy]], [[x0 + (x1 - x0) * 0.22, ym + dy], [xr, ym + dy]], [[xr, y0], [xr, y1]]];
    case 'ㅓ': return [[[xr, y0], [xr, y1]], [[x0, ym], [xr, ym]]];
    case 'ㅔ': return [[[xm, y0], [xm, y1]], [[x0, ym], [xm, ym]], [[xr, y0], [xr, y1]]];
    case 'ㅕ': return [[[xr, y0], [xr, y1]], [[x0, ym - dy], [xr, ym - dy]], [[x0, ym + dy], [xr, ym + dy]]];
    case 'ㅖ': return [[[xm, y0], [xm, y1]], [[x0, ym - dy], [xm, ym - dy]], [[x0, ym + dy], [xm, ym + dy]], [[xr, y0], [xr, y1]]];
    default: return [[[xm + (xr - xm) * 0.3, y0], [xm + (xr - xm) * 0.3, y1]]];
  }
}

function horizVowel(v, x0, y0, x1, y1) {
  const xm = (x0 + x1) / 2, dx = (x1 - x0) * 0.16, ym = (y0 + y1) / 2;
  switch (v) {
    case 'ㅗ': return [[[x0, y1], [x1, y1]], [[xm, y0], [xm, y1]]];
    case 'ㅛ': return [[[x0, y1], [x1, y1]], [[xm - dx, y0], [xm - dx, y1]], [[xm + dx, y0], [xm + dx, y1]]];
    case 'ㅜ': return [[[x0, y0], [x1, y0]], [[xm, y0], [xm, y1]]];
    case 'ㅠ': return [[[x0, y0], [x1, y0]], [[xm - dx, y0], [xm - dx, y1]], [[xm + dx, y0], [xm + dx, y1]]];
    default: return [[[x0, ym], [x1, ym]]];
  }
}

const JUNG_LIST = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const MIXED_VOWEL = { ㅘ: ['ㅗ', 'ㅏ'], ㅙ: ['ㅗ', 'ㅐ'], ㅚ: ['ㅗ', 'ㅣ'], ㅝ: ['ㅜ', 'ㅓ'], ㅞ: ['ㅜ', 'ㅔ'], ㅟ: ['ㅜ', 'ㅣ'], ㅢ: ['ㅡ', 'ㅣ'] };

function hangulSyllableStrokes(choIdx, jungIdx, jongIdx) {
  const cho = CHO_LIST[choIdx], jung = JUNG_LIST[jungIdx], jong = JONG_LIST[jongIdx];
  const hasJong = jongIdx > 0;
  const topB = hasJong ? 0.63 : 0.96;
  const out = [];
  if (MIXED_VOWEL[jung]) {
    const [hv, vv] = MIXED_VOWEL[jung];
    out.push(...drawConsonantBox(cho, 0.08, 0.04, 0.56, topB * 0.6));
    out.push(...horizVowel(hv, 0.04, topB * 0.66, 0.62, topB * 0.96));
    out.push(...vertVowel(vv, 0.64, 0.04, 0.95, topB));
  } else if (['ㅗ', 'ㅛ', 'ㅜ', 'ㅠ', 'ㅡ'].includes(jung)) {
    out.push(...drawConsonantBox(cho, 0.14, 0.04, 0.86, topB * 0.58));
    out.push(...horizVowel(jung, 0.06, topB * 0.66, 0.94, topB * 0.98));
  } else {
    out.push(...drawConsonantBox(cho, 0.06, 0.08, 0.52, topB * 0.92));
    out.push(...vertVowel(jung, 0.56, 0.04, 0.94, topB));
  }
  if (hasJong) out.push(...drawConsonantBox(jong, 0.16, 0.69, 0.86, 0.98));
  return out;
}

const COMPAT_VOWELS = new Set(JUNG_LIST);

/** Return { widthEm, strokes } for any character in normalized em coordinates (pure-JS fallback & textAsPath). */
export function glyphStrokes(ch) {
  if (ch === ' ') return { widthEm: 0.36, strokes: [] };
  const cp = ch.codePointAt(0);
  if (cp >= 0xac00 && cp <= 0xd7a3) {
    const idx = cp - 0xac00;
    const cho = Math.floor(idx / 588), jung = Math.floor((idx % 588) / 28), jong = idx % 28;
    return { widthEm: 0.94, strokes: hangulSyllableStrokes(cho, jung, jong) };
  }
  if (CONSONANT[ch] || DOUBLE_MAP[ch]) return { widthEm: 0.84, strokes: drawConsonantBox(ch, 0.1, 0.1, 0.9, 0.9) };
  if (COMPAT_VOWELS.has(ch)) {
    if (MIXED_VOWEL[ch]) {
      const [hv, vv] = MIXED_VOWEL[ch];
      return { widthEm: 0.86, strokes: [...horizVowel(hv, 0.06, 0.45, 0.62, 0.85), ...vertVowel(vv, 0.64, 0.08, 0.94, 0.92)] };
    }
    if (['ㅗ', 'ㅛ', 'ㅜ', 'ㅠ', 'ㅡ'].includes(ch)) return { widthEm: 0.84, strokes: horizVowel(ch, 0.08, 0.32, 0.92, 0.76) };
    return { widthEm: 0.72, strokes: vertVowel(ch, 0.18, 0.08, 0.86, 0.92) };
  }
  if (ASCII_STROKES[ch]) {
    const narrow = 'ijlI1.,:;\'|!¡'.includes(ch) ? 0.36 : 'mwMW@%€₩'.includes(ch) ? 0.78 : '♥★。、「」ー'.includes(ch) ? 0.9 : 0.62;
    return { widthEm: narrow, strokes: ASCII_STROKES[ch] };
  }
  if (EXTRA_SCRIPTS[ch]) {
    return { widthEm: 0.68, strokes: EXTRA_SCRIPTS[ch] };
  }
  // NFD decomposition: handles accented Latin/Cyrillic/Greek letters (é, ñ, ü, ç, ă, ệ, ё, ώ, ...).
  const nfd = ch.normalize('NFD');
  if (nfd.length >= 2) {
    const base = nfd[0];
    const baseGlyph = ASCII_STROKES[base] || EXTRA_SCRIPTS[base];
    if (baseGlyph) {
      const strokes = baseGlyph.map((s) => s.slice());
      const topY = base >= 'a' && base <= 'z' ? 0.28 : 0.02;
      for (const mark of [...nfd.slice(1)]) {
        if (DIACRITICS[mark]) strokes.push(...DIACRITICS[mark](topY));
      }
      const narrow = 'ijlI'.includes(base) ? 0.42 : 'mwMW'.includes(base) ? 0.78 : 0.64;
      return { widthEm: narrow, strokes };
    }
  }
  // Fallback glyph for scripts requiring full system shaping (CJK ideographs, Arabic, Indic, Emoji, etc.).
  return { widthEm: 0.88, strokes: [[[0.15, 0.1], [0.85, 0.1], [0.85, 0.9], [0.15, 0.9], [0.15, 0.1]]] };
}

function measureLine(str, size, letterSpacing, pixelMode) {
  if (pixelMode) {
    const sc = Math.max(1, Math.round(size / 7));
    return str.length ? str.length * 6 * sc - sc + (str.length - 1) * letterSpacing : 0;
  }
  let w = 0;
  const chars = [...str];
  chars.forEach((ch, i) => {
    w += glyphStrokes(ch).widthEm * size + (i < chars.length - 1 ? letterSpacing : 0);
  });
  return w;
}

function wrapTextLines(rawText, size, letterSpacing, maxWidth, pixelMode) {
  const paragraphs = String(rawText ?? '').split(/\r?\n/);
  if (!(maxWidth > 0)) return paragraphs;
  const out = [];
  for (const para of paragraphs) {
    if (!para) { out.push(''); continue; }
    const tokens = para.match(/\S+|\s+/g) || [para];
    let cur = '';
    for (const tok of tokens) {
      if (/^\s+$/.test(tok)) {
        if (cur) cur += ' ';
        continue;
      }
      const cand = cur ? cur + tok : tok;
      if (!cur || measureLine(cand, size, letterSpacing, pixelMode) <= maxWidth) {
        cur = cand;
      } else {
        out.push(cur.trimEnd());
        cur = tok;
      }
      const chars = [...cur];
      while (chars.length > 1 && measureLine(chars.join(''), size, letterSpacing, pixelMode) > maxWidth) {
        let cut = 1;
        while (cut < chars.length && measureLine(chars.slice(0, cut + 1).join(''), size, letterSpacing, pixelMode) <= maxWidth) cut++;
        out.push(chars.slice(0, cut).join(''));
        chars.splice(0, cut);
      }
      cur = chars.join('');
    }
    if (cur) out.push(cur.trimEnd());
  }
  return out;
}

// ---------- Native OS / System Unicode Typography Backend (Zero npm dependencies) ----------

const SYSTEM_TEXT_CACHE = new Map();
const MAX_CACHE = 32;
let rsvgChecked = false, rsvgAvailable = false;

function hasRsvgConvert() {
  if (rsvgChecked) return rsvgAvailable;
  rsvgChecked = true;
  try {
    execFileSync(process.env.DRAWING_MCP_RSVG || 'rsvg-convert', ['--version'], { stdio: 'ignore', timeout: 2000 });
    rsvgAvailable = true;
  } catch {
    rsvgAvailable = false;
  }
  return rsvgAvailable;
}

const DARWIN_JXA_SCRIPT = `
ObjC.import("Cocoa");
function run(argv) {
  const p = JSON.parse(argv[0]);
  const weight = p.font === "bold" ? $.NSFontWeightBold : p.font === "round" ? $.NSFontWeightSemibold : $.NSFontWeightMedium;
  let font = null;
  if (p.fontFamily) font = $.NSFont.fontWithNameSize(p.fontFamily, p.size);
  if (!font || font.isNil()) {
    if (p.font === "serif") font = $.NSFont.fontWithNameSize("Georgia", p.size) || $.NSFont.systemFontOfSize(p.size);
    else if (p.font === "mono") font = $.NSFont.monospacedSystemFontOfSizeWeight(p.size, weight);
    else if (p.font === "round") {
      const base = $.NSFont.systemFontOfSizeWeight(p.size, weight);
      const desc = base.fontDescriptor.fontDescriptorWithDesign($.NSFontDescriptorSystemDesignRounded);
      font = (desc && !desc.isNil()) ? $.NSFont.fontWithDescriptorSize(desc, p.size) : base;
    } else {
      font = $.NSFont.systemFontOfSizeWeight(p.size, weight);
    }
  }
  const pStyle = $.NSMutableParagraphStyle.alloc.init;
  pStyle.alignment = p.align === "center" ? $.NSTextAlignmentCenter : p.align === "right" ? $.NSTextAlignmentRight : $.NSTextAlignmentLeft;
  pStyle.lineHeightMultiple = Math.max(0.8, (p.lineHeight || 1.28) / 1.2);
  pStyle.lineBreakMode = $.NSLineBreakByWordWrapping;
  const attrs = $.NSMutableDictionary.dictionary;
  attrs.setObjectForKey(font, $.NSFontAttributeName);
  attrs.setObjectForKey(
    $.NSColor.colorWithSRGBRedGreenBlueAlpha(p.color[0] / 255, p.color[1] / 255, p.color[2] / 255, (p.color[3] / 255) * p.opacity),
    $.NSForegroundColorAttributeName
  );
  attrs.setObjectForKey(pStyle, $.NSParagraphStyleAttributeName);
  if (p.letterSpacing) attrs.setObjectForKey($(p.letterSpacing), $.NSKernAttributeName);

  const nsStr = $.NSString.stringWithString(p.text);
  const drawOpts = $.NSStringDrawingUsesLineFragmentOrigin | $.NSStringDrawingUsesFontLeading;
  const limitW = p.maxWidth > 0 ? p.maxWidth : 100000;
  const bounds = nsStr.boundingRectWithSizeOptionsAttributes($.NSMakeSize(limitW, 100000), drawOpts, attrs);
  const pad = Math.max(4, Math.ceil(p.size * 0.2));
  const textW = Math.max(1, Math.ceil(bounds.size.width));
  const textH = Math.max(1, Math.ceil(bounds.size.height));
  const bw = textW + pad * 2, bh = textH + pad * 2;
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, bw, bh, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0
  );
  const rawCtx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  const ctx = $.NSGraphicsContext.graphicsContextWithCGContextFlipped(rawCtx.CGContext, true);
  ctx.shouldAntialias = true;
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext(ctx);
  const cg = rawCtx.CGContext;
  $.CGContextTranslateCTM(cg, 0, bh);
  $.CGContextScaleCTM(cg, 1, -1);
  nsStr.drawWithRectOptionsAttributes($.NSMakeRect(pad, pad, textW, textH), drawOpts, attrs);
  $.NSGraphicsContext.restoreGraphicsState;
  const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
  return JSON.stringify({
    width: textW, height: textH, pad,
    png: ObjC.unwrap(png.base64EncodedStringWithOptions(0)),
  });
}
`;

function escXml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderViaRsvg({ text, size, font, fontFamily, align, lineHeight, letterSpacing, maxWidth, color, opacity }) {
  const s = Math.max(5, +size || 24);
  const lines = wrapTextLines(text, s, letterSpacing || 0, maxWidth || 0, false);
  const stepY = s * (lineHeight || 1.28);
  const estW = Math.max(s * 2, ...(maxWidth > 0 ? [maxWidth] : lines.map((l) => [...l].length * s * 1.15)));
  const pad = Math.max(4, Math.ceil(s * 0.25));
  const W = Math.min(4096, Math.ceil(estW + pad * 2));
  const H = Math.min(4096, Math.ceil(lines.length * stepY + s * 0.4 + pad * 2));
  const fam = fontFamily || (font === 'serif' ? 'serif' : font === 'mono' ? 'monospace' : font === 'round' ? 'ui-rounded, sans-serif' : 'sans-serif');
  const weight = font === 'bold' ? '700' : font === 'round' ? '600' : '500';
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const ax = align === 'center' ? W / 2 : align === 'right' ? W - pad : pad;
  const hex = '#' + color.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const op = ((color[3] ?? 255) / 255) * opacity;
  const ls = letterSpacing ? ` letter-spacing="${letterSpacing}"` : '';
  const tspans = lines.map((line, i) => `<tspan x="${ax}" y="${pad + s * 0.85 + i * stepY}">${escXml(line || ' ')}</tspan>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><text font-family="${escXml(fam)}" font-size="${s}" font-weight="${weight}" text-anchor="${anchor}" direction="auto" fill="${hex}" fill-opacity="${op.toFixed(3)}"${ls}>${tspans}</text></svg>`;
  const pngBuf = execFileSync(process.env.DRAWING_MCP_RSVG || 'rsvg-convert', ['-f', 'png'], { input: svg, maxBuffer: 32 * 1024 * 1024, timeout: 6000 });
  const dec = decodePNG(pngBuf);
  return cropDecodedText(dec, pad, lines.length);
}

function cropDecodedText(dec, pad, linesCount) {
  const { width: W, height: H, data } = dec;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3] > 0) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0) return { width: 1, height: 1, pad: 0, lines: linesCount, bitmap: { width: 1, height: 1, data: new Uint8ClampedArray(4) } };
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const sub = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    sub.set(data.subarray(((y0 + y) * W + x0) * 4, ((y0 + y) * W + x0 + cw) * 4), y * cw * 4);
  }
  return { width: cw, height: ch, pad: 0, lines: linesCount, bitmap: { width: cw, height: ch, data: sub } };
}

const WIN_PS_SCRIPT = `
Add-Type -AssemblyName System.Drawing
$p = $env:DM_TEXT_JSON | ConvertFrom-Json
$fam = if ($p.fontFamily) { $p.fontFamily } elseif ($p.font -eq "serif") { "Georgia" } elseif ($p.font -eq "mono") { "Consolas" } else { "Segoe UI" }
$style = if ($p.font -eq "bold") { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
$f = New-Object System.Drawing.Font($fam, [float]$p.size, $style, [System.Drawing.GraphicsUnit]::Pixel)
$sf = New-Object System.Drawing.StringFormat
$sf.Alignment = if ($p.align -eq "center") { [System.Drawing.StringAlignment]::Center } elseif ($p.align -eq "right") { [System.Drawing.StringAlignment]::Far } else { [System.Drawing.StringAlignment]::Near }
$tmpBmp = New-Object System.Drawing.Bitmap(1, 1)
$tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
$lim = if ($p.maxWidth -gt 0) { New-Object System.Drawing.SizeF([float]$p.maxWidth, 100000) } else { New-Object System.Drawing.SizeF(100000, 100000) }
$sz = $tmpG.MeasureString($p.text, $f, $lim, $sf)
$pad = [Math]::Max(4, [int][Math]::Ceiling($p.size * 0.2))
$tw = [Math]::Max(1, [int][Math]::Ceiling($sz.Width))
$th = [Math]::Max(1, [int][Math]::Ceiling($sz.Height))
$bmp = New-Object System.Drawing.Bitmap(($tw + $pad * 2), ($th + $pad * 2), [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$col = [System.Drawing.Color]::FromArgb([int]([Math]::Round($p.color[3] * $p.opacity)), [int]$p.color[0], [int]$p.color[1], [int]$p.color[2])
$br = New-Object System.Drawing.SolidBrush($col)
$rect = New-Object System.Drawing.RectangleF($pad, $pad, $tw, $th)
$g.DrawString($p.text, $f, $br, $rect, $sf)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$out = @{ width = $tw; height = $th; pad = $pad; png = [Convert]::ToBase64String($ms.ToArray()) }
$out | ConvertTo-Json -Compress
`;

/** Render Unicode text via the host OS native text shaper (returns null if unavailable so pure-JS fallback runs). */
function renderSystemText(opts) {
  if (process.env.DRAWING_MCP_TEXT_ENGINE === 'vector') return null;
  const key = JSON.stringify([opts.text, opts.size, opts.font, opts.fontFamily || '', opts.align, opts.lineHeight, opts.letterSpacing || 0, opts.maxWidth || 0, opts.color, opts.opacity]);
  if (SYSTEM_TEXT_CACHE.has(key)) return SYSTEM_TEXT_CACHE.get(key);

  let rendered = null;
  try {
    if (process.platform === 'darwin') {
      const raw = execFileSync('osascript', ['-l', 'JavaScript', '-e', DARWIN_JXA_SCRIPT, JSON.stringify(opts)], {
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 6000, stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      const parsed = JSON.parse(raw);
      const dec = decodePNG(Buffer.from(parsed.png, 'base64'));
      rendered = {
        width: parsed.width,
        height: parsed.height,
        pad: parsed.pad,
        lines: String(opts.text).split(/\r?\n/).length,
        bitmap: dec,
      };
    } else if (hasRsvgConvert()) {
      rendered = renderViaRsvg(opts);
    } else if (process.platform === 'win32') {
      const raw = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', WIN_PS_SCRIPT], {
        env: { ...process.env, DM_TEXT_JSON: JSON.stringify(opts) },
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      const parsed = JSON.parse(raw);
      const dec = decodePNG(Buffer.from(parsed.png, 'base64'));
      rendered = {
        width: parsed.width,
        height: parsed.height,
        pad: parsed.pad,
        lines: String(opts.text).split(/\r?\n/).length,
        bitmap: dec,
      };
    }
  } catch {
    rendered = null;
  }

  if (rendered) {
    if (SYSTEM_TEXT_CACHE.size >= MAX_CACHE) SYSTEM_TEXT_CACHE.delete(SYSTEM_TEXT_CACHE.keys().next().value);
    SYSTEM_TEXT_CACHE.set(key, rendered);
  }
  return rendered;
}

/** Composite a rendered text RGBA bitmap onto canvas with optional sticker outline and rotation around (x, y). */
function blitTextBitmap(canvas, rendered, { x, y, align, angle, outlineColor, outlineWidth, opacity }) {
  let srcW = rendered.bitmap.width, srcH = rendered.bitmap.height, src = rendered.bitmap.data;
  let pad = rendered.pad || 0;

  if (outlineColor && outlineWidth > 0) {
    const ow = Math.max(1, Math.ceil(+outlineWidth));
    const nw = srcW + ow * 2, nh = srcH + ow * 2;
    const expanded = new Uint8ClampedArray(nw * nh * 4);
    for (let row = 0; row < srcH; row++) {
      expanded.set(src.subarray(row * srcW * 4, (row + 1) * srcW * 4), ((row + ow) * nw + ow) * 4);
    }
    const halo = renderLayerEffect(expanded, nw, nh, { effect: 'outline', size: +outlineWidth, color: outlineColor, opacity });
    // Composite crisp text over its Euclidean outline
    for (let i = 0; i < expanded.length; i += 4) {
      const sa = expanded[i + 3] / 255;
      if (sa <= 0) continue;
      const da = halo[i + 3] / 255, oa = sa + da * (1 - sa);
      if (oa <= 0) continue;
      for (let k = 0; k < 3; k++) halo[i + k] = (expanded[i + k] * sa + halo[i + k] * da * (1 - sa)) / oa;
      halo[i + 3] = oa * 255;
    }
    srcW = nw; srcH = nh; src = halo; pad += ow;
  }

  const leftOff = align === 'center' ? -rendered.width / 2 : align === 'right' ? -rendered.width : 0;
  const rad = (+angle * Math.PI) / 180;
  if (Math.abs(rad) < 1e-4) {
    canvas.blitImage(src, srcW, srcH, { x: x + leftOff - pad, y: y - pad, width: srcW, height: srcH, opacity: 1, filter: 'nearest' });
    return;
  }
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const corners = [
    [leftOff - pad, -pad],
    [leftOff - pad + srcW, -pad],
    [leftOff - pad + srcW, -pad + srcH],
    [leftOff - pad, -pad + srcH],
  ].map(([lx, ly]) => [x + lx * cos - ly * sin, y + lx * sin + ly * cos]);
  const bx0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0]))));
  const by0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1]))));
  const bx1 = Math.min(canvas.width, Math.ceil(Math.max(...corners.map((c) => c[0]))));
  const by1 = Math.min(canvas.height, Math.ceil(Math.max(...corners.map((c) => c[1]))));
  const col = [0, 0, 0, 0];
  for (let py = by0; py < by1; py++) {
    for (let px = bx0; px < bx1; px++) {
      const dx = px + 0.5 - x, dy = py + 0.5 - y;
      const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
      const sx = lx - (leftOff - pad) - 0.5, sy = ly - (-pad) - 0.5;
      if (sx < -0.5 || sy < -0.5 || sx >= srcW - 0.5 || sy >= srcH - 0.5) continue;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx))), x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy))), y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0)), fy = Math.max(0, Math.min(1, sy - y0));
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const i00 = (y0 * srcW + x0) * 4, i10 = (y0 * srcW + x1) * 4, i01 = (y1 * srcW + x0) * 4, i11 = (y1 * srcW + x1) * 4;
      const a00 = (src[i00 + 3] / 255) * w00, a10 = (src[i10 + 3] / 255) * w10;
      const a01 = (src[i01 + 3] / 255) * w01, a11 = (src[i11 + 3] / 255) * w11;
      const aSum = a00 + a10 + a01 + a11;
      if (aSum <= 0) continue;
      for (let k = 0; k < 3; k++) col[k] = (src[i00 + k] * a00 + src[i10 + k] * a10 + src[i01 + k] * a01 + src[i11 + k] * a11) / aSum;
      col[3] = aSum * 255;
      canvas.blend((py * canvas.width + px) * 4, col, 1, false);
    }
  }
}

/** Compute wrapped lines, dimensions, and world-space glyph stroke polylines for text layout & SVG export. */
export function layoutText({
  text, x = 0, y = 0, size = 24, font = 'sans',
  align = 'left', lineHeight = 1.28, letterSpacing, maxWidth = 0, angle = 0,
}) {
  const s = Math.max(5, +size || 24);
  const pixelMode = font === 'pixel' && [...String(text)].every((ch) => PIXEL_GLYPHS[ch] || ch === '\n');
  const gap = letterSpacing != null ? +letterSpacing : pixelMode ? 0 : Math.max(1, s * 0.08);
  const lines = wrapTextLines(text, s, gap, +maxWidth || 0, pixelMode);
  const widths = lines.map((l) => measureLine(l, s, gap, pixelMode));
  const blockW = Math.max(0, ...widths);
  const stepY = pixelMode ? Math.max(1, Math.round(s / 7)) * 9 : s * (+lineHeight || 1.28);
  const blockH = lines.length ? (lines.length - 1) * stepY + s : 0;

  const rad = (+angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const mapPt = (lx, ly) => [x + lx * cos - ly * sin, y + lx * sin + ly * cos];

  const allStrokes = [];
  lines.forEach((line, li) => {
    const lw = widths[li];
    let lx = align === 'center' ? -lw / 2 : align === 'right' ? -lw : 0;
    const ly = li * stepY;
    const chars = [...line];
    chars.forEach((ch, ci) => {
      const g = glyphStrokes(ch);
      const cw = g.widthEm * s;
      for (const poly of g.strokes) {
        allStrokes.push(poly.map(([gx, gy]) => mapPt(lx + gx * cw, ly + gy * s)));
      }
      lx += cw + (ci < chars.length - 1 ? gap : 0);
    });
  });

  const leftOff = align === 'center' ? -blockW / 2 : align === 'right' ? -blockW : 0;
  const corners = [
    mapPt(leftOff, 0),
    mapPt(leftOff + blockW, 0),
    mapPt(leftOff + blockW, blockH),
    mapPt(leftOff, blockH),
  ];
  const weight = font === 'bold' ? 0.145 : font === 'round' ? 0.12 : 0.095;
  const strokePx = Math.max(1.2, s * weight);
  return { s, pixelMode, gap, lines, widths, blockW, blockH, stepY, rad, mapPt, allStrokes, corners, strokePx };
}

/**
 * Render global Unicode `text` onto `canvas` on its active layer (caller snapshots first).
 * Supports `font` ('sans' | 'round' | 'bold' | 'serif' | 'mono' | 'pixel'), optional `fontFamily`,
 * `size`, `color`, `outlineColor`, `outlineWidth`, `align`, `lineHeight`, `letterSpacing`, `maxWidth`, and `angle`.
 */
export function paintTextOnCanvas(canvas, {
  text, x = 0, y = 0, size = 24, color = [0, 0, 0, 255], font = 'sans', fontFamily = '',
  align = 'left', lineHeight = 1.28, letterSpacing, maxWidth = 0, angle = 0,
  outlineColor = null, outlineWidth = 0, opacity = 1,
}) {
  const layout = layoutText({ text, x, y, size, font, align, lineHeight, letterSpacing, maxWidth, angle });
  const { s, pixelMode, gap, lines, widths, blockW, blockH, stepY, rad, allStrokes, strokePx } = layout;

  // Pixel-art bitmap mode for crisp pixel typography.
  if (pixelMode && rad === 0 && !(outlineWidth > 0)) {
    const sc = Math.max(1, Math.round(s / 7));
    const W = canvas.width, H = canvas.height;
    const col = [color[0], color[1], color[2], Math.round(color[3] * opacity)];
    lines.forEach((line, li) => {
      const lw = widths[li];
      let lx = align === 'center' ? -lw / 2 : align === 'right' ? -lw : 0;
      const ly = li * stepY;
      for (const ch of line) {
        const rows = PIXEL_GLYPHS[ch] || PIXEL_GLYPHS['?'];
        rows.forEach((bits, r) => {
          for (let c = 0; c < 5; c++) {
            if (!(bits & (16 >> c))) continue;
            for (let dy = 0; dy < sc; dy++) {
              const py = Math.round(y + ly + r * sc + dy);
              if (py < 0 || py >= H) continue;
              for (let dx = 0; dx < sc; dx++) {
                const px = Math.round(x + lx + c * sc + dx);
                if (px < 0 || px >= W) continue;
                canvas.blend((py * W + px) * 4, col, 1, false);
              }
            }
          }
        });
        lx += 6 * sc + gap;
      }
    });
    return { lines: lines.length, width: Math.round(blockW), height: Math.round(blockH) };
  }

  // Native OS / system typography: full Unicode, BiDi/RTL, Indic/Arabic/Thai shaping, CJK & Emoji.
  if (font !== 'pixel') {
    const sys = renderSystemText({
      text: String(text), size: s, font, fontFamily, align,
      lineHeight: +lineHeight || 1.28, letterSpacing: letterSpacing != null ? +letterSpacing : 0,
      maxWidth: +maxWidth || 0, color, opacity: Math.max(0, Math.min(1, +opacity)),
    });
    if (sys) {
      blitTextBitmap(canvas, sys, { x, y, align, angle, outlineColor, outlineWidth, opacity: Math.max(0, Math.min(1, +opacity)) });
      return { lines: sys.lines, width: Math.round(sys.width), height: Math.round(sys.height) };
    }
  }

  // Pure-JS vector stroke fallback (works even in minimal headless containers with no system fonts).
  const brushBase = {
    size: strokePx,
    opacity: Math.max(0, Math.min(1, +opacity)),
    hardness: font === 'pixel' ? 1 : font === 'round' ? 0.82 : 0.9,
    ...(font === 'pixel' && { aliased: true }),
  };

  if (outlineColor && outlineWidth > 0) {
    const outBrush = { ...brushBase, size: strokePx + +outlineWidth * 2, hardness: Math.min(0.95, brushBase.hardness) };
    for (const pts of allStrokes) canvas.stroke(pts, outBrush, outlineColor);
  }
  for (const pts of allStrokes) canvas.stroke(pts, brushBase, color);
  return { lines: lines.length, width: Math.round(blockW), height: Math.round(blockH) };
}
