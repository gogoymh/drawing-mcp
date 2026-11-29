#!/usr/bin/env node
// Turn a bench run into the committed example gallery: examples/NN-slug.png, examples/examples.json,
// examples/timelapse.gif (the best 9 timelapses tiled 3x3, playing in sync) and the README "Examples"
// block between the <!-- examples:start/end --> markers.
//
//   node bench/examples.js bench/results/<run>            # writes examples/ and updates README.md
//   node bench/examples.js <run> --out examples --readme README.md
//   node bench/examples.js <run> --out examples/hard --block hard --cell 384 --cols 3 --width 240 --clips
//     --block NAME   README block between <!-- NAME:start/end --> (default examples)
//     --cell PX      side of one tile in the 3x3 GIF (default 256)
//     --cols N       pictures per README table row (default 2); --width PX picture width in the table (default 256)
//     --clips        also copy each picture's own timelapse GIF next to it and link it under the picture
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';
import { tiledTimelapseGIF } from '../src/recorder.js';
import { finalCanvasFrames } from './run.js';

const log = (m) => process.stderr.write(`[examples] ${m}\n`);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '') || 'query';
const markers = (block = 'examples') => [`<!-- ${block}:start -->`, `<!-- ${block}:end -->`];
export const TIMELAPSE = 'timelapse.gif';

/** Copy each finished run's final.png into outDir and write examples.json. Returns the entries. */
export function buildExamples(runDir, outDir, { cell = 256, clips = false } = {}) {
  const summary = JSON.parse(readFileSync(join(runDir, 'results.json'), 'utf8'));
  const runs = summary.runs.filter((r) => r.ok && existsSync(join(runDir, r.dir, 'final.png')));
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir)) if (f.endsWith('.png') || f.endsWith('.gif')) rmSync(join(outDir, f));
  const examples = runs.map((r, i) => {
    const image = `${String(i + 1).padStart(2, '0')}-${slug(r.query)}.png`;
    copyFileSync(join(runDir, r.dir, 'final.png'), join(outDir, image));
    const clip = clips && existsSync(join(runDir, r.dir, 'timelapse.gif')) ? image.replace(/\.png$/, '.gif') : null;
    if (clip) copyFileSync(join(runDir, r.dir, 'timelapse.gif'), join(outDir, clip));
    return { query: r.query, image, ...(clip && { timelapse: clip }), agent: r.agent, ...(summary.model && { model: summary.model }),
      ...(typeof r.score === 'number' && { score: r.score, reason: r.reason }),
      seconds: r.seconds, toolCalls: r.toolCalls, steps: r.steps, colors: r.colors };
  });
  const tiled = buildTimelapse(runDir, runs, examples, join(outDir, TIMELAPSE), { cell });
  writeFileSync(join(outDir, 'examples.json'), JSON.stringify({ size: summary.size, startedAt: summary.startedAt, ...(tiled && { timelapse: tiled }), examples }, null, 2) + '\n');
  log(`${examples.length}/${summary.runs.length} runs -> ${outDir}`);
  return examples;
}

/**
 * Tile the timelapses of up to 9 runs (highest score first, ties in query order; shown in query order) into one 3x3 GIF.
 * Returns { image, images } (which example sits in each tile, row by row) or null when no run kept its frames.
 */
export function buildTimelapse(runDir, runs, examples, outPath, { max = 9, ...opts } = {}) {
  const withFrames = runs.map((r, i) => ({ i, files: finalCanvasFrames(join(runDir, r.dir, 'frames')) })).filter((c) => c.files.length);
  if (!withFrames.length) { log('no recorded frames: skipping the tiled timelapse'); return null; }
  const score = (c) => examples[c.i].score ?? -1;
  const picked = [...withFrames].sort((a, b) => score(b) - score(a) || a.i - b.i).slice(0, max).sort((a, b) => a.i - b.i);
  const clips = picked.map(({ i, files }) => {
    const dir = join(runDir, runs[i].dir, 'frames'), last = decodePNG(readFileSync(join(dir, files[files.length - 1])));
    return {
      width: last.width, height: last.height, query: examples[i].query, score: examples[i].score,
      frames: files.map((f) => () => decodePNG(readFileSync(join(dir, f))).data),
    };
  });
  const gif = tiledTimelapseGIF(clips, opts);
  writeFileSync(outPath, gif);
  log(`tiled ${clips.length} timelapses -> ${outPath} (${Math.round(gif.length / 1024)} KB)`);
  return { image: basename(outPath), cell: opts.cell ?? 256, images: picked.map(({ i }) => examples[i].image) };
}

/** Markdown table: `cols` examples per row, query (and score, and a timelapse link) under each picture. */
export function examplesMarkdown(examples, imgBase, timelapse, { cols = 2, width = 256 } = {}) {
  const cell = (e) => `<img src="${imgBase}/${e.image}" width="${width}" alt="${e.query.replace(/"/g, '&quot;')}"><br>*"${e.query}"*`
    + `${e.score != null || e.timelapse ? '<br>' : ''}${e.score != null ? `${e.score}/10` : ''}${e.score != null && e.timelapse ? ' · ' : ''}${e.timelapse ? `<a href="${imgBase}/${e.timelapse}">timelapse</a>` : ''}`;
  const rows = [];
  for (let i = 0; i < examples.length; i += cols) {
    const row = examples.slice(i, i + cols).map(cell);
    while (row.length < cols) row.push(' ');
    rows.push(`| ${row.join(' | ')} |`);
  }
  const head = timelapse ? [`<p align="center"><img src="${imgBase}/${timelapse}" alt="Timelapse of ${Math.min(9, examples.length)} drawings, each painted stroke by stroke by an agent"></p>`, ''] : [];
  return [...head, `|${' |'.repeat(cols)}`, `|${':---:|'.repeat(cols)}`, ...rows].join('\n');
}

/** Replace the block between the markers in the README. */
export function updateReadme(readmePath, examples, imgBase, timelapse, { block, ...table } = {}) {
  const text = readFileSync(readmePath, 'utf8'), [START, END] = markers(block);
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${readmePath} has no ${START} ... ${END} block`);
  writeFileSync(readmePath, `${text.slice(0, a + START.length)}\n${examplesMarkdown(examples, imgBase, timelapse, table)}\n${text.slice(b)}`);
  log(`updated ${readmePath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), flags = new Set(['--clips']);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const runDir = argv.find((a, i) => !a.startsWith('--') && !(argv[i - 1]?.startsWith('--') && !flags.has(argv[i - 1])));
  if (!runDir) { console.error('Usage: node bench/examples.js <bench run dir> [--out examples] [--readme README.md] [--block examples] [--cell 256] [--cols 2] [--width 256] [--clips]'); process.exit(2); }
  const outDir = resolve(opt('--out', join(ROOT, 'examples'))), readme = resolve(opt('--readme', join(ROOT, 'README.md')));
  const examples = buildExamples(resolve(runDir), outDir, { cell: Number(opt('--cell', 256)), clips: argv.includes('--clips') });
  updateReadme(readme, examples, relative(dirname(readme), outDir) || '.', existsSync(join(outDir, TIMELAPSE)) ? TIMELAPSE : null,
    { block: opt('--block', 'examples'), cols: Number(opt('--cols', 2)), width: Number(opt('--width', 256)) });
}
