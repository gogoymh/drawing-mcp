import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './client.js';

test('new_canvas asks the user for size and subject via elicitation', async () => {
  let asked;
  const c = await connect({
    capabilities: { elicitation: {} },
    onRequest: (m) => { asked = m; return { action: 'accept', content: { width: 64, height: 48, subject: 'a red apple' } }; },
  });
  try {
    const r = await c.call('new_canvas');
    assert.ok(!r.isError, r.content[0].text);
    assert.equal(asked.method, 'elicitation/create');
    assert.deepEqual(Object.keys(asked.params.requestedSchema.properties).sort(), ['height', 'subject', 'width']);
    const palette = JSON.parse((await c.call('get_palette')).content[0].text);
    assert.deepEqual(palette.current.canvas, { width: 64, height: 48 });
    assert.equal(palette.current.subject, 'a red apple');
    assert.deepEqual(await c.pixel(63, 47), [0, 0, 0, 0]); // blank RGBA, transparent
    assert.ok((await c.call('get_pixel', { x: 64, y: 0 })).isError); // exactly 64 wide
  } finally { c.close(); }
});

test('declining the form creates no canvas', async () => {
  const c = await connect({ capabilities: { elicitation: {} }, onRequest: () => ({ action: 'decline' }) });
  try {
    assert.ok((await c.call('new_canvas')).isError);
    assert.ok((await c.call('get_pixel', { x: 0, y: 0 })).isError);
  } finally { c.close(); }
});

test('without elicitation support the agent is told to ask the user', async () => {
  const c = await connect();
  try {
    const r = await c.call('new_canvas');
    assert.ok(r.isError);
    assert.match(r.content[0].text, /Ask the user/);
    assert.ok(!(await c.call('new_canvas', { width: 10, height: 20, subject: 'cat' })).isError);
    assert.deepEqual(await c.pixel(9, 19), [0, 0, 0, 0]);
  } finally { c.close(); }
});
