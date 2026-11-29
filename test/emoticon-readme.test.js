import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAPNG, readWebP } from './webp.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('README shows the 3 KakaoTalk emoticon samples and scripts/emoticon.js rebuilds into a temp folder', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const a = md.indexOf('<!-- emoticon:start -->'), b = md.indexOf('<!-- emoticon:end -->');
  assert.ok(a >= 0 && b > a, 'README contains emoticon block');
  const block = md.slice(a, b);

  for (const id of ['01-cheer', '02-heart', '03-sleepy']) {
    const webpRel = `examples/emoticon/${id}.webp`;
    const pngRel = `examples/emoticon/${id}.png`;
    assert.ok(block.includes(webpRel) && existsSync(join(ROOT, webpRel)), `README embeds ${webpRel}`);
    assert.ok(block.includes(pngRel) && existsSync(join(ROOT, pngRel)), `README links ${pngRel}`);
  }
  assert.match(block, /360[×x]360/);
  assert.match(block, /node scripts\/emoticon\.js/);
  assert.match(md, /DRAWING_MCP_IMG2WEBP/);

  // Rebuild a single emoticon with KakaoTalk Studio 4-loop setting in an isolated temp folder.
  const dir = mkdtempSync(join(tmpdir(), 'dm-emoticon-rebuild-'));
  try {
    execFileSync(process.execPath, [join(ROOT, 'scripts/emoticon.js'), '--only', 'cheer', '--frames', '6', '--loops', '4', '--out', dir], {
      stdio: 'pipe',
    });
    const webpPath = join(dir, '01-cheer.webp');
    const apngPath = join(dir, '01-cheer.png');
    assert.ok(statSync(webpPath).size <= 650 * 1024);
    const meta = readWebP(readFileSync(webpPath));
    assert.deepEqual([meta.width, meta.height, meta.frames.length, meta.loops, meta.alpha], [360, 360, 6, 4, true]);
    const apng = readAPNG(readFileSync(apngPath));
    assert.deepEqual([apng.width, apng.height, apng.frames.length, apng.actl.plays], [360, 360, 6, 4]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
