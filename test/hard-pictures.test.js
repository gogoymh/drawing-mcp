import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, meta, png } from './hard-common.js';

test('hard: 9 different hard queries, each painted by a real agent as a 1024x1024 PNG', () => {
  const { size, examples } = meta();
  const queries = JSON.parse(readFileSync(join(ROOT, 'bench/queries-hard.json'), 'utf8'));
  assert.equal(size, 1024);
  assert.equal(examples.length, 9);
  assert.deepEqual(examples.map((e) => e.query).sort(), [...queries].sort(), 'every query of bench/queries-hard.json');
  assert.equal(new Set(examples.map((e) => e.query)).size, 9);
  for (const e of examples) {
    assert.ok(e.query.split(/\s+/).length >= 8, `hard query has several subjects: ${e.query}`);
    assert.notEqual(e.agent, 'scripted', `${e.image} came from a real agent`);
    assert.ok(e.toolCalls >= 5 && e.steps > 20, `${e.image} toolCalls ${e.toolCalls} steps ${e.steps}`);
    const img = png(e.image), counts = new Map(), d = img.data;
    assert.equal(img.width, 1024); assert.equal(img.height, 1024);
    for (let i = 0; i < d.length; i += 4) { const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3); counts.set(k, (counts.get(k) || 0) + 1); }
    const other = 1 - Math.max(...counts.values()) / (d.length / 4);
    assert.ok(counts.size >= 30 && other > 0.3, `${e.image} looks too plain: ${counts.size} colors, ${other.toFixed(2)} off the main color`);
  }
});
