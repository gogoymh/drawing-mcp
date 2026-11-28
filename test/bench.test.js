import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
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
      assert.ok(r.toolCalls >= 15 && r.byTool.stroke === 3 && r.errors === 0, JSON.stringify(r));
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
