// Read what an MP4 says about its video track (no dependencies), and decode frames through ffmpeg for pixel checks.
import { execFileSync } from 'node:child_process';

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function boxes(buf, start = 0, end = buf.length) {
  const out = [];
  for (let p = start; p + 8 <= end;) {
    let size = buf.readUInt32BE(p), head = 8;
    const type = buf.toString('ascii', p + 4, p + 8);
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; } else if (size === 0) size = end - p;
    if (size < head) throw new Error(`bad box ${type} at ${p}`);
    const box = { type, start: p, body: p + head, end: p + size };
    if (CONTAINERS.has(type)) box.children = boxes(buf, box.body, box.end);
    out.push(box);
    p += size;
  }
  return out;
}
const find = (list, type) => list?.find((b) => b.type === type);

/** { order, codec, width, height, timescale, samples, deltas, fps, seconds } of the first video track. */
export function readMP4(buf) {
  const top = boxes(buf), moov = find(top, 'moov');
  if (!moov) throw new Error('no moov box');
  const trak = moov.children.filter((b) => b.type === 'trak').find((t) => {
    const hdlr = find(find(t.children, 'mdia').children, 'hdlr');
    return buf.toString('ascii', hdlr.body + 8, hdlr.body + 12) === 'vide';
  });
  const mdia = find(trak.children, 'mdia'), mdhd = find(mdia.children, 'mdhd');
  const v1 = buf[mdhd.body] === 1;
  const timescale = buf.readUInt32BE(mdhd.body + (v1 ? 20 : 12));
  const stbl = find(find(mdia.children, 'minf').children, 'stbl');
  const stsd = find(stbl.children, 'stsd'), entry = stsd.body + 8;
  const codec = buf.toString('ascii', entry + 4, entry + 8);
  const width = buf.readUInt16BE(entry + 32), height = buf.readUInt16BE(entry + 34);
  const stts = find(stbl.children, 'stts'), deltas = [];
  for (let i = 0, n = buf.readUInt32BE(stts.body + 4); i < n; i++) {
    const count = buf.readUInt32BE(stts.body + 8 + i * 8), delta = buf.readUInt32BE(stts.body + 12 + i * 8);
    for (let k = 0; k < count; k++) deltas.push(delta);
  }
  const stsz = find(stbl.children, 'stsz'), samples = buf.readUInt32BE(stsz.body + 8);
  const ticks = deltas.reduce((a, b) => a + b, 0);
  return { order: top.map((b) => b.type), codec, width, height, timescale, samples, deltas, fps: timescale / deltas[0], seconds: ticks / timescale };
}

/** Decode every frame to RGB at w x h. */
export function decodeFrames(file, w, h) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1 << 30 });
  const size = w * h * 3, frames = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size));
  return frames;
}
