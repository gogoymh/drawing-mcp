import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './client.js';
import { readAPNG, readWebP } from './webp.js';
import { decodeGIF } from './gifdecode.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r; };

test('README shows the 3 animated sticker samples and MCP builds animated WebP, APNG, GIF & allFrames outlines', async () => {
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
  assert.match(md, /DRAWING_MCP_IMG2WEBP/);

  // Exercise real MCP animation sticker pipeline: tween_frames + layer_effect(allFrames) + WebP/APNG/GIF export.
  const dir = mkdtempSync(join(tmpdir(), 'dm-sticker-mcp-'));
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    ok(await c.call('new_animation', { width: 96, height: 96, frames: 6, fps: 12, background: 'transparent' }));
    ok(await c.call('set_layer', { name: 'sticker' }));
    ok(await c.call('add_layer', { name: 'fox' }));
    ok(await c.call('stroke', { points: [[34, 48], [48, 34], [62, 48], [48, 62]], smooth: true, closed: true, brush: 'ink', size: 12, color: '#e76f51' }));
    ok(await c.call('tween_frames', { layer: 'fox', startFrame: 1, endFrame: 6, from: { dy: 6 }, to: { dy: -6 }, easing: 'linear' }));
    ok(await c.call('layer_effect', { effect: 'outline', layer: 'all', targetLayer: 'sticker', size: 5, color: '#ffffff', allFrames: true }));

    const webpPath = join(dir, 'sample.webp');
    const apngPath = join(dir, 'sample.png');
    const gifPath = join(dir, 'sample.gif');
    ok(await c.call('save_animation', { path: webpPath, loops: 4, quality: 90 }));
    ok(await c.call('save_animation', { path: apngPath, loops: 4 }));
    ok(await c.call('save_animation', { path: gifPath, width: 64, stride: 2 }));

    assert.ok(statSync(webpPath).size <= 650 * 1024);
    const meta = readWebP(readFileSync(webpPath));
    assert.deepEqual([meta.width, meta.height, meta.frames.length, meta.loops, meta.alpha], [96, 96, 6, 4, true]);
    const apng = readAPNG(readFileSync(apngPath));
    assert.deepEqual([apng.width, apng.height, apng.frames.length, apng.actl.plays], [96, 96, 6, 4]);
    const gif = decodeGIF(readFileSync(gifPath));
    assert.equal(gif.width, 64);
    assert.equal(gif.frames.length, 3);
  } finally {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
