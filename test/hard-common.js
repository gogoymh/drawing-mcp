// Shared readers for the hard 1024px example set in examples/hard (DM-15 checks).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';
import { resize } from '../src/recorder.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const HARD = join(ROOT, 'examples/hard');
export const meta = () => JSON.parse(readFileSync(join(HARD, 'examples.json'), 'utf8'));
export const png = (name, dir = HARD) => decodePNG(readFileSync(join(dir, name)));

/** The picture shrunk to side px the way the timelapse GIFs shrink it. */
export function shrunk(img, side) {
  return { width: side, height: side, data: resize(img.data, img.width, img.height, side, side) };
}

/** Mean absolute RGB difference between a cell of a decoded GIF frame and an RGBA image of the cell's size. */
export function cellDiff(gif, rgb, ox, oy, img) {
  let sum = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const g = ((oy + y) * gif.width + ox + x) * 3, p = (y * img.width + x) * 4, a = img.data[p + 3] / 255;
    for (let c = 0; c < 3; c++) sum += Math.abs(rgb[g + c] - (img.data[p + c] * a + 255 * (1 - a)));
  }
  return sum / (img.width * img.height * 3);
}
