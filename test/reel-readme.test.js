import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeGIF } from './gifdecode.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('README shows the agent-painted reel preview, links the video and lists save_video', () => {
  const md = readFileSync(ROOT + 'README.md', 'utf8');
  const a = md.indexOf('<!-- reel:start -->'), b = md.indexOf('<!-- reel:end -->');
  assert.ok(a >= 0 && b > a, 'reel block');
  const block = md.slice(a, b);
  const gif = block.match(/<img src="(examples\/reel\/[^"]+\.gif)"/)?.[1];
  const mp4 = block.match(/href="(examples\/reel\/[^"]+\.mp4)"/)?.[1];
  assert.ok(gif && existsSync(ROOT + gif), `preview GIF ${gif}`);
  assert.ok(mp4 && existsSync(ROOT + mp4), `video link ${mp4}`);
  const gifBuf = readFileSync(ROOT + gif);
  assert.ok(gifBuf.subarray(0, 6).toString() === 'GIF89a');
  assert.ok(decodeGIF(gifBuf).frames.length >= 30, 'preview GIF is animated');
  assert.match(md, /`save_video`/, 'tools table lists save_video');
});
