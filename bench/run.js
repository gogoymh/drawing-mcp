#!/usr/bin/env node
// Drawing benchmark: give an agent a picture query, let it paint through drawing-mcp,
// and turn every recorded step into a timelapse GIF plus stats and an HTML gallery.
//
//   node bench/run.js --agent claude --query "a red apple on a wooden table"
//   node bench/run.js --agent codex --queries bench/queries.json --size 384
//   node bench/run.js --agent claude --agent codex --judge claude   # score final.png 1-10, average per agent
//   node bench/run.js --rejudge bench/results/<run> --judge codex   # score the same pictures again, no redraw
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';
import { timelapseGIF } from '../src/recorder.js';
import { agentCommand, drawPrompt, mcpConfig } from './agents.js';
import { judgeImage, averages, agreement } from './judge.js';
import { killAfter } from './child.js';

const log = (m) => process.stderr.write(`[bench] ${m}\n`);
const HERE = dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const o = { agents: [], queries: [], size: 256, timeout: 900, parallel: 1, model: undefined, out: undefined,
    judge: undefined, judgeModel: undefined, judgeTimeout: 180 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i];
    if (k === '--query' || k === '-q') o.queries.push(v());
    else if (k === '--queries') o.queries.push(...loadQueries(v()));
    else if (k === '--agent' || k === '-a') { const a = v(); o.agents.push(...(a.includes(' ') ? [a] : a.split(',').filter(Boolean))); }
    else if (k === '--judge' || k === '-j') o.judge = v();
    else if (k === '--rejudge') o.rejudge = v();
    else if (k === '--judge-model') o.judgeModel = v();
    else if (k === '--judge-timeout') o.judgeTimeout = Number(v());
    else if (k === '--model' || k === '-m') o.model = v();
    else if (k === '--size') o.size = Number(v());
    else if (k === '--timeout') o.timeout = Number(v());
    else if (k === '--parallel' || k === '-p') o.parallel = Math.max(1, Number(v()));
    else if (k === '--out' || k === '-o') o.out = v();
    else if (k === '--help' || k === '-h') o.help = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if (!o.queries.length && !o.help) o.queries = loadQueries(join(HERE, 'queries.json'));
  if (!o.agents.length) o.agents = ['claude'];
  o.agent = agentNames(o.agents).map((n) => n.label).join(', ');
  return o;
}

function loadQueries(file) {
  const text = readFileSync(file, 'utf8');
  return file.endsWith('.json') ? JSON.parse(text) : text.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** Short name for an agent: 'claude', or the program name of a custom command template. */
export const agentLabel = (a) => (a.includes(' ') ? basename(a.trim().split(/\s+/)[0]) : a);

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'query';

/**
 * One { name, label, folder } per agent, in order. Agents whose run folders would clash (e.g. `node a.js` and `node b.js`)
 * get -1, -2, ... so each writes to its own folders and keeps its own average; a number another agent uses is skipped.
 */
export function agentNames(agents) {
  const names = agents.map(agentLabel), count = new Map();
  for (const n of names) count.set(slug(n), (count.get(slug(n)) || 0) + 1);
  const taken = new Set([...count].filter(([, c]) => c === 1).map(([folder]) => folder));
  return names.map((name) => {
    const base = slug(name);
    if (count.get(base) === 1) return { name, label: name, folder: base };
    let i = 1;
    while (taken.has(`${base}-${i}`)) i++;
    taken.add(`${base}-${i}`);
    return { name, label: `${name}-${i}`, folder: `${base}-${i}` };
  });
}

/** Run the agent process, kill it on timeout, keep its output. */
function runAgent({ cmd, args }, { cwd, timeoutSec }) {
  return new Promise((done) => {
    const started = Date.now();
    let out = '', timedOut = false;
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const cancel = killAfter(child, timeoutSec * 1000, () => { timedOut = true; });
    child.on('error', (err) => { cancel(); done({ code: -1, out: `${out}\n${err.message}`, ms: Date.now() - started, timedOut }); });
    child.on('close', (code) => { cancel(); done({ code, out, ms: Date.now() - started, timedOut }); });
  });
}

/** Recorded frame file names of the final canvas, oldest first (a second new_canvas starts a new picture). */
export function finalCanvasFrames(framesDir, files = existsSync(framesDir) ? readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort() : []) {
  if (!files.length) return [];
  const size = (f) => { const b = readFileSync(join(framesDir, f)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; }; // PNG IHDR
  const want = size(files[files.length - 1]);
  let first = files.length - 1;
  while (first > 0 && size(files[first - 1]) === want) first--;
  return files.slice(first);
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
  const used = finalCanvasFrames(framesDir, files);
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

const scoreClass = (n) => (n >= 7 ? 'ok' : n >= 4 ? 'mid' : 'bad');

const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** "was 6 by claude (+2)" under a rejudged score. */
function prevLine(r) {
  if (!r.prev) return '';
  const was = typeof r.prev.score === 'number' ? `${r.prev.score}/10` : 'no score';
  const gap = typeof r.delta === 'number' ? ` <b class="${Math.abs(r.delta) >= 3 ? 'bad' : Math.abs(r.delta) >= 2 ? 'mid' : 'ok'}">${signed(r.delta)}</b>` : '';
  return `<p class="score prev">was ${was} by ${esc(r.prev.judge || 'previous judge')}${gap}${r.prev.reason ? ` · ${esc(r.prev.reason)}` : ''}</p>`;
}

/** Header tile comparing the new judge with the previous one on the same pictures. */
function agreementTile(a) {
  if (!a) return '';
  const [was, now] = a.judges;
  if (!a.compared) return `<li><strong>-</strong>${esc(now)} vs ${esc(was)} · no picture scored by both</li>`;
  return `<li class="agree"><strong>±${a.meanAbsDiff}</strong>${esc(now)} vs ${esc(was)} · mean gap over ${a.compared} · ${a.exact} same · ${a.within1} within 1 · max ${a.maxAbsDiff} · bias ${signed(a.bias)}</li>`;
}

export function reportHTML({ agent, model, startedAt, runs, judge, byAgent, agreement: agree, rejudgedAt }) {
  const multi = Object.keys(byAgent || {}).length > 1;
  const score = (r) => (!judge ? '' : typeof r.score === 'number'
    ? `<p class="score"><b class="${scoreClass(r.score)}">${r.score}/10</b> ${esc(r.reason || '')}</p>`
    : `<p class="score"><b class="dim">no score</b> ${esc(r.judgeError ? r.judgeError.split(':')[0] : 'not judged')}</p>`) + prevLine(r);
  const card = (r) => `
  <article>
    ${r.gif ? `<a href="${esc(r.dir)}/timelapse.gif"><img src="${esc(r.dir)}/timelapse.gif" alt="${esc(r.query)}" loading="lazy"></a>` : '<div class="empty">No drawing recorded</div>'}
    <h2>${esc(r.query)}</h2>${multi ? `
    <p class="meta agent">${esc(r.agent)}</p>` : ''}${score(r)}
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
:root { --bg: #fafafa; --card: #fff; --fg: #111; --dim: #6b6b6b; --line: #e6e6e6; --ok: #0a7d3c; --mid: #b26a00; --bad: #c62828; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b0b0c; --card: #161618; --fg: #f2f2f2; --dim: #9a9a9a; --line: #2a2a2d; --ok: #4ade80; --mid: #fbbf24; --bad: #f87171; } }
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
.score { margin: 4px 14px 6px; font-size: 13px; } .prev { margin-top: -4px; color: var(--dim); } .prev b { margin: 0 2px; } .score b { margin-right: 4px; } .mid { color: var(--mid); font-weight: 600; } .dim { color: var(--dim); }
.agent { font-weight: 600; color: var(--fg); }
.scores { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; padding: 0; list-style: none; }
.scores li { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 8px 14px; font-size: 13px; color: var(--dim); }
.scores strong { display: block; font-size: 22px; color: var(--fg); letter-spacing: -0.02em; }
.scores .agree { border-style: dashed; }
.links { margin: 8px 14px 14px; display: flex; gap: 12px; font-size: 13px; }
a { color: inherit; }
</style></head><body>
<header><h1>Drawing Bench</h1><p>${esc(agent)}${model ? ` (${esc(model)})` : ''} · ${done}/${runs.length} finished · ${esc(startedAt)}${judge ? ` · judged by ${esc(judge)}` : ''}${rejudgedAt ? ` · rejudged ${esc(rejudgedAt)}` : ''}</p>${judge ? `
<ul class="scores">${Object.entries(byAgent || {}).map(([name, a]) => `<li><strong>${a.avgScore != null ? `${a.avgScore}/10` : '-'}</strong>${esc(name)} avg · ${a.judged}/${a.runs} judged</li>`).join('')}${agreementTile(agree)}</ul>` : ''}</header>
<main>${runs.map(card).join('')}
</main></body></html>
`;
}

/** Run every query and write the gallery. Returns the summary. */
export async function runBench(o) {
  const startedAt = new Date().toISOString();
  const out = resolve(o.out || join(HERE, 'results', startedAt.replace(/[:.]/g, '-').slice(0, 19)));
  mkdirSync(out, { recursive: true });
  const agents = o.agents || [o.agent];
  const named = agentNames(agents), labels = named.map((n) => n.label);
  const jobs = agents.flatMap((agent, ai) => o.queries.map((query, qi) => ({ agent, ...named[ai], query, qi })));
  // One worker per run that may go at once: a run is one agent on one query, so the cap is agents x queries.
  const workers = Math.max(1, Math.min(o.parallel || 1, jobs.length));
  // Only the names are logged: a command template may carry secrets.
  for (const name of new Set(named.filter((n) => n.label !== n.name).map((n) => n.name))) {
    const same = named.filter((n) => n.name === name && n.label !== n.name);
    log(`agent name "${name}" is used ${same.length} times: numbered ${same.map((n) => n.label).join(', ')} in the order given`);
  }
  log(`agent ${labels.join(', ')}, ${o.queries.length} queries, ${jobs.length} runs, ${workers} at a time, ${o.size}px canvas${o.judge ? `, judge ${o.judge}` : ''} -> ${out}`);
  const runs = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++, { agent, label, folder, query, qi } = jobs[i];
      const name = `${agents.length > 1 ? `${folder}-` : ''}${String(qi + 1).padStart(2, '0')}-${slug(query)}`, dir = join(out, name);
      mkdirSync(dir, { recursive: true });
      const mcpConfigPath = join(dir, 'mcp.json');
      writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig(dir), null, 2));
      const prompt = drawPrompt(query, { width: o.size, height: o.size, outPng: join(dir, 'agent.png') });
      const command = agentCommand(agent, { prompt, mcpConfigPath, recordDir: dir, model: o.model });
      log(`[${name}] start: ${command.cmd}`);
      const res = await runAgent(command, { cwd: dir, timeoutSec: o.timeout });
      writeFileSync(join(dir, 'agent.log'), res.out);
      let stats;
      try { stats = buildResult(dir); } catch (err) { log(`[${name}] build failed: ${err.message}`); stats = { toolCalls: 0, errors: 0, frames: 0, gif: null }; }
      let costUsd;
      try { costUsd = JSON.parse(res.out.trim().split('\n').pop()).total_cost_usd; } catch { /* not a claude JSON result */ }
      let verdict = {};
      if (o.judge && stats.gif) {
        verdict = await judgeImage(o.judge, { image: join(dir, 'final.png'), query, model: o.judgeModel, cwd: dir, timeoutSec: o.judgeTimeout });
        log(`[${name}] judge: ${verdict.score != null ? `${verdict.score}/10 ${verdict.reason}` : verdict.judgeError}`);
      } else if (o.judge) verdict = { score: null, judgeError: 'no final.png to judge' };
      const run = { agent: label, query, dir: name, ok: res.code === 0 && !res.timedOut && !!stats.gif, exitCode: res.code, timedOut: res.timedOut,
        seconds: Math.round(res.ms / 100) / 10, ...(costUsd != null && { costUsd }), ...stats, ...verdict };
      writeFileSync(join(dir, 'stats.json'), JSON.stringify(run, null, 2));
      log(`[${name}] ${run.ok ? 'done' : 'failed'} in ${run.seconds}s: ${run.toolCalls} calls, ${run.steps ?? 0} steps, ${run.coverage ?? 0}% painted`);
      runs[i] = run;
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  const summary = { agent: labels.join(', '), agents: labels, model: o.model, size: o.size, startedAt,
    ...(o.judge && { judge: agentLabel(o.judge), judgeModel: o.judgeModel }), byAgent: averages(runs), runs };
  if (o.judge) for (const [a, s] of Object.entries(summary.byAgent)) log(`${a}: avg ${s.avgScore ?? '-'}/10 over ${s.judged}/${s.runs} judged`);
  writeFileSync(join(out, 'results.json'), JSON.stringify(summary, null, 2));
  writeFileSync(join(out, 'index.html'), reportHTML(summary));
  log(`report: ${join(out, 'index.html')}`);
  return { out, ...summary };
}

const VERDICT_KEYS = ['judge', 'score', 'reason', 'judgeError', 'prev', 'delta'];

/**
 * Score the final.png of a finished run again with another judge (or prompt) without redrawing.
 * Each run keeps the old verdict as prev and the gap as delta; results.json, stats.json and index.html are rewritten.
 */
export async function rejudgeBench(o) {
  const out = resolve(o.rejudge);
  const file = join(out, 'results.json');
  if (!existsSync(file)) throw new Error(`No results.json in ${out}`);
  if (!o.judge) throw new Error('--rejudge needs --judge claude|codex|"cmd {image} {query}"');
  const summary = JSON.parse(readFileSync(file, 'utf8'));
  const runs = summary.runs || [];
  const label = agentLabel(o.judge), wasJudge = summary.judge;
  log(`rejudge ${runs.length} runs in ${out} with ${label}${wasJudge ? ` (was ${wasJudge})` : ''}`);
  let next = 0;
  const worker = async () => {
    while (next < runs.length) {
      const r = runs[next++], image = join(out, r.dir, 'final.png');
      const prev = typeof r.score === 'number' || r.judgeError
        ? { judge: r.judge || wasJudge, score: typeof r.score === 'number' ? r.score : null, ...(r.reason && { reason: r.reason }) } : undefined;
      const verdict = existsSync(image)
        ? await judgeImage(o.judge, { image, query: r.query, model: o.judgeModel, cwd: join(out, r.dir), timeoutSec: o.judgeTimeout })
        : { judge: label, score: null, judgeError: 'no final.png to judge' };
      for (const k of VERDICT_KEYS) delete r[k];
      Object.assign(r, verdict, prev && { prev },
        prev && typeof prev.score === 'number' && typeof verdict.score === 'number' && { delta: verdict.score - prev.score });
      if (existsSync(join(out, r.dir))) writeFileSync(join(out, r.dir, 'stats.json'), JSON.stringify(r, null, 2));
      log(`[${r.dir}] ${verdict.score != null ? `${verdict.score}/10` : verdict.judgeError}${prev ? ` (was ${prev.score ?? '-'}${r.delta != null ? `, ${signed(r.delta)}` : ''})` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.parallel, runs.length)) }, worker));
  summary.judge = label;
  if (o.judgeModel) summary.judgeModel = o.judgeModel; else delete summary.judgeModel;
  summary.rejudgedAt = new Date().toISOString();
  summary.byAgent = averages(runs);
  if (runs.some((r) => r.prev)) summary.agreement = agreement(runs, [wasJudge || 'previous', label]); else delete summary.agreement;
  const a = summary.agreement;
  for (const [n, s] of Object.entries(summary.byAgent)) log(`${n}: avg ${s.avgScore ?? '-'}/10 over ${s.judged}/${s.runs} judged`);
  if (a) log(`agreement ${a.judges.join(' vs ')}: mean gap ${a.meanAbsDiff ?? '-'} over ${a.compared}, ${a.within1} within 1, bias ${a.bias ?? '-'}`);
  writeFileSync(file, JSON.stringify(summary, null, 2));
  writeFileSync(join(out, 'index.html'), reportHTML(summary));
  log(`report: ${join(out, 'index.html')}`);
  return { out, ...summary };
}

const USAGE = `Usage: node bench/run.js [--agent claude|codex|scripted|"cmd {prompt} {mcp_config}"]... [--model M]
       [--query "..."]... [--queries file.json|file.txt] [--size 256] [--parallel 1] [--timeout 900] [--out dir]
       [--judge claude|codex|"cmd {image} {query}"] [--judge-model M] [--judge-timeout 180]
Without --query it runs bench/queries.json. Repeat --agent (or a,b) to compare agents.
--parallel is how many runs (one agent on one query) go at the same time.
Agents with the same name (node a.js, node b.js) are numbered in the order given: node-1, node-2.
       node bench/run.js --rejudge <results dir> --judge <judge> [--judge-model M] [--parallel 4]
--judge has a vision model score each final.png against its query (1-10 and a one-line reason).
--rejudge scores an earlier run's final.png files again (no redraw) and shows the gap to the previous judge.`;

/** Run the command line and return its exit code. */
async function main(argv) {
  try {
    const o = parseArgs(argv);
    if (o.help) { console.log(USAGE); return 0; }
    if (o.rejudge) {
      const { out, runs } = await rejudgeBench(o);
      console.log(join(out, 'index.html'));
      return runs.some((r) => typeof r.score === 'number') ? 0 : 1;
    }
    const { out, runs } = await runBench(o);
    console.log(join(out, 'index.html'));
    return runs.some((r) => r.ok) ? 0 : 1;
  } catch (err) {
    log(err.message);
    console.error(USAGE);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Not process.exit(): on Node 26 it can deadlock (V8's background compiler waits for a GC on the main thread, which
  // is waiting to join that worker). Setting the code also lets piped output drain before the process ends.
  process.exitCode = await main(process.argv.slice(2));
  log(`exit ${process.exitCode}`);
}
