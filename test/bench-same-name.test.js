import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentNames } from '../bench/run.js';

const RUN = fileURLToPath(new URL('../bench/run.js', import.meta.url));
const SCRIPTED = fileURLToPath(new URL('../bench/scripted-agent.js', import.meta.url));
const NODE = process.execPath;

// Stand-in agent: says who it is, then stays alive until both runs have started, so their folders are in use together.
const AGENT = `const { appendFileSync, readFileSync } = require('node:fs');
console.log('I am ' + process.argv[2]);
appendFileSync('../events.log', 'start\\n');
const deadline = Date.now() + 10000;
const timer = setInterval(() => {
  const met = readFileSync('../events.log', 'utf8').split('\\n').filter((l) => l === 'start').length >= 2;
  if (!met && Date.now() < deadline) return;
  clearInterval(timer);
  process.exitCode = met ? 0 : 1;
}, 20);
`;

// Stand-in judge: the score depends on the run folder it is called in.
const JUDGE = `const score = process.cwd().includes('node-1-') ? 8 : 4;
console.log(JSON.stringify({ score, reason: 'by folder' }));
`;

/** Run the bench in a temp folder; `setup` writes the scripts and returns the arguments. */
function bench(setup, check) {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-same-'));
  try {
    const file = (name, text) => { writeFileSync(join(tmp, name), text); return join(tmp, name); };
    const out = join(tmp, 'out');
    const res = spawnSync(NODE, [RUN, ...setup(file), '--query', 'sea', '--size', '64', '--parallel', '2', '--out', out],
      { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' });
    const read = (...p) => readFileSync(join(out, ...p), 'utf8');
    check({ out, read, log: res.stderr, summary: JSON.parse(read('results.json')) });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const twoScripts = (file) => ['a', 'b'].flatMap((who) => ['--agent', `${NODE} ${file(`${who}.js`, AGENT)} ${who} {prompt}`]);

test('two agents with the same program name write to separate folders', () => {
  bench(twoScripts, ({ out, read, summary }) => {
    assert.deepEqual(readdirSync(out, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(),
      ['node-1-01-sea', 'node-2-01-sea']);
    assert.deepEqual(summary.agents, ['node-1', 'node-2']);
    assert.deepEqual(summary.runs.map((r) => [r.agent, r.dir, r.exitCode]), [['node-1', 'node-1-01-sea', 0], ['node-2', 'node-2-01-sea', 0]]);
    assert.equal(read('node-1-01-sea', 'agent.log'), 'I am a\n');
    assert.equal(read('node-2-01-sea', 'agent.log'), 'I am b\n');
    assert.equal(JSON.parse(read('node-2-01-sea', 'stats.json')).agent, 'node-2');
  });
});

test('two agents with the same name keep separate averages', () => {
  const painter = `${NODE} ${SCRIPTED} --mcp-config {mcp_config} --prompt {prompt}`;
  bench((file) => ['--agent', painter, '--agent', painter, '--judge', `${NODE} ${file('judge.js', JUDGE)} {image}`], ({ read, summary }) => {
    assert.deepEqual(summary.byAgent, {
      'node-1': { runs: 1, finished: 1, judged: 1, avgScore: 8 },
      'node-2': { runs: 1, finished: 1, judged: 1, avgScore: 4 },
    });
    const html = read('index.html');
    assert.match(html, /<strong>8\/10<\/strong>node-1 avg · 1\/1 judged/);
    assert.match(html, /<strong>4\/10<\/strong>node-2 avg · 1\/1 judged/);
    for (const r of summary.runs) assert.equal(r.byTool.new_canvas, 1, `${r.dir} holds only its own calls`);
  });
});

test('agentNames numbers repeated names and leaves unique ones alone', () => {
  const labels = (agents) => agentNames(agents).map((n) => n.label);
  assert.deepEqual(labels(['claude', 'codex', 'gemini -p {prompt}']), ['claude', 'codex', 'gemini']);
  assert.deepEqual(labels(['node a.js {prompt}', 'claude', '/usr/bin/node b.js {prompt}']), ['node-1', 'claude', 'node-2']);
  assert.deepEqual(labels(['node a.js', 'node-1 x', 'node b.js']), ['node-2', 'node-1', 'node-3']);
  assert.deepEqual(labels(['Node a', 'node b']), ['Node-1', 'node-2']); // same folder on disk
  const long = 'x'.repeat(50);
  assert.equal(agentNames([`${long} a`])[0].folder, 'x'.repeat(40));
  assert.deepEqual(agentNames([`${long} a`, `${long} b`]).map((n) => n.folder), [`${'x'.repeat(40)}-1`, `${'x'.repeat(40)}-2`]);
});

test('start log names the numbered agents', () => {
  bench(twoScripts, ({ log }) => {
    assert.match(log, /\[bench\] agent name "node" is used 2 times: numbered node-1, node-2 in the order given\n/);
    assert.match(log, /\[bench\] agent node-1, node-2, 1 queries, 2 runs, 2 at a time, /);
  });
});
