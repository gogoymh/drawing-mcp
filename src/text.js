// Pure-JS scalable vector & pixel text renderer supporting ASCII, common symbols, and all 11,172 Korean Hangul syllables.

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
  '<': [[[0.78, 0.2], [0.22, 0.54], [0.78, 0.88]]],
  '>': [[[0.22, 0.2], [0.78, 0.54], [0.22, 0.88]]],
  '|': [[[0.5, 0.02], [0.5, 1.04]]],
  '^': [[[0.2, 0.42], [0.5, 0.06], [0.8, 0.42]]],
  '♥': [[[0.5, 0.94], [0.12, 0.52], ...oval(0.31, 0.34, 0.19, 0.18, 180, 360, 8), ...oval(0.69, 0.34, 0.19, 0.18, 180, 360, 8), [0.88, 0.52], [0.5, 0.94]]],
  '★': [[[0.5, 0.06], [0.62, 0.38], [0.95, 0.38], [0.68, 0.58], [0.79, 0.92], [0.5, 0.72], [0.21, 0.92], [0.32, 0.58], [0.05, 0.38], [0.38, 0.38], [0.5, 0.06]]],
  '·': [[[0.5, 0.52], [0.5, 0.55]]],
  '…': [[[0.2, 0.95], [0.2, 0.98]], [[0.5, 0.95], [0.5, 0.98]], [[0.8, 0.95], [0.8, 0.98]]],
};

// Korean Hangul Jamo primitives in [0..1]x[0..1] box, scaled into syllable sub-boxes.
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

// Vertical vowel strokes inside [x0, y0, x1, y1]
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
    default: return [[[xm + (xr - xm) * 0.3, y0], [xm + (xr - xm) * 0.3, y1]]]; // ㅣ
  }
}

function horizVowel(v, x0, y0, x1, y1) {
  const xm = (x0 + x1) / 2, dx = (x1 - x0) * 0.16, ym = (y0 + y1) / 2;
  switch (v) {
    case 'ㅗ': return [[[x0, y1], [x1, y1]], [[xm, y0], [xm, y1]]];
    case 'ㅛ': return [[[x0, y1], [x1, y1]], [[xm - dx, y0], [xm - dx, y1]], [[xm + dx, y0], [xm + dx, y1]]];
    case 'ㅜ': return [[[x0, y0], [x1, y0]], [[xm, y0], [xm, y1]]];
    case 'ㅠ': return [[[x0, y0], [x1, y0]], [[xm - dx, y0], [xm - dx, y1]], [[xm + dx, y0], [xm + dx, y1]]];
    default: return [[[x0, ym], [x1, ym]]]; // ㅡ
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

/** Return { widthEm, strokes } for any character in normalized em coordinates. */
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
    const narrow = 'ijlI1.,:;\'|!'.includes(ch) ? 0.36 : 'mwMW@%'.includes(ch) ? 0.78 : '♥★'.includes(ch) ? 0.9 : 0.62;
    return { widthEm: narrow, strokes: ASCII_STROKES[ch] };
  }
  // Fallback box for unknown non-ASCII characters.
  return { widthEm: 0.7, strokes: [[[0.15, 0.1], [0.85, 0.1], [0.85, 0.9], [0.15, 0.9], [0.15, 0.1]]] };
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
    // Tokenize keeping spaces and individual CJK/Hangul characters breakable.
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
      while (cur.length > 1 && measureLine(cur, size, letterSpacing, pixelMode) > maxWidth) {
        let cut = 1;
        while (cut < cur.length && measureLine(cur.slice(0, cut + 1), size, letterSpacing, pixelMode) <= maxWidth) cut++;
        out.push(cur.slice(0, cut));
        cur = cur.slice(cut);
      }
    }
    if (cur) out.push(cur.trimEnd());
  }
  return out;
}

/**
 * Render `text` onto `canvas` on its active layer (caller snapshots first).
 * Supports `font` ('sans' | 'round' | 'bold' | 'pixel'), `size`, `color`, `outlineColor`, `outlineWidth`,
 * `align` ('left' | 'center' | 'right'), `lineHeight`, `letterSpacing`, `maxWidth`, and `angle` (degrees).
 */
export function paintTextOnCanvas(canvas, {
  text, x = 0, y = 0, size = 24, color = [0, 0, 0, 255], font = 'sans',
  align = 'left', lineHeight = 1.28, letterSpacing, maxWidth = 0, angle = 0,
  outlineColor = null, outlineWidth = 0, opacity = 1,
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

  if (pixelMode && rad === 0 && !(outlineWidth > 0)) {
    const sc = Math.max(1, Math.round(s / 7));
    const d = canvas.data, W = canvas.width, H = canvas.height;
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

  // Build world-space stroke polylines for all glyphs.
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

  const weight = font === 'bold' ? 0.145 : font === 'round' ? 0.12 : 0.095;
  const strokePx = Math.max(1.2, s * weight);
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
