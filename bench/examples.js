#!/usr/bin/env node
// Turn a bench run into the committed example gallery: examples/NN-slug.png + examples/examples.json
// and the README "Examples" table between the <!-- examples:start/end --> markers.
//
//   node bench/examples.js bench/results/<run>            # writes examples/ and updates README.md
//   node bench/examples.js <run> --out examples --readme README.md
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const log = (m) => process.stderr.write(`[examples] ${m}\n`);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'query';
const START = '<!-- examples:start -->', END = '<!-- examples:end -->';

/** Copy each finished run's final.png into outDir and write examples.json. Returns the entries. */
export function buildExamples(runDir, outDir) {
  const summary = JSON.parse(readFileSync(join(runDir, 'results.json'), 'utf8'));
  const runs = summary.runs.filter((r) => r.ok && existsSync(join(runDir, r.dir, 'final.png')));
  mkdirSync(outDir, { recursive: true });
  for (const f of readdirSync(outDir)) if (f.endsWith('.png')) rmSync(join(outDir, f));
  const examples = runs.map((r, i) => {
    const image = `${String(i + 1).padStart(2, '0')}-${slug(r.query)}.png`;
    copyFileSync(join(runDir, r.dir, 'final.png'), join(outDir, image));
    return { query: r.query, image, agent: r.agent, ...(summary.model && { model: summary.model }),
      ...(typeof r.score === 'number' && { score: r.score, reason: r.reason }),
      seconds: r.seconds, toolCalls: r.toolCalls, steps: r.steps, colors: r.colors };
  });
  writeFileSync(join(outDir, 'examples.json'), JSON.stringify({ size: summary.size, startedAt: summary.startedAt, examples }, null, 2) + '\n');
  log(`${examples.length}/${summary.runs.length} runs -> ${outDir}`);
  return examples;
}

/** Markdown table: two examples per row, query under each picture. */
export function examplesMarkdown(examples, imgBase) {
  const cell = (e) => `<img src="${imgBase}/${e.image}" width="256" alt="${e.query.replace(/"/g, '&quot;')}"><br>*"${e.query}"*${e.score != null ? `<br>${e.score}/10` : ''}`;
  const rows = [];
  for (let i = 0; i < examples.length; i += 2) rows.push(`| ${examples.slice(i, i + 2).map(cell).join(' | ')}${i + 1 < examples.length ? '' : ' | '} |`);
  return ['| | |', '|:---:|:---:|', ...rows].join('\n');
}

/** Replace the block between the markers in the README. */
export function updateReadme(readmePath, examples, imgBase) {
  const text = readFileSync(readmePath, 'utf8');
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${readmePath} has no ${START} ... ${END} block`);
  writeFileSync(readmePath, `${text.slice(0, a + START.length)}\n${examplesMarkdown(examples, imgBase)}\n${text.slice(b)}`);
  log(`updated ${readmePath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const runDir = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
  if (!runDir) { console.error('Usage: node bench/examples.js <bench run dir> [--out examples] [--readme README.md]'); process.exit(2); }
  const outDir = resolve(opt('--out', join(ROOT, 'examples'))), readme = resolve(opt('--readme', join(ROOT, 'README.md')));
  const examples = buildExamples(resolve(runDir), outDir);
  updateReadme(readme, examples, relative(dirname(readme), outDir) || '.');
}
