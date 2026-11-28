import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agreement } from '../bench/judge.js';

const RUN = fileURLToPath(new URL('../bench/run.js', import.meta.url));
const FAKE = `${process.execPath} ${fileURLToPath(new URL('./fake-judge.js', import.meta.url))} {image} {query}`;
const STRICT = `${fileURLToPath(new URL('./fake-judge-strict.js', import.meta.url))} {image} {query}`;

const node = (args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [RUN, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; }
};
const read = (out) => ({ summary: JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')), html: readFileSync(join(out, 'index.html'), 'utf8') });

/** A finished bench judged by FAKE: sunny day = 8, a tree = 3. */
function judgedRun() {
  const out = mkdtempSync(join(tmpdir(), 'dm-rejudge-'));
  const r = node(['--agent', 'scripted', '--query', 'sunny day', '--query', 'a tree', '--size', '64', '--parallel', '2', '--judge', FAKE, '--out', out]);
  assert.equal(r.code, 0, r.out);
  return out;
}

test('rejudge rescores final.png without redrawing and rewrites results.json and stats.json', () => {
  const out = judgedRun();
  try {
    const before = read(out).summary;
    const gifTimes = before.runs.map((r) => statSync(join(out, r.dir, 'timelapse.gif')).mtimeMs);
    const r = node(['--rejudge', out, '--judge', STRICT]);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out.trim(), join(out, 'index.html'));
    const { summary } = read(out);
    assert.equal(summary.judge, 'fake-judge-strict.js');
    assert.ok(summary.rejudgedAt);
    assert.equal(summary.startedAt, before.startedAt);
    assert.deepEqual(summary.runs.map((x) => x.score), [5, 3]);
    assert.deepEqual(summary.runs.map((x) => x.toolCalls), before.runs.map((x) => x.toolCalls));
    assert.deepEqual(summary.byAgent.scripted, { runs: 2, finished: 2, judged: 2, avgScore: 4 });
    for (const [i, x] of summary.runs.entries()) {
      const stats = JSON.parse(readFileSync(join(out, x.dir, 'stats.json'), 'utf8'));
      assert.equal(stats.score, x.score);
      assert.equal(stats.reason, `strict look at ${x.query}`);
      assert.equal(statSync(join(out, x.dir, 'timelapse.gif')).mtimeMs, gifTimes[i], 'the picture was not redrawn');
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('rejudge keeps the previous judge score per run and the agreement between both judges', () => {
  const out = judgedRun();
  try {
    assert.equal(node(['--rejudge', out, '--judge', STRICT]).code, 0);
    const { summary } = read(out);
    const [sunny, tree] = summary.runs;
    assert.deepEqual(sunny.prev, { judge: 'node', score: 8, reason: 'saw a 64px picture for sunny day' });
    assert.equal(sunny.delta, -3);
    assert.equal(tree.prev.score, 3); assert.equal(tree.delta, 0);
    assert.deepEqual(summary.agreement, { judges: ['node', 'fake-judge-strict.js'], compared: 2, meanAbsDiff: 1.5, maxAbsDiff: 3, exact: 1, within1: 1, bias: -1.5 });
    assert.equal(JSON.parse(readFileSync(join(out, sunny.dir, 'stats.json'), 'utf8')).delta, -3);
    assert.deepEqual(agreement([{ score: 7, prev: { score: 6 } }, { score: null, prev: { score: 4 } }, { score: 2 }], ['a', 'b']),
      { judges: ['a', 'b'], compared: 1, meanAbsDiff: 1, maxAbsDiff: 1, exact: 0, within1: 1, bias: 1 });
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('rejudge report shows the new score, the previous score with its gap, and the judge agreement', () => {
  const out = judgedRun();
  try {
    assert.equal(node(['--rejudge', out, '--judge', STRICT]).code, 0);
    const { html } = read(out);
    assert.match(html, /judged by fake-judge-strict\.js · rejudged /);
    assert.match(html, /<b class="mid">5\/10<\/b> strict look at sunny day/);
    assert.match(html, /was 8\/10 by node <b class="bad">-3<\/b> · saw a 64px picture for sunny day/);
    assert.match(html, /was 3\/10 by node <b class="ok">0<\/b>/);
    assert.match(html, /<strong>±1\.5<\/strong>fake-judge-strict\.js vs node · mean gap over 2 · 1 same · 1 within 1 · max 3 · bias -1\.5/);
    assert.match(html, /<strong>4\/10<\/strong>scripted avg · 2\/2 judged/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('rejudge works on an unjudged run, and fails clearly without results.json or --judge', () => {
  const out = mkdtempSync(join(tmpdir(), 'dm-rejudge-'));
  try {
    assert.equal(node(['--agent', 'scripted', '--query', 'sunny', '--size', '64', '--out', out]).code, 0);
    assert.equal(node(['--rejudge', out, '--judge', FAKE]).code, 0);
    const { summary, html } = read(out);
    assert.equal(summary.runs[0].score, 8);
    assert.equal('prev' in summary.runs[0], false);
    assert.equal(summary.agreement, undefined);
    assert.doesNotMatch(html, /was \d|mean gap/);
    const noJudge = node(['--rejudge', out]);
    assert.equal(noJudge.code, 2); assert.match(noJudge.out, /--rejudge needs --judge/);
    const empty = mkdtempSync(join(tmpdir(), 'dm-rejudge-'));
    const missing = node(['--rejudge', empty, '--judge', FAKE]);
    rmSync(empty, { recursive: true, force: true });
    assert.equal(missing.code, 2); assert.match(missing.out, /No results\.json/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
