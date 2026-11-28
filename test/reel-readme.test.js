import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('README shows the reel preview, links the video and says how to rebuild it', () => {
  const md = readFileSync(ROOT + 'README.md', 'utf8');
  const a = md.indexOf('<!-- reel:start -->'), b = md.indexOf('<!-- reel:end -->');
  assert.ok(a >= 0 && b > a, 'reel block');
  const block = md.slice(a, b);
  const gif = block.match(/<img src="(examples\/reel\/[^"]+\.gif)"/)?.[1];
  const mp4 = block.match(/href="(examples\/reel\/[^"]+\.mp4)"/)?.[1];
  assert.ok(gif && existsSync(ROOT + gif), `preview GIF ${gif}`);
  assert.ok(mp4 && existsSync(ROOT + mp4), `video link ${mp4}`);
  assert.ok(readFileSync(ROOT + gif).subarray(0, 6).toString() === 'GIF89a');
  assert.match(block, /node scripts\/reel\.js/);
  assert.ok(existsSync(ROOT + 'scripts/reel.js'));
  assert.match(md, /`save_video`/, 'tools table lists save_video');
});
