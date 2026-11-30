import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeGIF } from './gifdecode.js';
import { decodePNG } from '../src/png.js';

const RUN = fileURLToPath(new URL('../bench/run.js', import.meta.url));

test('bench/run.js with the scripted agent makes a timelapse, final picture, stats and an HTML report per query', () => {
  const out = mkdtempSync(join(tmpdir(), 'dm-bench-'));
  try {
    const printed = execFileSync(process.execPath, [RUN, '--agent', 'scripted', '--query', 'a <house> & tree', '--query', 'sunny day', '--size', '96', '--parallel', '2', '--out', out], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(printed.trim(), join(out, 'index.html'));
    const summary = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    assert.equal(summary.agent, 'scripted');
    assert.deepEqual(summary.runs.map((r) => r.query), ['a <house> & tree', 'sunny day']);
    for (const r of summary.runs) {
      const dir = join(out, r.dir);
      assert.equal(r.ok, true);
      assert.ok(r.toolCalls >= 15 && r.byTool.stroke === 6 && r.errors === 0, JSON.stringify(r));
      assert.ok(r.coverage > 20 && r.colors > 3, `coverage ${r.coverage} colors ${r.colors}`);
      const gif = decodeGIF(readFileSync(join(dir, 'timelapse.gif')));
      assert.equal(gif.frames.length, r.steps);
      assert.ok(r.steps >= 10, `steps ${r.steps}`);
      assert.equal(gif.width, 288); // 96px canvas upscaled 3x
      const final = decodePNG(readFileSync(join(dir, 'final.png')));
      assert.equal(final.width, 96);
      assert.ok(existsSync(join(dir, 'agent.png')), 'the agent saved its own picture');
      assert.deepEqual(JSON.parse(readFileSync(join(dir, 'stats.json'), 'utf8')).query, r.query);
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    assert.match(html, /a &lt;house&gt; &amp; tree/);
    assert.match(html, /sunny day/);
    assert.match(html, /<img src="01-a-house-tree\/timelapse\.gif"/);
    assert.match(html, /<img src="02-sunny-day\/timelapse\.gif"/);
    assert.match(html, /2\/2 finished/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('a failing agent is reported without a GIF and the run exits non-zero', () => {
  const out = mkdtempSync(join(tmpdir(), 'dm-bench-'));
  try {
    let code = 0;
    try { execFileSync(process.execPath, [RUN, '--agent', `${process.execPath} -e process.exit(3) {prompt}`, '--query', 'x', '--out', out], { stdio: 'ignore' }); } catch (e) { code = e.status; }
    assert.equal(code, 1);
    const [r] = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).runs;
    assert.equal(r.ok, false);
    assert.equal(r.exitCode, 3);
    assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /No drawing recorded/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('an agent ignores SIGTERM: the benchmark kills it, records the timeout and exits', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-bench-'));
  try {
    // The agent ignores SIGTERM and leaves a grandchild holding its output pipes, which alone would keep 'close' from firing.
    const agent = join(tmp, 'stubborn.js'), pids = join(tmp, 'pids'), out = join(tmp, 'out');
    writeFileSync(agent, `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
      require('node:fs').writeFileSync(${JSON.stringify(pids)}, process.pid + ' ' + child.pid);
      process.on('SIGTERM', () => {});
      setInterval(() => {}, 1000);
    `);
    const started = Date.now();
    const res = spawnSync(process.execPath, [RUN, '--agent', `${process.execPath} ${agent} {prompt}`, '--query', 'x', '--timeout', '1', '--out', out], { timeout: 30_000, killSignal: 'SIGKILL', encoding: 'utf8' });
    const [agentPid, grandchildPid] = readFileSync(pids, 'utf8').split(' ').map(Number);
    try { process.kill(grandchildPid, 'SIGKILL'); } catch { /* already gone */ }
    assert.equal(res.status, 1, res.stderr);
    assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started}ms`);
    assert.throws(() => process.kill(agentPid, 0), { code: 'ESRCH' }, 'the agent process is gone');
    const [r] = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).runs;
    assert.equal(r.timedOut, true);
    assert.equal(r.ok, false);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('CLI drains output to a pipe and keeps its exit codes for help and bad options', () => {
  const cli = (args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: node bench\/run\.js[\s\S]*previous judge\.\n$/);
  const long = `--${'x'.repeat(100_000)}`; // more than a pipe buffer, so an early exit would cut it off
  const bad = cli([long]);
  assert.equal(bad.status, 2);
  assert.ok(bad.stderr.includes(`Unknown option ${long}\n`));
  assert.match(bad.stderr, /previous judge\.\n\[bench\] exit 2\n$/);
});
