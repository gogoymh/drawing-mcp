#!/usr/bin/env node
// Paints one sample stroke per brush into assets/brush-<name>.png and rewrites the brush table in README.md.
//   node scripts/brush-samples.js
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Canvas, BRUSHES, BRUSH_GROUPS, parseColor } from '../src/canvas.js';
import { encodePNG } from '../src/png.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const SAMPLE_W = 200, SAMPLE_H = 56;
const STRIPES = ['#ff3b30', '#ff9500', '#34c759', '#0a84ff', '#af52de'];

/** An S-curve across the sample, left to right. */
function wave() {
  return Array.from({ length: 33 }, (_, i) => { const t = i / 32; return [16 + t * (SAMPLE_W - 32), SAMPLE_H / 2 - Math.sin(t * 2 * Math.PI) * 13]; });
}

/** Vertical color stripes over the whole active layer: something for erasers and blend brushes to work on. */
function stripes(c) {
  const bw = 16; // narrow, slanted bands so blend brushes cross many edges
  for (let i = 0, x = -SAMPLE_H; x < SAMPLE_W; i++, x += bw) {
    c.fillPolygon([[x, SAMPLE_H], [x + bw, SAMPLE_H], [x + bw + SAMPLE_H, 0], [x + SAMPLE_H, 0]], parseColor(STRIPES[i % STRIPES.length]));
  }
}

/** RGBA pixels of one brush's sample, as the README shows it. */
export function renderSample(name) {
  const brush = BRUSHES[name];
  if (!brush) throw new Error(`Unknown brush ${name}`);
  const dark = name === 'neon';
  const c = new Canvas(SAMPLE_W, SAMPLE_H, dark ? '#1c1c1e' : 'white');
  if (brush.erase) { c.addLayer('paint'); stripes(c); }
  else if (brush.mode) stripes(c);
  c.stroke(wave(), brush, parseColor(dark ? '#30d5ff' : '#1d1d1f'));
  return { width: SAMPLE_W, height: SAMPLE_H, data: c.composite() };
}

export const samplePath = (name) => `assets/brush-${name}.png`;

/** Markdown for the README: one table per brush group with the sample next to each brush. */
export function brushTable() {
  return Object.entries(BRUSH_GROUPS).map(([g, title]) => {
    const rows = Object.entries(BRUSHES).filter(([, b]) => b.group === g)
      .map(([k, b]) => `| <img src="${samplePath(k)}" width="${SAMPLE_W}" alt="${k} brush sample"> | \`${k}\` | ${b.description} |`);
    return `**${title}**\n\n| Sample | Brush | Feel |\n|---|---|---|\n${rows.join('\n')}`;
  }).join('\n\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(join(ROOT, 'assets'), { recursive: true });
  for (const name of Object.keys(BRUSHES)) {
    const { width, height, data } = renderSample(name);
    writeFileSync(join(ROOT, samplePath(name)), encodePNG(width, height, data));
  }
  const file = join(ROOT, 'README.md'), md = readFileSync(file, 'utf8');
  const a = md.indexOf('<!-- brushes:start -->'), b = md.indexOf('<!-- brushes:end -->');
  if (a < 0 || b < a) throw new Error('README.md needs <!-- brushes:start --> and <!-- brushes:end --> markers');
  writeFileSync(file, `${md.slice(0, a)}<!-- brushes:start -->\n${brushTable()}\n${md.slice(b)}`);
  process.stderr.write(`[brush-samples] wrote ${Object.keys(BRUSHES).length} samples and the README brush table\n`);
}
