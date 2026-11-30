import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

test('initialize and tools/list expose the paint tools', async () => {
  const c = await connect();
  try {
    assert.equal(c.init.result.serverInfo.name, 'drawing-mcp');
    assert.equal(c.init.result.protocolVersion, '2025-06-18');
    assert.ok(c.init.result.capabilities.tools);
    const { tools } = (await c.rpc('tools/list', {})).result;
    const names = tools.map((t) => t.name);
    for (const n of ['new_canvas', 'select_brush', 'select_color', 'stroke', 'fill', 'view_canvas', 'save_canvas', 'save_svg', 'undo', 'redo'])
      assert.ok(names.includes(n), `missing tool ${n}`);
    assert.ok(!names.includes('draw_shape'), 'draw_shape is intentionally excluded to enforce brush-first painting');
    for (const t of tools) assert.equal(t.inputSchema.type, 'object');
    const brushes = tools.find((t) => t.name === 'select_brush').inputSchema.properties.brush.enum;
    assert.ok(brushes.length >= 10, `expected many brush types, got ${brushes}`);
    const prompts = (await c.rpc('prompts/list', {})).result.prompts;
    assert.equal(prompts[0].name, 'draw');
    assert.equal((await c.rpc('nope/method', {})).error.code, -32601);
  } finally { c.close(); }
});
