// Animated RGBA WebP export: frames are written as temporary PNGs and assembled with libwebp's img2webp.
// img2webp is an external program the user installs; nothing of it ships with this package.
import { spawn } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { encodePNG } from './png.js';

/** Per-frame durations in ms whose sum equals round(count * 1000 / fps), avoiding rounding drift. */
export function frameDurationsMs(count, fps) {
  return Array.from({ length: count }, (_, i) =>
    Math.max(10, Math.round(((i + 1) * 1000) / fps) - Math.round((i * 1000) / fps)));
}

/**
 * Write RGBA frames as an animated WebP preserving alpha transparency (animated stickers, emoticons, web).
 * @param {string} out output path; written to a temp file next to it, then renamed
 * @param {{ width: number, height: number, fps: number, frames: Array<() => ArrayLike<number>>,
 *   loops?: number, quality?: number, log?: (m: string) => void, img2webp?: string }} o
 *   loops: 0 = loop forever, 1..20 = repeat count; quality: 1..100 (100 = lossless, <100 = mixed lossy/lossless)
 * @returns {Promise<{ width: number, height: number, frames: number, seconds: number, loops: number, bytes: number }>}
 */
export async function writeWebP(out, { width, height, fps, frames, durationsMs = null, loops = 0, quality = 85, log = () => {},
  img2webp = process.env.DRAWING_MCP_IMG2WEBP || 'img2webp' }) {
  if (!frames.length) throw new Error('No frames to write');
  const work = mkdtempSync(join(tmpdir(), 'drawing-mcp-webp-'));
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp.webp`);
  const baseDurations = frameDurationsMs(frames.length, fps);
  const durations = durationsMs
    ? baseDurations.map((d, i) => (durationsMs[i] != null && Number.isFinite(+durationsMs[i]) && +durationsMs[i] > 0 ? Math.max(10, Math.round(+durationsMs[i])) : d))
    : baseDurations;
  const started = Date.now();
  try {
    const mode = quality >= 100 ? ['-lossless', '-m', '2'] : ['-lossy', '-q', String(quality), '-m', '2'];
    const args = ['-loop', String(loops)];
    frames.forEach((get, i) => {
      const file = join(work, `f-${String(i).padStart(4, '0')}.png`);
      writeFileSync(file, encodePNG(width, height, get(), 3));
      args.push('-d', String(durations[i]), ...mode, file);
    });
    args.push('-o', tmp);
    log(`webp: encoding ${frames.length} frames ${width}x${height} at ${fps} fps (loops=${loops}, q=${quality})`);
    await new Promise((resolve, reject) => {
      const proc = spawn(img2webp, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      proc.stderr.setEncoding('utf8').on('data', (d) => { stderr = (stderr + d).slice(-4000); });
      proc.on('error', (err) => reject(err.code === 'ENOENT'
        ? new Error(`save_animation (.webp) needs img2webp, which was not found ("${img2webp}"). Install it (macOS: brew install webp, Linux: apt install webp, Windows: winget install Google.Libwebp) or set DRAWING_MCP_IMG2WEBP to its path.`)
        : err));
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`img2webp exited with ${code}: ${stderr.trim().split('\n').slice(-3).join(' ')}`))));
    });
    renameSync(tmp, out);
  } catch (err) {
    rmSync(tmp, { force: true });
    log(`webp: failed after ${Date.now() - started}ms: ${err.message}`);
    throw err;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const bytes = statSync(out).size;
  const totalMs = durations.reduce((a, b) => a + b, 0);
  log(`webp: wrote ${out} (${Math.round(bytes / 1024)} KB) in ${Date.now() - started}ms`);
  return { width, height, frames: frames.length, seconds: totalMs / 1000, loops, bytes };
}
