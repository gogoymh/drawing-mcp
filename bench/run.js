#!/usr/bin/env node
// Drawing benchmark: give an agent a picture query, let it paint through drawing-mcp,
// and turn every recorded step into a timelapse GIF plus stats and an HTML gallery.
//
//   node bench/run.js --agent claude --query "a red apple on a wooden table"
//   node bench/run.js --agent codex --queries bench/queries.json --size 384
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';
import { timelapseGIF } from '../src/recorder.js';
import { agentCommand, drawPrompt, mcpConfig } from './agents.js';

const log = (m) => process.stderr.write(`[bench] ${m}\n`);
const HERE = dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const o = { agent: 'claude', queries: [], size: 256, timeout: 900, parallel: 1, model: undefined, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i];
    if (k === '--query' || k === '-q') o.queries.push(v());
    else if (k === '--queries') o.queries.push(...loadQueries(v()));
    else if (k === '--agent' || k === '-a') o.agent = v();
    else if (k === '--model' || k === '-m') o.model = v();
    else if (k === '--size') o.size = Number(v());
    else if (k === '--timeout') o.timeout = Number(v());
    else if (k === '--parallel' || k === '-p') o.parallel = Math.max(1, Number(v()));
    else if (k === '--out' || k === '-o') o.out = v();
    else if (k === '--help' || k === '-h') o.help = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if (!o.queries.length && !o.help) o.queries = loadQueries(join(HERE, 'queries.json'));
  return o;
}

function loadQueries(file) {
  const text = readFileSync(file, 'utf8');
  return file.endsWith('.json') ? JSON.parse(text) : text.split('\n').map((l) => l.trim()).filter(Boolean);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'query';

/** Run the agent process, kill it on timeout, keep its output. */
function runAgent({ cmd, args }, { cwd, timeoutSec }) {
  return new Promise((done) => {
    const started = Date.now();
    let out = '', timedOut = false;
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutSec * 1000);
    child.on('error', (err) => { clearTimeout(timer); done({ code: -1, out: `${out}\n${err.message}`, ms: Date.now() - started, timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, out, ms: Date.now() - started, timedOut }); });
  });
}

/** Read what the server recorded and build timelapse.gif, final.png and stats. */
export function buildResult(dir) {
  const framesDir = join(dir, 'frames');
  const files = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort() : [];
  const calls = existsSync(join(dir, 'calls.jsonl'))
    ? readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const byTool = {};
  for (const c of calls) byTool[c.tool] = (byTool[c.tool] || 0) + 1;
  const stats = { toolCalls: calls.length, byTool, errors: calls.filter((c) => !c.ok).length, frames: files.length, gif: null };
  if (!files.length) return stats;

  const read = (f) => decodePNG(readFileSync(join(framesDir, f)));
  const last = read(files[files.length - 1]);
  // Only the frames of the final canvas (a second new_canvas starts a new picture).
  let first = files.length - 1;
  while (first > 0) { const p = read(files[first - 1]); if (p.width !== last.width || p.height !== last.height) break; first--; }
  const used = files.slice(first);
  const gif = timelapseGIF(last.width, last.height, used.map((f) => () => read(f).data));
  writeFileSync(join(dir, 'timelapse.gif'), gif);
  writeFileSync(join(dir, 'final.png'), readFileSync(join(framesDir, files[files.length - 1])));

  const blank = read(used[0]).data, d = last.data, colors = new Set();
  let painted = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] !== blank[i] || d[i + 1] !== blank[i + 1] || d[i + 2] !== blank[i + 2] || d[i + 3] !== blank[i + 3]) painted++;
    colors.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
  }
  return { ...stats, gif: 'timelapse.gif', gifKB: Math.round(gif.length / 1024), canvas: `${last.width}x${last.height}`,
    steps: used.length, coverage: Math.round((painted / (d.length / 4)) * 1000) / 10, colors: colors.size };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function reportHTML({ agent, model, startedAt, runs }) {
  const card = (r) => `
  <article>
    ${r.gif ? `<a href="${esc(r.dir)}/timelapse.gif"><img src="${esc(r.dir)}/timelapse.gif" alt="${esc(r.query)}" loading="lazy"></a>` : '<div class="empty">No drawing recorded</div>'}
    <h2>${esc(r.query)}</h2>
    <p class="meta"><span class="${r.ok ? 'ok' : 'bad'}">${r.ok ? 'done' : r.timedOut ? 'timed out' : `exit ${r.exitCode}`}</span>
      · ${(r.seconds).toFixed(0)}s · ${r.toolCalls} calls · ${r.steps ?? 0} steps${r.errors ? ` · ${r.errors} errors` : ''}</p>
    <p class="meta">${r.coverage ?? 0}% painted · ${r.colors ?? 0} colors · ${r.byTool?.view_canvas ?? 0} looks${r.costUsd != null ? ` · $${r.costUsd.toFixed(3)}` : ''}</p>
    <p class="links">${r.gif ? `<a href="${esc(r.dir)}/final.png">final.png</a>` : ''}<a href="${esc(r.dir)}/agent.log">agent.log</a><a href="${esc(r.dir)}/calls.jsonl">calls.jsonl</a></p>
  </article>`;
  const done = runs.filter((r) => r.ok).length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Drawing Bench</title>
<style>
:root { --bg: #fafafa; --card: #fff; --fg: #111; --dim: #6b6b6b; --line: #e6e6e6; --ok: #0a7d3c; --bad: #c62828; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b0b0c; --card: #161618; --fg: #f2f2f2; --dim: #9a9a9a; --line: #2a2a2d; --ok: #4ade80; --bad: #f87171; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
header { padding: 40px 16px 8px; max-width: 1200px; margin: 0 auto; }
h1 { font-size: 28px; margin: 0 0 4px; letter-spacing: -0.02em; }
header p { margin: 0; color: var(--dim); }
main { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; padding: 24px 16px 48px; max-width: 1200px; margin: 0 auto; }
article { background: var(--card); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; }
img, .empty { display: block; width: 100%; aspect-ratio: 1; object-fit: contain; background: #fff; image-rendering: pixelated; border-bottom: 1px solid var(--line); }
.empty { display: grid; place-items: center; color: var(--dim); background: var(--bg); }
h2 { font-size: 16px; margin: 12px 14px 4px; }
.meta { margin: 0 14px; color: var(--dim); font-size: 13px; }
.ok { color: var(--ok); font-weight: 600; } .bad { color: var(--bad); font-weight: 600; }
.links { margin: 8px 14px 14px; display: flex; gap: 12px; font-size: 13px; }
a { color: inherit; }
</style></head><body>
<header><h1>Drawing Bench</h1><p>${esc(agent)}${model ? ` (${esc(model)})` : ''} · ${done}/${runs.length} finished · ${esc(startedAt)}</p></header>
<main>${runs.map(card).join('')}
</main></body></html>
`;
}

/** Run every query and write the gallery. Returns the summary. */
export async function runBench(o) {
  const startedAt = new Date().toISOString();
  const out = resolve(o.out || join(HERE, 'results', startedAt.replace(/[:.]/g, '-').slice(0, 19)));
  mkdirSync(out, { recursive: true });
  log(`agent ${o.agent}, ${o.queries.length} queries, ${o.size}px canvas -> ${out}`);
  const runs = new Array(o.queries.length);
  let next = 0;
  const worker = async () => {
    while (next < o.queries.length) {
      const i = next++, query = o.queries[i];
      const name = `${String(i + 1).padStart(2, '0')}-${slug(query)}`, dir = join(out, name);
      mkdirSync(dir, { recursive: true });
      const mcpConfigPath = join(dir, 'mcp.json');
      writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig(dir), null, 2));
      const prompt = drawPrompt(query, { width: o.size, height: o.size, outPng: join(dir, 'agent.png') });
      const command = agentCommand(o.agent, { prompt, mcpConfigPath, recordDir: dir, model: o.model });
      log(`[${name}] start: ${command.cmd}`);
      const res = await runAgent(command, { cwd: dir, timeoutSec: o.timeout });
      writeFileSync(join(dir, 'agent.log'), res.out);
      let stats;
      try { stats = buildResult(dir); } catch (err) { log(`[${name}] build failed: ${err.message}`); stats = { toolCalls: 0, errors: 0, frames: 0, gif: null }; }
      let costUsd;
      try { costUsd = JSON.parse(res.out.trim().split('\n').pop()).total_cost_usd; } catch { /* not a claude JSON result */ }
      const run = { query, dir: name, ok: res.code === 0 && !!stats.gif, exitCode: res.code, timedOut: res.timedOut,
        seconds: Math.round(res.ms / 100) / 10, ...(costUsd != null && { costUsd }), ...stats };
      writeFileSync(join(dir, 'stats.json'), JSON.stringify(run, null, 2));
      log(`[${name}] ${run.ok ? 'done' : 'failed'} in ${run.seconds}s: ${run.toolCalls} calls, ${run.steps ?? 0} steps, ${run.coverage ?? 0}% painted`);
      runs[i] = run;
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.parallel, o.queries.length) }, worker));
  const summary = { agent: o.agent, model: o.model, size: o.size, startedAt, runs };
  writeFileSync(join(out, 'results.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(out, 'index.html'), reportHTML(summary));
  log(`report: ${join(out, 'index.html')}`);
  return { out, ...summary };
}

const USAGE = `Usage: node bench/run.js [--agent claude|codex|scripted|"cmd {prompt} {mcp_config}"] [--model M]
       [--query "..."]... [--queries file.json|file.txt] [--size 256] [--parallel 1] [--timeout 900] [--out dir]
Without --query it runs bench/queries.json.`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parseArgs(process.argv.slice(2));
    if (o.help) { console.log(USAGE); process.exit(0); }
    const { out, runs } = await runBench(o);
    console.log(join(out, 'index.html'));
    process.exit(runs.some((r) => r.ok) ? 0 : 1);
  } catch (err) {
    log(err.message);
    console.error(USAGE);
    process.exit(2);
  }
}
