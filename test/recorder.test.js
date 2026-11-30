import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

test('DRAWING_MCP_RECORD writes a PNG frame per drawing step and a call log', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-rec-'));
  const c = await connect({ env: { DRAWING_MCP_RECORD: dir } });
  try {
    await c.call('new_canvas', { width: 40, height: 30, subject: 'test', background: 'white' });
    await c.call('select_color', { color: 'red' });
    await c.call('stroke', { strokes: [[[2, 2], [30, 2]], [[2, 10], [30, 10]], [[2, 20], [30, 20]]] }); // 3 frames
    await c.call('draw_gradient', { from: '#ff0000', to: '#ff8800', shape: 'ellipse', cx: 20, cy: 15, rx: 5, ry: 5 });
    await c.call('view_canvas', {}); // logged, no frame
    await c.call('fill', { x: 999, y: 999 }); // fails: logged, no frame
    await c.call('undo');
    const frames = readdirSync(join(dir, 'frames')).sort();
    assert.deepEqual(frames, ['00001.png', '00002.png', '00003.png', '00004.png', '00005.png', '00006.png']);
    const first = decodePNG(readFileSync(join(dir, 'frames', frames[0])));
    assert.equal(first.width, 40);
    assert.deepEqual([...first.data.subarray(0, 4)], [255, 255, 255, 255]); // blank canvas comes first
    const second = decodePNG(readFileSync(join(dir, 'frames', frames[1])));
    assert.notDeepEqual([...second.data], [...first.data]); // first stroke shows up alone
    const calls = readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(calls.map((e) => e.tool), ['new_canvas', 'select_color', 'stroke', 'draw_gradient', 'view_canvas', 'fill', 'undo']);
    assert.equal(calls[2].frame, 4);
    assert.equal(calls[2].args.strokes.length, 3);
    assert.equal(calls[5].ok, false);
    assert.ok(calls.every((e) => typeof e.t === 'number' && typeof e.ms === 'number'));
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});
