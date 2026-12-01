// Minimal, dependency-free PNG codec for 8-bit RGBA images.
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function imageHeader(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  return chunk('IHDR', ihdr);
}

function compressedPixels(width, height, rgba, level) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return deflateSync(raw, { level });
}

/** Encode RGBA pixels (length width*height*4) into a PNG buffer. */
export function encodePNG(width, height, rgba, level = 6) {
  return Buffer.concat([
    SIGNATURE, imageHeader(width, height),
    chunk('IDAT', compressedPixels(width, height, rgba, level)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Encode a looping APNG, with one full RGBA frame per 1/fps seconds or optional per-frame durationsMs (loops = 0 means forever). */
export function encodeAPNG(width, height, frames, fps, loops = 0, durationsMs = null) {
  const control = Buffer.alloc(8);
  control.writeUInt32BE(frames.length, 0);
  control.writeUInt32BE(loops, 4);
  const parts = [SIGNATURE, imageHeader(width, height), chunk('acTL', control)];
  let seq = 0;
  for (let fi = 0; fi < frames.length; fi++) {
    const getPixels = frames[fi];
    const frame = Buffer.alloc(26);
    frame.writeUInt32BE(seq++, 0);
    frame.writeUInt32BE(width, 4);
    frame.writeUInt32BE(height, 8);
    const customMs = durationsMs?.[fi];
    if (customMs != null && Number.isFinite(+customMs) && +customMs > 0) {
      frame.writeUInt16BE(Math.min(65535, Math.max(1, Math.round(+customMs))), 20);
      frame.writeUInt16BE(1000, 22);
    } else {
      frame.writeUInt16BE(1, 20);
      frame.writeUInt16BE(fps, 22);
    }
    // Full frames replace the previous pixels, including transparent areas.
    parts.push(chunk('fcTL', frame));
    const pixels = compressedPixels(width, height, getPixels(), 6);
    if (seq === 1) {
      parts.push(chunk('IDAT', pixels));
    } else {
      const index = Buffer.alloc(4);
      index.writeUInt32BE(seq++, 0);
      parts.push(chunk('fdAT', Buffer.concat([index, pixels])));
    }
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode a non-interlaced PNG (RGBA, RGB, grayscale, grayscale+alpha, or indexed palette) into { width, height, data }. */
export function decodePNG(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG file');
  let pos = 8, width = 0, height = 0, bitDepth = 8, colorType = 6, plte = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('Interlaced PNG is not supported');
      const okDepth = colorType === 3 ? [1, 2, 4, 8].includes(bitDepth) : bitDepth === 8;
      if (!okDepth || ![0, 2, 3, 4, 6].includes(colorType)) {
        throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType})`);
      }
    } else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  if (colorType === 6 && bitDepth === 8) {
    const stride = width * 4;
    const out = new Uint8ClampedArray(stride * height);
    for (let y = 0; y < height; y++) {
      const f = raw[y * (stride + 1)];
      const src = y * (stride + 1) + 1;
      const row = y * stride;
      if (f === 0) { out.set(raw.subarray(src, src + stride), row); continue; }
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? out[row + x - 4] : 0;
        const b = y > 0 ? out[row - stride + x] : 0;
        const c = x >= 4 && y > 0 ? out[row - stride + x - 4] : 0;
        const v = raw[src + x];
        out[row + x] = (f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 0xff;
      }
    }
    return { width, height, data: out };
  }
  const channels = colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const bpp = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
  const unfilt = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const row = y * rowBytes;
    if (f === 0) { unfilt.set(raw.subarray(src, src + rowBytes), row); continue; }
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? unfilt[row + x - bpp] : 0;
      const b = y > 0 ? unfilt[row - rowBytes + x] : 0;
      const c = x >= bpp && y > 0 ? unfilt[row - rowBytes + x - bpp] : 0;
      const v = raw[src + x];
      unfilt[row + x] = (f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 0xff;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 2) {
        const s = row + x * 3, r = unfilt[s], g = unfilt[s + 1], b = unfilt[s + 2];
        const key = trns && trns.length >= 6 && r === trns[1] && g === trns[3] && b === trns[5];
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = key ? 0 : 255;
      } else if (colorType === 0) {
        const g = unfilt[row + x];
        const key = trns && trns.length >= 2 && g === trns[1];
        out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = key ? 0 : 255;
      } else if (colorType === 4) {
        const s = row + x * 2;
        out[o] = out[o + 1] = out[o + 2] = unfilt[s]; out[o + 3] = unfilt[s + 1];
      } else if (colorType === 3) {
        if (!plte) throw new Error('Indexed PNG missing PLTE chunk');
        const perByte = 8 / bitDepth;
        const byte = unfilt[row + Math.floor(x / perByte)];
        const shift = (perByte - 1 - (x % perByte)) * bitDepth;
        const idx = (byte >>> shift) & ((1 << bitDepth) - 1);
        out[o] = plte[idx * 3] ?? 0; out[o + 1] = plte[idx * 3 + 1] ?? 0; out[o + 2] = plte[idx * 3 + 2] ?? 0;
        out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }
  return { width, height, data: out };
}
