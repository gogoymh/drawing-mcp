import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

test('new_canvas never asks the user, even when the client could show a form', async () => {
  let asked = 0;
  const c = await connect({ capabilities: { elicitation: {} }, onRequest: () => { asked++; return { action: 'cancel' }; } });
  try {
    const r = await c.call('new_canvas', { width: 64, height: 48 }); // no subject
    assert.ok(!r.isError, r.content[0].text);
    assert.equal(asked, 0, 'no elicitation request was sent');
    assert.deepEqual(await c.pixel(63, 47), [0, 0, 0, 0]);
    assert.ok((await c.call('get_pixel', { x: 64, y: 0 })).isError, 'exactly 64 wide');
  } finally { c.close(); }
});

test('new_canvas without a size starts a 512 square, or a square of the one side given', async () => {
  const c = await connect();
  try {
    assert.ok(!(await c.call('new_canvas')).isError);
    assert.deepEqual(JSON.parse((await c.call('get_palette')).content[0].text).current.canvas, { width: 512, height: 512 });
    assert.ok(!(await c.call('new_canvas', { width: 100, subject: 'cat' })).isError);
    assert.deepEqual(JSON.parse((await c.call('get_palette')).content[0].text).current.canvas, { width: 100, height: 100 });
  } finally { c.close(); }
});
