// H.264 MP4 export: frames are flattened onto a background color and piped as raw RGB into ffmpeg.
// ffmpeg is an external program the user installs; nothing of it ships with this package.
import { spawn } from 'node:child_process';
import { existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, basename, join, resolve } from 'node:path';

/** Flatten RGBA onto an opaque background into packed RGB. */
export function toRGB(rgba, background = [255, 255, 255]) {
  const n = rgba.length / 4, out = Buffer.allocUnsafe(n * 3);
  const [br, bg, bb] = background;
  for (let p = 0, i = 0, o = 0; p < n; p++, i += 4, o += 3) {
    const a = rgba[i + 3];
    if (a === 255) { out[o] = rgba[i]; out[o + 1] = rgba[i + 1]; out[o + 2] = rgba[i + 2]; continue; }
    const k = a / 255, ik = 1 - k;
    out[o] = rgba[i] * k + br * ik + 0.5; out[o + 1] = rgba[i + 1] * k + bg * ik + 0.5; out[o + 2] = rgba[i + 2] * k + bb * ik + 0.5;
  }
  return out;
}

const hex = (c) => '0x' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');

/**
 * Write frames as a phone-ready MP4 (H.264 High, yuv420p, BT.709, moov first for instant playback).
 * @param {string} out output path; written to a temp file next to it, then renamed
 * @param {{ width: number, height: number, fps: number, frames: Array<() => ArrayLike<number>>, loops?: number, scale?: number,
 *   background?: number[], log?: (m: string) => void, ffmpeg?: string, codec?: string }} o
 *   scale: whole-number upscale of every frame; odd sides are padded by one pixel of background (H.264 needs even sides)
 * @returns {Promise<{ width: number, height: number, frames: number, seconds: number, bytes: number }>}
 */
export async function writeMP4(out, { width, height, fps, frames, loops = 1, scale = 1, background = [255, 255, 255, 255],
  audio, audioVolume = 1, trimAudio = true, log = () => {},
  ffmpeg = process.env.DRAWING_MCP_FFMPEG || 'ffmpeg', codec = process.env.DRAWING_MCP_VIDEO_CODEC || 'libx264' }) {
  if (!frames.length) throw new Error('No frames to write');
  const audioPath = audio ? resolve(String(audio)) : null;
  if (audioPath && !existsSync(audioPath)) throw new Error(`Audio file not found: ${audioPath}`);
  const sw = width * scale, sh = height * scale, W = sw + (sw % 2), H = sh + (sh % 2);
  const vf = [`scale=${sw}:${sh}:flags=${scale > 1 ? 'lanczos' : 'bicubic'}:out_color_matrix=bt709:out_range=tv`];
  if (W !== sw || H !== sh) vf.push(`pad=${W}:${H}:0:0:${hex(background)}`);
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp.mp4`);
  const quality = codec === 'libx264' ? ['-preset', 'slow', '-crf', '18', '-profile:v', 'high', '-tune', 'animation'] : ['-b:v', '24M'];
  const vol = Number.isFinite(+audioVolume) ? Math.max(0, Math.min(4, +audioVolume)) : 1;
  const audioArgs = audioPath
    ? ['-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', ...(vol !== 1 ? ['-af', `volume=${vol}`] : []), ...(trimAudio !== false ? ['-shortest'] : [])]
    : ['-an'];
  const args = ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-framerate', String(fps), '-i', 'pipe:0',
    ...(audioPath ? ['-i', audioPath] : []),
    '-vf', vf.join(','), '-c:v', codec, ...quality, '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-r', String(fps), '-movflags', '+faststart', ...audioArgs, '-f', 'mp4', tmp];
  const started = Date.now(), total = frames.length * loops;
  log(`video: encoding ${total} frames ${width}x${height} -> ${W}x${H} at ${fps} fps with ${codec}${audioPath ? ` + audio` : ''}`);
  const proc = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.setEncoding('utf8').on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  const done = new Promise((resolve, reject) => {
    proc.on('error', (err) => reject(err.code === 'ENOENT'
      ? new Error(`save_video needs ffmpeg, which was not found ("${ffmpeg}"). Install it (macOS: brew install ffmpeg, Linux: apt install ffmpeg, Windows: winget install ffmpeg) or set DRAWING_MCP_FFMPEG to its path.`)
      : err));
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().split('\n').slice(-3).join(' ')}`))));
  });
  let settled = false;
  done.then(() => { settled = true; }, () => { settled = true; });
  proc.stdin.on('error', () => {}); // EPIPE when ffmpeg dies early; the close handler reports why
  try {
    for (let l = 0; l < loops; l++) {
      if (settled) break;
      for (const get of frames) {
        if (settled) break;
        if (!proc.stdin.write(toRGB(get(), background))) await new Promise((r) => { proc.stdin.once('drain', r); done.then(r, r); });
      }
    }
    proc.stdin.end();
    await done;
    renameSync(tmp, out);
  } catch (err) {
    proc.kill();
    rmSync(tmp, { force: true });
    log(`video: failed after ${Date.now() - started}ms: ${err.message}`);
    throw err;
  }
  const bytes = statSync(out).size;
  log(`video: wrote ${out} (${Math.round(bytes / 1024)} KB) in ${Date.now() - started}ms`);
  return { width: W, height: H, frames: total, seconds: total / fps, bytes };
}
