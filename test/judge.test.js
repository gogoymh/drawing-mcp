import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeCommand, parseVerdict, averages } from '../bench/judge.js';

const RUN = fileURLToPath(new URL('../bench/run.js', import.meta.url));
const FAKE = `${process.execPath} ${fileURLToPath(new URL('./fake-judge.js', import.meta.url))} {image} {query}`;

function bench(args) {
  const out = mkdtempSync(join(tmpdir(), 'dm-judge-'));
  let code = 0;
  try { execFileSync(process.execPath, [RUN, ...args, '--size', '64', '--parallel', '4', '--out', out], { stdio: 'ignore' }); } catch (e) { code = e.status; }
  return { out, code, summary: JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')), html: readFileSync(join(out, 'index.html'), 'utf8') };
}

test('judge scores every final.png into results.json and stats.json', () => {
  const { out, code, summary } = bench(['--agent', 'scripted', '--query', 'sunny day', '--query', 'a tree', '--judge', FAKE]);
  try {
    assert.equal(code, 0);
    assert.equal(summary.judge, 'node');
    assert.deepEqual(summary.runs.map((r) => r.score), [8, 3]);
    assert.equal(summary.runs[0].reason, 'saw a 64px picture for sunny day');
    for (const r of summary.runs) {
      const stats = JSON.parse(readFileSync(join(out, r.dir, 'stats.json'), 'utf8'));
      assert.equal(stats.score, r.score);
      assert.equal(stats.reason, r.reason);
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('judge report shows each score with its reason and the average per agent', () => {
  const { out, html } = bench(['--agent', 'scripted', '--query', 'sunny <day>', '--query', 'a tree', '--judge', FAKE]);
  try {
    assert.match(html, /<b class="ok">8\/10<\/b> saw a 64px picture for sunny &lt;day&gt;/);
    assert.match(html, /<b class="bad">3\/10<\/b> saw a 64px picture for a tree/);
    assert.match(html, /<strong>5\.5\/10<\/strong>scripted avg · 2\/2 judged/);
    assert.match(html, /judged by node/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('judge averages are kept per agent when several agents run', () => {
  const failing = `${process.execPath} -e process.exit(3) {prompt}`;
  const { out, summary, html } = bench(['--agent', 'scripted', '--agent', failing, '--query', 'sunny day', '--query', 'a tree', '--judge', FAKE]);
  try {
    assert.deepEqual(summary.agents, ['scripted', 'node']);
    assert.equal(summary.runs.length, 4);
    assert.deepEqual(summary.byAgent.scripted, { runs: 2, finished: 2, judged: 2, avgScore: 5.5 });
    assert.deepEqual(summary.byAgent.node, { runs: 2, finished: 0, judged: 0, avgScore: null });
    assert.deepEqual(summary.runs.map((r) => r.dir), ['scripted-01-sunny-day', 'scripted-02-a-tree', 'node-01-sunny-day', 'node-02-a-tree']);
    assert.match(html, /<strong>-<\/strong>node avg · 0\/2 judged/);
    assert.deepEqual(averages([{ agent: 'a', ok: true, score: 7 }, { agent: 'a', ok: true, score: 4 }, { agent: 'b', ok: false }]),
      { a: { runs: 2, finished: 2, judged: 2, avgScore: 5.5 }, b: { runs: 1, finished: 0, judged: 0, avgScore: null } });
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('judge failure leaves a null score with the error and the bench still finishes', () => {
  const { out, code, summary, html } = bench(['--agent', 'scripted', '--query', 'broken reply', '--query', 'crash now', '--query', 'sunny', '--judge', FAKE]);
  try {
    assert.equal(code, 0);
    const [broken, crash, ok] = summary.runs;
    assert.equal(broken.score, null); assert.match(broken.judgeError, /no score in judge reply/);
    assert.equal(crash.score, null); assert.match(crash.judgeError, /judge exited 4/);
    assert.equal(ok.score, 8);
    assert.equal(summary.byAgent.scripted.avgScore, 8);
    assert.match(html, /no score<\/b> no score in judge reply/);
  } finally { rmSync(out, { recursive: true, force: true }); }
  const plain = bench(['--agent', 'scripted', '--query', 'sunny']);
  try {
    assert.equal('score' in plain.summary.runs[0], false);
    assert.equal(plain.summary.judge, undefined);
    assert.doesNotMatch(plain.html, /class="score"|judged by/);
  } finally { rmSync(plain.out, { recursive: true, force: true }); }
});

test('judge command for claude and codex passes the image and query, and replies are parsed', () => {
  const c = judgeCommand('claude', { image: '/r/final.png', query: 'a cat', model: 'opus' });
  assert.equal(c.cmd, 'claude');
  assert.deepEqual(c.args.slice(2), ['--allowedTools', 'Read', '--output-format', 'json', '--model', 'opus']);
  assert.match(c.args[1], /"a cat"/); assert.match(c.args[1], /\/r\/final\.png/); assert.match(c.args[1], /"score"/);
  const x = judgeCommand('codex', { image: '/r/final.png', query: 'a cat' });
  assert.equal(x.cmd, 'codex');
  assert.deepEqual(x.args.slice(0, 4), ['exec', '--skip-git-repo-check', '--image', '/r/final.png']);
  assert.equal(x.args[4], '--'); assert.match(x.args[5], /"a cat"/);
  assert.throws(() => judgeCommand('gpt', { image: 'i', query: 'q' }), /Unknown judge/);
  const envelope = JSON.stringify({ type: 'result', result: 'Here it is:\n{"score": 7, "reason": "A red apple, table is flat."}' });
  assert.deepEqual(parseVerdict(`log line\n${envelope}\n`), { score: 7, reason: 'A red apple, table is flat.' });
  assert.deepEqual(parseVerdict('{"score": 12, "reason": "x"}'), { score: 10, reason: 'x' });
  assert.deepEqual(parseVerdict('Score: 6/10 - cat is visible'), { score: 6, reason: 'cat is visible' });
  assert.equal(parseVerdict('no idea'), null);
});
