// Tiny MCP stdio client for tests: spawns the real server process.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { after } from 'node:test';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));

// A test that throws before close() would leave its server alive, and the open pipe keeps the test file
// from ever exiting. Kill every server this file started once its tests end, so a failure fails fast.
const live = new Set();
after(() => { for (const p of live) p.kill(); live.clear(); });

export async function connect({ capabilities = {}, onRequest, env } = {}) {
  const proc = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  live.add(proc);
  proc.on('exit', () => live.delete(proc));
  const pending = new Map();
  let id = 0;
  const send = (m) => proc.stdin.write(JSON.stringify(m) + '\n');
  createInterface({ input: proc.stdout }).on('line', async (line) => {
    const msg = JSON.parse(line);
    if (msg.method && msg.id !== undefined) { // server -> client request
      const result = await onRequest?.(msg);
      send({ jsonrpc: '2.0', id: msg.id, result: result ?? {} });
    } else if (pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const rpc = (method, params) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); send({ jsonrpc: '2.0', id: i, method, params }); });
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: 'test', version: '0' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
  const pixel = async (x, y, layer) => JSON.parse((await call('get_pixel', { x, y, ...(layer != null && { layer }) })).content[0].text);
  return { rpc, call, pixel, init, close: () => proc.kill() };
}

/**
 * A server with the live preview forced on (whatever DRAWING_MCP_PREVIEW says outside) and a new canvas.
 * Throws, with the server closed, when new_canvas returns no preview URL.
 */
export async function connectPreview(canvas) {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '1' } });
  try {
    const text = (await c.call('new_canvas', canvas)).content?.[0]?.text ?? '';
    const url = text.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    if (!url) throw new Error(`new_canvas returned no preview URL: ${text}`);
    return { c, url };
  } catch (err) {
    c.close();
    throw err;
  }
}
