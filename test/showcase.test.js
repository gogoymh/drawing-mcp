import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from '../src/png.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('README hero timelapse appears directly under the title and embeds pure-vector SVG & global typography showcase', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const titlePos = md.indexOf('# 🎨 drawing-mcp');
  const heroGifPos = md.indexOf('<img src="examples/hard/timelapse.gif"');
  const quickStartPos = md.indexOf('## Quick start');
  assert.ok(titlePos >= 0 && heroGifPos > titlePos && heroGifPos < quickStartPos, 'hero 3x3 timelapse sits right below the title before Quick start');

  const a = md.indexOf('<!-- showcase:start -->'), b = md.indexOf('<!-- showcase:end -->');
  assert.ok(a > 0 && b > a, 'README contains showcase block');
  const block = md.slice(a, b);

  for (const name of ['vector-studio', 'global-typography']) {
    const svgRel = `examples/showcase/${name}.svg`;
    const pngRel = `examples/showcase/${name}.png`;
    assert.ok(block.includes(svgRel) && existsSync(join(ROOT, svgRel)), `README links ${svgRel}`);
    assert.ok(block.includes(pngRel) && existsSync(join(ROOT, pngRel)), `README embeds ${pngRel}`);

    const svg = readFileSync(join(ROOT, svgRel), 'utf8');
    assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.doesNotMatch(svg, /<image /, `${svgRel} is pure vector with zero embedded raster images`);

    const png = decodePNG(readFileSync(join(ROOT, pngRel)));
    assert.ok(png.width >= 512 && png.height >= 512, `${pngRel} is high resolution (${png.width}x${png.height})`);
  }

  const globalSvg = readFileSync(join(ROOT, 'examples/showcase/global-typography.svg'), 'utf8');
  for (const sample of ['direction="auto"', 'Café naïve', '한국어 안녕', '日本語', '你好世界', 'مرحبا بالعالم', 'नमस्ते', 'สวัสดี', 'Привет', 'Γειά']) {
    assert.ok(globalSvg.includes(sample), `global-typography.svg includes ${sample}`);
  }

  assert.ok(existsSync(join(ROOT, 'LICENSE')), 'root LICENSE file exists');
  assert.match(readFileSync(join(ROOT, 'LICENSE'), 'utf8'), /MIT License/);
  assert.match(md, /## License[\s\S]*MIT License.*\(LICENSE\)/, 'README declares MIT License');
  assert.match(md, /### 2\. Animated Stickers[\s\S]*Prompts used[\s\S]*Red Fox/, 'README highlights prompts for Animated Stickers');
  assert.match(md, /### 3\. Animated Short[\s\S]*Prompt used[\s\S]*sky lanterns/, 'README highlights prompt for Animated Short');
});
