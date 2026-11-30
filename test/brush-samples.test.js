import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Canvas, BRUSHES, BRUSH_GROUPS, parseColor } from '../src/canvas.js';
import { decodePNG } from '../src/png.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SAMPLE_W = 200, SAMPLE_H = 56;
const STRIPES = ['#ff3b30', '#ff9500', '#34c759', '#0a84ff', '#af52de'];
const samplePath = (name) => `assets/brush-${name}.png`;

function wave() {
  return Array.from({ length: 33 }, (_, i) => { const t = i / 32; return [16 + t * (SAMPLE_W - 32), SAMPLE_H / 2 - Math.sin(t * 2 * Math.PI) * 13]; });
}

function stripes(c) {
  const bw = 16;
  for (let i = 0, x = -SAMPLE_H; x < SAMPLE_W; i++, x += bw) {
    c.fillPolygon([[x, SAMPLE_H], [x + bw, SAMPLE_H], [x + bw + SAMPLE_H, 0], [x + SAMPLE_H, 0]], parseColor(STRIPES[i % STRIPES.length]));
  }
}

function renderSample(name) {
  const brush = BRUSHES[name];
  const dark = name === 'neon';
  const c = new Canvas(SAMPLE_W, SAMPLE_H, dark ? '#1c1c1e' : 'white');
  if (brush.erase) { c.addLayer('paint'); stripes(c); }
  else if (brush.mode) stripes(c);
  c.stroke(wave(), brush, parseColor(dark ? '#30d5ff' : '#1d1d1f'));
  return { width: SAMPLE_W, height: SAMPLE_H, data: c.composite() };
}

function brushTable() {
  return Object.entries(BRUSH_GROUPS).map(([g, title]) => {
    const rows = Object.entries(BRUSHES).filter(([, b]) => b.group === g)
      .map(([k, b]) => `| <img src="${samplePath(k)}" width="${SAMPLE_W}" alt="${k} brush sample"> | \`${k}\` | ${b.description} |`);
    return `**${title}**\n\n| Sample | Brush | Feel |\n|---|---|---|\n${rows.join('\n')}`;
  }).join('\n\n');
}

test('README brush table lists all 25 brushes, each with its sample picture', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const block = md.slice(md.indexOf('<!-- brushes:start -->'), md.indexOf('<!-- brushes:end -->'));
  assert.ok(block.length > 100, 'README has the brushes block');
  assert.equal(Object.keys(BRUSHES).length, 25);
  for (const name of Object.keys(BRUSHES)) {
    assert.match(block, new RegExp(`\\| <img src="${samplePath(name)}"[^|]*\\| \`${name}\` \\|`), `row for ${name}`);
    assert.ok(existsSync(join(ROOT, samplePath(name))), `${samplePath(name)} exists`);
  }
  assert.equal(block.replace('<!-- brushes:start -->\n', '').trim(), brushTable(), 'brush table matches current BRUSHES');
});

test('each committed sample is what the brush paints now, and no two look alike', () => {
  const seen = new Map();
  for (const name of Object.keys(BRUSHES)) {
    const png = decodePNG(readFileSync(join(ROOT, samplePath(name))));
    const now = renderSample(name);
    assert.equal(png.width, now.width); assert.equal(png.height, now.height);
    assert.ok(Buffer.from(png.data).equals(Buffer.from(now.data.buffer, now.data.byteOffset, now.data.length)), `${samplePath(name)} matches current brush`);
    const key = Buffer.from(png.data).toString('base64');
    assert.ok(!seen.has(key), `${name} sample is identical to ${seen.get(key)}`);
    seen.set(key, name);
  }
});
