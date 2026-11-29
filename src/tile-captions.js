// Hand-drawn 5×7 glyphs. Each row uses five bits, most significant pixel on the left.
const glyphs = {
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

const byBits = new Map(Object.entries(glyphs).map(([ch, rows]) => [rows.join(','), ch]));

export const CAPTION_BG = [242, 245, 248, 255];
export const QUERY_COLOR = [24, 32, 40, 255];
export const SCORE_COLOR = [32, 72, 112, 255];

/** Font scale, margins, character columns and line height for a tile of `width` px. */
export function captionLayout(width) {
  const scale = width >= 192 ? 2 : 1;
  const inset = Math.min(3 * scale, Math.max(0, Math.floor((width - 5 * scale) / 2)));
  const columns = Math.max(1, Math.floor((width - 2 * inset + scale) / (6 * scale)));
  const lineHeight = 9 * scale;
  return { scale, inset, columns, lineHeight };
}

/** Wrap text to `columns` characters per line, breaking words that exceed a full line. */
export function wrapCaption(text, columns) {
  const lines = [];
  let line = '';
  for (let word of String(text).trim().split(/\s+/u)) {
    if (!word) continue;
    word = word.replace(/[^ -~]/gu, '?');
    if (line && line.length + 1 + word.length <= columns) {
      line += ' ' + word;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > columns) {
      lines.push(word.slice(0, columns));
      word = word.slice(columns);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

function drawLine(pixels, width, line, left, top, scale, color) {
  let x = left;
  for (const char of line) {
    glyphs[char].forEach((bits, row) => {
      for (let col = 0; col < 5; col++) {
        if (!(bits & (16 >> col))) continue;
        for (let dy = 0; dy < scale; dy++) {
          const offset = ((top + row * scale + dy) * width + x + col * scale) * 4;
          for (let dx = 0; dx < scale && x + col * scale + dx < width; dx++) pixels.set(color, offset + dx * 4);
        }
      }
    });
    x += 6 * scale;
  }
}

/** Build the static caption strips once. All tiles share a height so the artwork and scores line up. */
export function tileCaptions(clips, width) {
  const { scale, inset, columns, lineHeight } = captionLayout(width);
  const labels = clips.map(({ query, score }) => query == null ? null : {
    query: wrapCaption(query, columns),
    score: wrapCaption(Number.isFinite(score) ? `${score}/10` : 'Unscored', columns),
  });
  const maxLines = Math.max(0, ...labels.map((label) => label ? label.query.length + label.score.length : 0));
  const height = maxLines ? 2 * inset + maxLines * lineHeight : 0;
  const strips = labels.map((label) => {
    if (!label) return null;
    const strip = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < strip.length; p += 4) strip.set(CAPTION_BG, p);
    label.query.forEach((line, i) => drawLine(strip, width, line, inset, inset + i * lineHeight, scale, QUERY_COLOR));
    const scoreTop = height - inset - label.score.length * lineHeight;
    label.score.forEach((line, i) => drawLine(strip, width, line, inset, scoreTop + i * lineHeight, scale, SCORE_COLOR));
    return strip;
  });
  return { height, strips };
}

/** Decode rendered 5x7 bitmap text lines back from an RGB or RGBA buffer region. */
export function readCaption(pixels, stride, ox, oy, width, height, channels = 3) {
  if (height <= 0) return [];
  const { scale, inset, columns, lineHeight } = captionLayout(width);
  const rows = Math.floor((height - 2 * inset) / lineHeight);
  const lines = [];
  for (let r = 0; r < rows; r++) {
    const top = oy + inset + r * lineHeight;
    let chars = '';
    for (let c = 0; c < columns; c++) {
      const left = ox + inset + c * 6 * scale;
      if (left + 5 * scale > ox + width) break;
      const bits = [];
      for (let gy = 0; gy < 7; gy++) {
        let mask = 0;
        for (let gx = 0; gx < 5; gx++) {
          const i = ((top + gy * scale) * stride + left + gx * scale) * channels;
          if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 540) mask |= 16 >> gx;
        }
        bits.push(mask);
      }
      const ch = byBits.get(bits.join(','));
      if (ch === undefined) throw new Error(`unrecognized glyph bits ${bits.join(',')} at row ${r} col ${c}`);
      chars += ch;
    }
    lines.push(chars.trimEnd());
  }
  return lines;
}
