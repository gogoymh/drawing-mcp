import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DrawingBoard } from '../src/tools.js';

const W = 1440, H = 2560, FRAMES = 120, LIMIT = 256 * 1024 * 1024;
const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r.content[0].text; };

/** Pixel bytes the board holds for frames, their undo steps and the timelapse, each buffer counted once. */
function pixelBytes(board) {
  const seen = new Set();
  let n = 0;
  const add = (v) => { const key = v.buffer && v.byteLength === v.buffer.byteLength ? v.buffer : v; if (v && !seen.has(key)) { seen.add(key); n += v.byteLength; } };
  const canvas = (c) => {
    for (const l of c.layers) add(l.data ?? l.z);
    for (const h of c.history) for (const l of h.layers) add(l.data ?? l.z);
  };
  const { frames, blank } = board.animation;
  canvas(blank);
  for (const f of frames) if (f) canvas(f);
  for (const f of board.recorder.frames) add(f.z);
  return n;
}

test('a 1440x2560 animation of 120 frames keeps frame and timelapse pixels under 256 MB', async () => {
  const board = new DrawingBoard();
  ok(await board.call('new_animation', { width: W, height: H, frames: FRAMES, fps: 24, background: '#0b1b3a' }));
  ok(await board.call('add_layer', { name: 'sea' }));
  ok(await board.call('draw_gradient', { from: 'rgba(40, 120, 200, 0.5)', to: 'rgba(40, 120, 200, 0.5)', shape: 'rectangle', x: 0, y: H / 2, width: W, height: H / 2 }));
  ok(await board.call('add_layer', { name: 'fish' }));
  await board.call('select_brush', { brush: 'brush', size: 60 });
  let peak = 0;
  for (let f = 1; f <= FRAMES; f++) {
    if (f > 1) ok(await board.call('select_frame', { frame: f, copyFrom: 1 }));
    ok(await board.call('select_layer', { layer: 'fish' }));
    if (f > 1) ok(await board.call('erase', { all: true }));
    const x = 100 + (f / FRAMES) * (W - 200), y = H * 0.4 + Math.sin(f / 6) * 300;
    const fishCol = `rgb(${(f * 2) % 255}, 180, 120)`;
    await board.call('select_color', { color: fishCol });
    ok(await board.call('draw_gradient', { from: fishCol, to: fishCol, opacity: 0.9, shape: 'ellipse', cx: x, cy: y, rx: 160, ry: 90 }));
    ok(await board.call('stroke', { strokes: [[[x - 160, y], [x - 300, y - 80]], [[x - 160, y], [x - 300, y + 80]]] }));
    if (f % 10 === 0) peak = Math.max(peak, pixelBytes(board));
  }
  const end = pixelBytes(board);
  peak = Math.max(peak, end);
  const frame = 2 * board.animation.blank.width * board.animation.blank.height;
  console.log(`pixel memory: ${(end / 1048576).toFixed(1)} MB at the end, ${(peak / 1048576).toFixed(1)} MB peak; raw frames would be ${(FRAMES * 3 * frame * 2 / 1048576).toFixed(0)} MB`);
  assert.ok(peak <= LIMIT, `peak ${(peak / 1048576).toFixed(1)} MB`);
  // Packed frames still read back: frame 60 has its fish where it was drawn.
  const c = board.animation.frames[59].composite(), x = Math.round(100 + 0.5 * (W - 200)), y = Math.round(H * 0.4 + Math.sin(10) * 300);
  const i = (y * W + x) * 4, fish = [...c.subarray(i, i + 4)];
  assert.ok(Math.abs(fish[0] - 120) < 16 && Math.abs(fish[1] - 180) < 24, `fish color ${fish}`); // 'brush' paints at 0.9 over the sea
  assert.match(ok(await board.call('select_frame', { frame: 60 })), /frame 60\/120/);
  assert.deepEqual(JSON.parse(ok(await board.call('get_pixel', { x, y }))), fish, 'the unpacked frame shows the same pixel');
  const tail = { x: x - 250, y: y - 45 }, before = JSON.parse(ok(await board.call('get_pixel', tail)));
  ok(await board.call('undo'));
  assert.notDeepEqual(JSON.parse(ok(await board.call('get_pixel', tail))), before, 'undo still works after unpacking');
});
