// Small GIF89a decoder for tests: returns every frame fully composited as RGB plus its delay.
export function decodeGIF(buf) {
  if (buf.toString('ascii', 0, 6) !== 'GIF89a') throw new Error('not a GIF89a');
  const width = buf.readUInt16LE(6), height = buf.readUInt16LE(8);
  let pos = 13, palette = null, loop = null;
  if (buf[10] & 0x80) { const size = 3 << ((buf[10] & 7) + 1); palette = buf.subarray(pos, pos + size); pos += size; }
  const screen = new Uint8Array(width * height * 3).fill(0);
  const frames = [];
  let delay = 0, transparent = -1;
  const blocks = () => { const out = []; while (buf[pos]) { out.push(buf.subarray(pos + 1, pos + 1 + buf[pos])); pos += buf[pos] + 1; } pos++; return Buffer.concat(out); };
  while (pos < buf.length) {
    const b = buf[pos++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[pos++];
      const data = blocks();
      if (label === 0xf9) { delay = data.readUInt16LE(1) * 10; transparent = data[0] & 1 ? data[3] : -1; }
      if (label === 0xff && data.toString('ascii', 0, 11) === 'NETSCAPE2.0') loop = data.readUInt16LE(12);
      continue;
    }
    if (b !== 0x2c) throw new Error(`bad block 0x${b.toString(16)} at ${pos - 1}`);
    const x0 = buf.readUInt16LE(pos), y0 = buf.readUInt16LE(pos + 2), w = buf.readUInt16LE(pos + 4), h = buf.readUInt16LE(pos + 6);
    const flags = buf[pos + 8]; pos += 9;
    let pal = palette;
    if (flags & 0x80) { const size = 3 << ((flags & 7) + 1); pal = buf.subarray(pos, pos + size); pos += size; }
    const min = buf[pos++];
    const idx = lzwDecode(blocks(), min, w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = idx[y * w + x], o = ((y0 + y) * width + x0 + x) * 3;
      if (c === transparent) continue;
      screen[o] = pal[c * 3]; screen[o + 1] = pal[c * 3 + 1]; screen[o + 2] = pal[c * 3 + 2];
    }
    frames.push({ rgb: screen.slice(), delay, transparent });
    transparent = -1;
  }
  return { width, height, loop, frames };
}

function lzwDecode(data, min, count) {
  const clear = 1 << min, eoi = clear + 1;
  let size = min + 1, next = eoi + 1, prev = null, bitPos = 0;
  let dict = [];
  const reset = () => { dict = Array.from({ length: clear }, (_, i) => [i]); dict.push(null, null); size = min + 1; next = eoi + 1; prev = null; };
  reset();
  const out = [];
  while (true) {
    let code = 0;
    for (let i = 0; i < size; i++, bitPos++) {
      if ((bitPos >> 3) >= data.length) throw new Error('LZW data ran out');
      code |= ((data[bitPos >> 3] >> (bitPos & 7)) & 1) << i;
    }
    if (code === clear) { reset(); continue; }
    if (code === eoi) break;
    let entry;
    if (prev === null) entry = dict[code];
    else {
      entry = code < next ? dict[code] : [...dict[prev], dict[prev][0]];
      if (!entry) throw new Error(`bad LZW code ${code}`);
      if (next < 4096) dict[next++] = [...dict[prev], entry[0]];
    }
    out.push(...entry);
    prev = code;
    if (next === 1 << size && size < 12) size++;
  }
  if (out.length !== count) throw new Error(`expected ${count} pixels, got ${out.length}`);
  return out;
}
