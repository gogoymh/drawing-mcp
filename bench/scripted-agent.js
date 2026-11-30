#!/usr/bin/env node
// Deterministic stand-in agent: reads the MCP config, starts the server and paints a landscape through real tool calls.
// It checks the benchmark pipeline end to end without an LLM.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const config = JSON.parse(readFileSync(arg('--mcp-config'), 'utf8')).mcpServers.drawing;
const prompt = arg('--prompt') || '';
const size = (prompt.match(/width (\d+), height (\d+)/) || [0, 256, 256]).slice(1).map(Number);
const subject = (prompt.match(/"([^"]+)"/) || [0, 'a landscape'])[1];
const outPng = (prompt.match(/save_canvas with path "([^"]+)"/) || [])[1];

const server = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map();
let id = 0;
createInterface({ input: server.stdout }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const rpc = (method, params) => new Promise((resolve) => { pending.set(++id, resolve); server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, args = {}) => {
  const r = (await rpc('tools/call', { name, arguments: args })).result;
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return r;
};

const [W, H] = size, s = Math.min(W, H) / 256;
const hue = [...subject].reduce((a, c) => a + c.charCodeAt(0), 0) % 3; // vary the sky a little per query
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'scripted-agent', version: '1' } });
await call('new_canvas', { width: W, height: H, subject, background: ['sky', '#ffb36b', '#9fd3ff'][hue] });
await call('draw_gradient', { type: 'linear', from: '#5cb85c', to: '#449d44', x0: 0, y0: H * 0.65, x1: 0, y1: H, shape: 'rectangle', x: 0, y: H * 0.65, width: W, height: H * 0.35 });
await call('select_color', { color: 'yellow' });
await call('select_brush', { brush: 'pen', size: 44 * s });
await call('stroke', { points: [[W * 0.8, H * 0.2]] });
await call('select_brush', { brush: 'pen', size: 3 * s });
await call('stroke', { strokes: Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * 2 * Math.PI;
  return [[W * 0.8 + Math.cos(a) * 28 * s, H * 0.2 + Math.sin(a) * 28 * s], [W * 0.8 + Math.cos(a) * 38 * s, H * 0.2 + Math.sin(a) * 38 * s]];
}) });
await call('select_color', { color: 'brown' });
await call('select_brush', { brush: 'pen', size: 12 * s });
await call('stroke', { points: [[W * 0.2 + 6 * s, H * 0.48], [W * 0.2 + 6 * s, H * 0.66]] });
await call('select_color', { color: 'green' });
await call('select_brush', { brush: 'brush', size: 54 * s, hardness: 0.7 });
await call('stroke', { points: [[W * 0.2 - 4 * s, H * 0.42], [W * 0.2 + 16 * s, H * 0.42]] });
await call('select_color', { color: 'white' });
await call('select_brush', { brush: 'brush', size: 14 * s });
await call('stroke', { strokes: [[[W * 0.35, H * 0.18], [W * 0.5, H * 0.16], [W * 0.6, H * 0.19]], [[W * 0.4, H * 0.24], [W * 0.55, H * 0.23]]] });
await call('view_canvas');
await call('select_color', { color: 'red' });
await call('select_brush', { brush: 'crayon', size: 5 * s });
await call('stroke', { strokes: [[[W * 0.5, H * 0.8]], [[W * 0.6, H * 0.85]], [[W * 0.7, H * 0.78]]] });
if (outPng) await call('save_canvas', { path: outPng });
process.stdout.write(`Painted "${subject}" as a sunny landscape.\n`);
server.stdin.end();
