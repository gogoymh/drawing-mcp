// Minimal, dependency-free animated GIF89a encoder for RGBA frames.
// One global palette (median cut over all frames, refined towards the colors actually painted), frames stored as changed-region deltas.

const WHITE = [255, 255, 255];

/** Composite an RGBA pixel over the background: [r, g, b] as whole numbers. */
function flat(d, i, bg) {
  const a = d[i + 3] / 255, ia = 1 - a;
  return [(d[i] * a + bg[0] * ia) | 0, (d[i + 1] * a + bg[1] * ia) | 0, (d[i + 2] * a + bg[2] * ia) | 0];
}

/** Composite an RGBA pixel over the background and reduce it to a 15-bit key (5 bits per channel). */
function key15(d, i, bg) {
  const [r, g, b] = flat(d, i, bg);
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

const dist = (r, g, b, c) => 2 * (c[0] - r) ** 2 + 4 * (c[1] - g) ** 2 + 3 * (c[2] - b) ** 2;

/**
 * Median-cut a 15-bit color histogram into at most `max` RGB colors, then move each color to the mean of the pixels
 * that land on it (a few k-means rounds). sums holds the true r, g, b totals per histogram cell, so a palette entry is
 * the average of real pixel colors, not of 5-bit cell numbers: smooth gradients band far less.
 */
function medianCut(hist, sums, max) {
  const colors = [];
  for (let k = 0; k < hist.length; k++) if (hist[k]) colors.push(k);
  const ch = (k, c) => (k >> (10 - 5 * c)) & 31;
  const boxes = [colors];
  while (boxes.length < max) {
    let best = -1, bestScore = 0, bestCh = 0;
    boxes.forEach((box, bi) => {
      if (box.length < 2) return;
      let pop = 0;
      for (const k of box) pop += hist[k];
      for (let c = 0; c < 3; c++) {
        let lo = 31, hi = 0;
        for (const k of box) { const v = ch(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
        const score = (hi - lo) * Math.sqrt(pop);
        if (score > bestScore) { bestScore = score; best = bi; bestCh = c; }
      }
    });
    if (best < 0) break;
    const box = boxes[best].sort((a, b) => ch(a, bestCh) - ch(b, bestCh));
    let half = 0, acc = 0;
    for (const k of box) half += hist[k];
    half /= 2;
    let cut = 1;
    for (; cut < box.length - 1; cut++) { acc += hist[box[cut - 1]]; if (acc >= half) break; }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  const mean = (cells) => {
    let n = 0, r = 0, g = 0, b = 0;
    for (const k of cells) { n += hist[k]; r += sums[k * 3]; g += sums[k * 3 + 1]; b += sums[k * 3 + 2]; }
    return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : null;
  };
  let palette = boxes.map(mean);
  for (let round = 0; round < KMEANS_ROUNDS; round++) {
    const groups = palette.map(() => []);
    for (const k of colors) {
      const n = hist[k], r = sums[k * 3] / n, g = sums[k * 3 + 1] / n, b = sums[k * 3 + 2] / n;
      let best = 0, bd = Infinity;
      for (let i = 0; i < palette.length; i++) { const dd = dist(r, g, b, palette[i]); if (dd < bd) { bd = dd; best = i; } }
      groups[best].push(k);
    }
    palette = palette.map((c, i) => mean(groups[i]) ?? c);
  }
  return palette;
}
const KMEANS_ROUNDS = 4;

/** LZW-compress palette indices into GIF image data sub-blocks. */
function lzw(indices, minCode = 8) {
  const clear = 1 << minCode, eoi = clear + 1;
  const bytes = [];
  let size = minCode + 1, next = eoi + 1, acc = 0, bits = 0;
  const emit = (code) => {
    acc |= code << bits; bits += size;
    while (bits >= 8) { bytes.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  const dict = new Map();
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); dict.clear(); size = minCode + 1; next = eoi + 1; }
    else { if (next >= 1 << size) size++; dict.set(key, next++); }
    prefix = k;
  }
  emit(prefix);
  if (next >= 1 << size && size < 12) size++; // the decoder grows its code size after reading the last code
  emit(eoi);
  if (bits > 0) bytes.push(acc & 255);
  const out = [minCode];
  for (let i = 0; i < bytes.length; i += 255) {
    const n = Math.min(255, bytes.length - i);
    out.push(n);
    for (let j = 0; j < n; j++) out.push(bytes[i + j]);
  }
  out.push(0);
  return Buffer.from(out);
}

/**
 * Encode RGBA frames into an animated GIF.
 * @param {number} width
 * @param {number} height
 * @param {Array<ArrayLike<number> | (() => ArrayLike<number>)>} frames RGBA pixel arrays, or functions returning them (decoded lazily, twice)
 * @param {{ delay?: number | number[], loop?: number, background?: number[] }} [opts] delay in ms per frame (GIF stores 10ms units); loop 0 = forever
 */
export function encodeGIF(width, height, frames, { delay = 100, loop = 0, background = WHITE } = {}) {
  if (!frames.length) throw new Error('encodeGIF needs at least one frame');
  const get = (f) => (typeof f === 'function' ? f() : f);
  const n = width * height;

  // Pass 1: shared palette from a sampled histogram of every frame.
  const hist = new Uint32Array(32768), sums = new Float64Array(32768 * 3);
  const count = (d, p, weight) => {
    const [r, g, b] = flat(d, p * 4, background), k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    hist[k] += weight; sums[k * 3] += r * weight; sums[k * 3 + 1] += g * weight; sums[k * 3 + 2] += b * weight;
  };
  const step = Math.max(1, Math.floor((n * frames.length) / 400000));
  for (const f of frames) {
    const d = get(f);
    for (let p = 0; p < n; p += step) count(d, p, 1);
  }
  const last = get(frames[frames.length - 1]);
  for (let p = 0; p < n; p++) count(last, p, 4); // the finished picture matters most
  const palette = medianCut(hist, sums, 255);
  const clear = palette.length; // reserved transparent index: pixels unchanged since the previous frame compress to runs of it
  palette.push([0, 0, 0]);
  const lookup = new Int16Array(32768).fill(-1);
  const nearest = (k) => { // a cell's pixels go to the palette color closest to their own average (the cell's middle when it was never counted)
    if (lookup[k] >= 0) return lookup[k];
    const seen = hist[k], mid = (v) => (v << 3) + 3.5;
    const r = seen ? sums[k * 3] / seen : mid((k >> 10) & 31), g = seen ? sums[k * 3 + 1] / seen : mid((k >> 5) & 31), b = seen ? sums[k * 3 + 2] / seen : mid(k & 31);
    let best = 0, bd = Infinity;
    for (let i = 0; i < clear; i++) { const dd = dist(r, g, b, palette[i]); if (dd < bd) { bd = dd; best = i; } }
    return (lookup[k] = best);
  };

  const tableBits = Math.max(1, Math.ceil(Math.log2(palette.length)));
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'ascii');
  head.writeUInt16LE(width, 6);
  head.writeUInt16LE(height, 8);
  head[10] = 0x80 | 0x70 | (tableBits - 1); // global table, 8-bit color resolution
  const table = Buffer.alloc(3 << tableBits);
  palette.forEach((c, i) => table.set(c, i * 3));
  const parts = [head, table, Buffer.from([0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, loop & 255, loop >> 8, 0])];

  // Pass 2: index each frame, write only the rectangle that changed since the previous one.
  let prev = null, pendingGce = null, pendingCs = 0;
  const flushDelay = () => { if (pendingGce) pendingGce.writeUInt16LE(Math.min(65535, Math.max(2, Math.round(pendingCs))), 4); };
  frames.forEach((f, fi) => {
    const d = get(f);
    const cur = new Uint8Array(n);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        cur[p] = nearest(key15(d, p * 4, background));
        if (!prev || cur[p] !== prev[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    const ms = Array.isArray(delay) ? delay[fi] ?? delay[delay.length - 1] : delay;
    if (prev && x1 < 0) { pendingCs += ms / 10; return; } // nothing changed: hold the previous frame longer
    flushDelay();
    const gce = Buffer.from([0x21, 0xf9, 4, prev ? 0x05 : 0x04, 0, 0, clear, 0]); // disposal 1: keep previous pixels; then transparent = unchanged
    pendingGce = gce; pendingCs = ms / 10;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = (y0 + y) * width + x0;
      for (let x = 0; x < w; x++) sub[y * w + x] = prev && cur[o + x] === prev[o + x] ? clear : cur[o + x];
    }
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(x0, 1); desc.writeUInt16LE(y0, 3); desc.writeUInt16LE(w, 5); desc.writeUInt16LE(h, 7);
    parts.push(gce, desc, lzw(sub, Math.max(2, tableBits)));
    prev = cur;
  });
  flushDelay();
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
