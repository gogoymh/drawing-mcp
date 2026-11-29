// Vision judge: a model looks at final.png and scores how well it matches the query (1-10, one-line reason).
import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { killAfter } from './child.js';

/** The words every judge gets, so scores are comparable across agents. */
export function judgePrompt(query, image) {
  return [
    `You are judging a picture an AI agent painted for the query: "${query}".`,
    `Look at the image at ${image}.`,
    'Score from 1 to 10 how well it matches the query: are the named subjects there and recognizable,',
    'are colors and composition fitting? 1 = unrelated or empty, 5 = recognizable but crude, 10 = clearly and nicely the query.',
    'Reply with only this JSON on one line: {"score": <1-10>, "reason": "<one short sentence>"}',
  ].join('\n');
}

/**
 * Command line for one judge call.
 * @param {string} judge 'claude' | 'codex', or a custom command template using {image}, {query} and {prompt}
 * @returns {{ cmd: string, args: string[] }}
 */
export function judgeCommand(judge, { image, query, model }) {
  const prompt = judgePrompt(query, image);
  switch (judge) {
    case 'claude':
      return { cmd: 'claude', args: ['-p', prompt, '--allowedTools', 'Read', '--output-format', 'json', ...(model ? ['--model', model] : [])] };
    case 'codex':
      return { cmd: 'codex', args: ['exec', '--skip-git-repo-check', ...(model ? ['-m', model] : []), '--image', image, '--', prompt] };
    default: {
      if (!/\{(image|prompt)\}/.test(judge)) throw new Error(`Unknown judge "${judge}". Use claude, codex, or a command template with {image}, {query} or {prompt}.`);
      const [cmd, ...args] = judge.trim().split(/\s+/).map((t) => t.replaceAll('{image}', image).replaceAll('{query}', query).replaceAll('{prompt}', prompt));
      return { cmd, args };
    }
  }
}

const clamp = (n) => Math.min(10, Math.max(1, Math.round(n)));

/** Pull { score, reason } out of whatever the judge printed (plain JSON, Claude's JSON envelope, or "7/10 ..." text). */
export function parseVerdict(out) {
  let text = String(out || '');
  for (const line of text.trim().split('\n').reverse()) {
    try { const j = JSON.parse(line); if (typeof j?.result === 'string') { text = j.result; break; } } catch { /* not an envelope */ }
  }
  const objects = text.match(/\{[^{}]*"score"[^{}]*\}/g) || [];
  for (const o of objects.reverse()) {
    try {
      const j = JSON.parse(o), n = Number(j.score);
      if (Number.isFinite(n)) return { score: clamp(n), reason: String(j.reason ?? '').trim().split('\n')[0] };
    } catch { /* try the next one */ }
  }
  const m = text.match(/(\d+(?:\.\d+)?)\s*\/\s*10\b[\s:.,-]*(.*)/);
  if (m) return { score: clamp(Number(m[1])), reason: m[2].trim() };
  return null;
}

function run({ cmd, args }, { cwd, timeoutSec }) {
  return new Promise((done) => {
    let out = '', timedOut = false;
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', () => {});
    const cancel = killAfter(child, timeoutSec * 1000, () => { timedOut = true; });
    child.on('error', (err) => { cancel(); done({ code: -1, out: err.message, timedOut }); });
    child.on('close', (code) => { cancel(); done({ code, out, timedOut }); });
  });
}

/** Score one picture. Never throws: a failed judge gives { score: null, judgeError }. */
export async function judgeImage(judge, { image, query, model, cwd, timeoutSec = 180 }) {
  const label = judge.includes(' ') ? basename(judge.trim().split(/\s+/)[0]) : judge;
  let command;
  try { command = judgeCommand(judge, { image, query, model }); } catch (err) { return { judge: label, score: null, judgeError: err.message }; }
  const res = await run(command, { cwd, timeoutSec });
  const verdict = res.code === 0 && !res.timedOut ? parseVerdict(res.out) : null;
  if (verdict) return { judge: label, ...verdict };
  const why = res.timedOut ? 'judge timed out' : res.code !== 0 ? `judge exited ${res.code}` : 'no score in judge reply';
  return { judge: label, score: null, judgeError: `${why}: ${res.out.trim().slice(-200)}` };
}

/** Per-agent counts and mean score. */
export function averages(runs) {
  const by = {};
  for (const r of runs) {
    const a = (by[r.agent] ||= { runs: 0, finished: 0, judged: 0, avgScore: null, sum: 0 });
    a.runs++; if (r.ok) a.finished++;
    if (typeof r.score === 'number') { a.judged++; a.sum += r.score; }
  }
  for (const a of Object.values(by)) { a.avgScore = a.judged ? Math.round((a.sum / a.judged) * 10) / 10 : null; delete a.sum; }
  return by;
}

/**
 * How closely two judges agree on the same pictures: every run that has both a score and a previous score.
 * @returns {{ judges: string[], compared: number, meanAbsDiff: number|null, maxAbsDiff: number|null, exact: number, within1: number, bias: number|null }}
 */
export function agreement(runs, judges) {
  const pairs = runs.filter((r) => typeof r.score === 'number' && typeof r.prev?.score === 'number');
  const diffs = pairs.map((r) => r.score - r.prev.score), abs = diffs.map(Math.abs);
  const mean = (a) => (a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 100) / 100 : null);
  return { judges, compared: pairs.length, meanAbsDiff: mean(abs), maxAbsDiff: abs.length ? Math.max(...abs) : null,
    exact: abs.filter((d) => d === 0).length, within1: abs.filter((d) => d <= 1).length, bias: mean(diffs) };
}
