// Helpers for inspecting animated WebP (RIFF/WEBP chunks + full-canvas RGBA frame decode) and APNG files in tests.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { decodePNG } from '../src/png.js';

const u24 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);

/** Parse RIFF/WEBP container headers: VP8X flags and canvas size, ANIM loop count, and ANMF frame list. */
export function readWebP(buf) {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('Not a RIFF WEBP file');
  }
  const out = { width: 0, height: 0, alpha: false, animated: false, loops: 0, bg: [0, 0, 0, 0], frames: [], totalMs: 0, chunks: [] };
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const type = buf.toString('ascii', pos, pos + 4);
    const len = buf.readUInt32LE(pos + 4);
    const d = buf.subarray(pos + 8, pos + 8 + len);
    out.chunks.push(type);
    if (type === 'VP8X' && d.length >= 10) {
      out.animated = !!(d[0] & 0x02);
      out.alpha = !!(d[0] & 0x10);
      out.width = u24(d, 4) + 1;
      out.height = u24(d, 7) + 1;
    } else if (type === 'ANIM' && d.length >= 6) {
      // ANIM stores background in BGRA order.
      out.bg = [d[2], d[1], d[0], d[3]];
      out.loops = d.readUInt16LE(4);
    } else if (type === 'ANMF' && d.length >= 16) {
      const duration = u24(d, 12);
      out.frames.push({
        x: u24(d, 0) * 2,
        y: u24(d, 3) * 2,
        width: u24(d, 6) + 1,
        height: u24(d, 9) + 1,
        duration,
        dispose: d[15] & 1,
        noBlend: !!(d[15] & 2),
      });
      out.totalMs += duration;
    }
    pos += 8 + len + (len & 1);
  }
  return out;
}

/** Reconstruct full-canvas RGBA buffers for frames 1..upTo of an animated WebP using webpmux + dwebp. */
export function decodeWebPFrames(webpPath, upTo = Infinity) {
  const meta = readWebP(readFileSync(webpPath));
  const count = Math.min(meta.frames.length, upTo);
  const W = meta.width, H = meta.height;
  const canvas = new Uint8ClampedArray(W * H * 4);
  const out = [];
  const dir = mkdtempSync(join(tmpdir(), 'dm-webp-dec-'));
  try {
    for (let i = 0; i < count; i++) {
      const f = meta.frames[i];
      const single = join(dir, `f${i}.webp`);
      const png = join(dir, `f${i}.png`);
      execFileSync('webpmux', ['-get', 'frame', String(i + 1), webpPath, '-o', single], { stdio: 'pipe' });
      execFileSync('dwebp', [single, '-o', png], { stdio: 'pipe' });
      const sub = decodePNG(readFileSync(png));
      for (let sy = 0; sy < sub.height; sy++) {
        const dy = f.y + sy;
        if (dy >= H) break;
        for (let sx = 0; sx < sub.width; sx++) {
          const dx = f.x + sx;
          if (dx >= W) break;
          const si = (sy * sub.width + sx) * 4, di = (dy * W + dx) * 4;
          if (f.noBlend || canvas[di + 3] === 0 || sub.data[si + 3] === 255) {
            canvas[di] = sub.data[si]; canvas[di + 1] = sub.data[si + 1];
            canvas[di + 2] = sub.data[si + 2]; canvas[di + 3] = sub.data[si + 3];
          } else if (sub.data[si + 3] > 0) {
            const sa = sub.data[si + 3] / 255, da = canvas[di + 3] / 255, oa = sa + da * (1 - sa);
            for (let k = 0; k < 3; k++) canvas[di + k] = Math.round((sub.data[si + k] * sa + canvas[di + k] * da * (1 - sa)) / oa);
            canvas[di + 3] = Math.round(oa * 255);
          }
        }
      }
      out.push({ width: W, height: H, data: canvas.slice() });
      if (f.dispose === 1) {
        for (let sy = 0; sy < f.height && f.y + sy < H; sy++) {
          for (let sx = 0; sx < f.width && f.x + sx < W; sx++) {
            const di = ((f.y + sy) * W + (f.x + sx)) * 4;
            canvas[di] = canvas[di + 1] = canvas[di + 2] = canvas[di + 3] = 0;
          }
        }
      }
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function decodeWebPFrame(webpPath, index = 1) {
  return decodeWebPFrames(webpPath, index)[index - 1];
}

/** Decode an APNG written by encodeAPNG (full RGBA frames, filter none) into header info and per-frame RGBA buffers. */
export function readAPNG(buf) {
  if (buf.length < 8 || buf[0] !== 137 || buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('Not a PNG/APNG file');
  let off = 8, width = 0, height = 0, actl = null, cur = null;
  const frames = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const d = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); }
    else if (type === 'acTL') actl = { frames: d.readUInt32BE(0), plays: d.readUInt32BE(4) };
    else if (type === 'fcTL') {
      const num = d.readUInt16BE(20), den = d.readUInt16BE(22) || 100;
      cur = { width: d.readUInt32BE(4), height: d.readUInt32BE(8), delay: num / den, fps: den / num, parts: [] };
      frames.push(cur);
    } else if (type === 'IDAT' && cur) cur.parts.push(d);
    else if (type === 'fdAT' && cur) cur.parts.push(d.subarray(4));
    else if (type === 'IEND') break;
  }
  for (const f of frames) {
    const raw = inflateSync(Buffer.concat(f.parts)), stride = f.width * 4;
    f.data = new Uint8Array(f.width * f.height * 4);
    for (let y = 0; y < f.height; y++) {
      f.data.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
    }
    delete f.parts;
  }
  return { width, height, actl, frames };
}
