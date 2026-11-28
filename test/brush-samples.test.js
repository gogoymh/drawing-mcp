import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRUSHES } from '../src/canvas.js';
import { decodePNG } from '../src/png.js';
import { renderSample, samplePath, brushTable } from '../scripts/brush-samples.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('README brush table lists all 25 brushes, each with its sample picture', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const block = md.slice(md.indexOf('<!-- brushes:start -->'), md.indexOf('<!-- brushes:end -->'));
  assert.ok(block.length > 100, 'README has the brushes block');
  assert.equal(Object.keys(BRUSHES).length, 25);
  for (const name of Object.keys(BRUSHES)) {
    assert.match(block, new RegExp(`\\| <img src="${samplePath(name)}"[^|]*\\| \`${name}\` \\|`), `row for ${name}`);
    assert.ok(existsSync(join(ROOT, samplePath(name))), `${samplePath(name)} exists`);
  }
  assert.equal(block.replace('<!-- brushes:start -->\n', '').trim(), brushTable(), 'table is up to date: run node scripts/brush-samples.js');
});

test('each committed sample is what the brush paints now, and no two look alike', () => {
  const seen = new Map();
  for (const name of Object.keys(BRUSHES)) {
    const png = decodePNG(readFileSync(join(ROOT, samplePath(name))));
    const now = renderSample(name);
    assert.equal(png.width, now.width); assert.equal(png.height, now.height);
    assert.ok(Buffer.from(png.data).equals(Buffer.from(now.data.buffer, now.data.byteOffset, now.data.length)), `${samplePath(name)} is stale: run node scripts/brush-samples.js`);
    const key = Buffer.from(png.data).toString('base64');
    assert.ok(!seen.has(key), `${name} sample is identical to ${seen.get(key)}`);
    seen.set(key, name);
  }
});
