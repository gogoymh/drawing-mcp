// Tiny MCP stdio client for tests: spawns the real server process.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));

export async function connect({ capabilities = {}, onRequest, env } = {}) {
  const proc = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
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
