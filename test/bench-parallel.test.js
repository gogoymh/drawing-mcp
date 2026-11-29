import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = fileURLToPath(new URL('../bench/run.js', import.meta.url));

// Stand-in agent: logs "start", stays alive until `want` runs have started (exit 0) or `waitMs` passes (exit 1),
// then logs "end". All runs exit 0 only if they were alive at the same time.
const AGENT = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const [want, waitMs] = process.argv.slice(3).map(Number);
const events = '../events.log', deadline = Date.now() + waitMs;
appendFileSync(events, 'start\\n');
const timer = setInterval(() => {
  const met = readFileSync(events, 'utf8').split('\\n').filter((l) => l === 'start').length >= want;
  if (!met && Date.now() < deadline) return;
  clearInterval(timer);
  appendFileSync(events, 'end\\n');
  process.exitCode = met ? 0 : 1;
}, 20);
`;

/** Run the bench with two differently named waiting agents (their names keep the run folders apart). */
function bench({ queries, parallel, want, waitMs }) {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-parallel-'));
  try {
    const agents = ['wait-a', 'wait-b'].flatMap((name) => {
      const file = join(tmp, name);
      writeFileSync(file, AGENT, { mode: 0o755 });
      return ['--agent', `${file} {prompt} ${want} ${waitMs}`];
    });
    const out = join(tmp, 'out');
    const res = spawnSync(process.execPath, [RUN, ...agents, ...queries.flatMap((q) => ['--query', q]), '--parallel', String(parallel), '--out', out],
      { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' });
    const { runs } = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    return { log: res.stderr, codes: runs.map((r) => r.exitCode), events: readFileSync(join(out, 'events.log'), 'utf8').trim().split('\n') };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test('two agents and one query run at the same time', () => {
  const { codes, events } = bench({ queries: ['sea'], parallel: 2, want: 2, waitMs: 10_000 });
  assert.deepEqual(codes, [0, 0]);
  assert.deepEqual(events.slice(0, 2), ['start', 'start']);
});

test('two agents and two queries run four at a time', () => {
  const { codes, events } = bench({ queries: ['sea', 'sky'], parallel: 4, want: 4, waitMs: 10_000 });
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.deepEqual(events.slice(0, 4), ['start', 'start', 'start', 'start']);
});

test('parallel 1 runs one at a time', () => {
  const { events } = bench({ queries: ['sea'], parallel: 1, want: 2, waitMs: 500 });
  assert.deepEqual(events, ['start', 'end', 'start', 'end']);
});

test('start log names the total runs and how many go at once', () => {
  const { log } = bench({ queries: ['sea'], parallel: 8, want: 1, waitMs: 1000 });
  assert.match(log, /\[bench\] agent wait-a, wait-b, 1 queries, 2 runs, 2 at a time, /);
});
