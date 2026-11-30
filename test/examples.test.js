import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUN = join(ROOT, 'bench/run.js'), EXAMPLES = join(ROOT, 'bench/examples.js');
const committed = () => JSON.parse(readFileSync(join(ROOT, 'examples/examples.json'), 'utf8')).examples;

/** Run a node script with a deadline: a hung child is killed and fails the test instead of stalling npm test. */
function node(args, timeout = 60_000) {
  execFileSync(process.execPath, args, { stdio: 'ignore', timeout, killSignal: 'SIGKILL' });
}

test('examples: an example command times out, kills the hung child and fails', () => {
  const started = Date.now();
  assert.throws(() => node(['-e', 'setInterval(() => {}, 1000)'], 500), { code: 'ETIMEDOUT' });
  assert.ok(Date.now() - started < 10_000);
});

/** Distinct 5-bit colors and the share of pixels that differ from the most common color. */
function variety(png) {
  const counts = new Map(), d = png.data;
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const px = d.length / 4;
  return { colors: counts.size, other: 1 - Math.max(...counts.values()) / px };
}

test('examples: 10 different queries each with a real agent-painted PNG', () => {
  const ex = committed();
  assert.equal(ex.length, 10);
  assert.equal(new Set(ex.map((e) => e.query)).size, 10, 'queries are all different');
  for (const e of ex) {
    assert.ok(e.query.trim().length > 3, `query: ${e.query}`);
    assert.notEqual(e.agent, 'scripted', `${e.image} came from a real agent`);
    assert.ok(e.toolCalls > 5, `${e.image} toolCalls ${e.toolCalls}`);
    const png = decodePNG(readFileSync(join(ROOT, 'examples', e.image)));
    assert.equal(png.width, 256); assert.equal(png.height, 256);
    const v = variety(png);
    assert.ok(v.colors >= 6 && v.other > 0.1, `${e.image} looks blank: ${JSON.stringify(v)}`);
  }
});

test('examples: README embeds the 3x3 timelapse without duplicating static PNG cards', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const block = readme.slice(readme.indexOf('<!-- examples:start -->'), readme.indexOf('<!-- examples:end -->'));
  assert.ok(block.includes('examples/timelapse.gif'), 'README embeds examples/timelapse.gif');
  assert.ok(!block.includes('| | |'), 'no duplicate static table under the timelapse GIF');
  for (const e of committed()) {
    assert.ok(existsSync(join(ROOT, 'examples', e.image)), `${e.image} exists`);
  }
});

test('examples: bench/examples.js turns a bench run into PNGs, examples.json and a README table', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-examples-'));
  try {
    const run = join(tmp, 'run'), out = join(tmp, 'examples'), readme = join(tmp, 'README.md');
    node([RUN, '--agent', 'scripted', '--query', 'a "red" apple', '--query', 'two cats', '--query', 'sea', '--size', '64', '--parallel', '3', '--out', run]);
    writeFileSync(readme, '# x\n<!-- examples:start -->\nold\n<!-- examples:end -->\ntail\n');
    node([EXAMPLES, run, '--out', out, '--readme', readme]);
    const { size, examples } = JSON.parse(readFileSync(join(out, 'examples.json'), 'utf8'));
    assert.equal(size, 64);
    assert.deepEqual(examples.map((e) => e.image), ['01-a-red-apple.png', '02-two-cats.png', '03-sea.png']);
    for (const e of examples) assert.equal(decodePNG(readFileSync(join(out, e.image))).width, 64);
    const md = readFileSync(readme, 'utf8');
    assert.ok(!md.includes('old') && md.endsWith('<!-- examples:end -->\ntail\n'));
    assert.match(md, /<img src="examples\/01-a-red-apple\.png" width="256" alt="a &quot;red&quot; apple">/);
    assert.match(md, /\*"two cats"\*/);
    assert.ok(existsSync(join(out, '03-sea.png')));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
