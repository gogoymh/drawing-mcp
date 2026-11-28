#!/usr/bin/env node
// Drawing MCP server: newline-delimited JSON-RPC 2.0 over stdio, no dependencies.
// stdout carries protocol messages only; logs go to stderr.
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TOOLS, DrawingBoard } from './tools.js';
import { startPreview } from './preview.js';
import { BRUSHES } from './canvas.js';
import { Recorder } from './recorder.js';

const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'drawing-mcp', title: 'Drawing MCP', version: '0.1.0' };

const PROMPTS = [{
  name: 'draw',
  title: 'Draw a picture',
  description: 'Ask for the canvas size and subject, then paint it with the brushes and palette.',
  arguments: [
    { name: 'subject', description: 'What to draw', required: false },
    { name: 'width', description: 'Canvas width in px', required: false },
    { name: 'height', description: 'Canvas height in px', required: false },
  ],
}];

function drawPrompt({ subject, width, height } = {}) {
  const known = [width && height && `canvas ${width}x${height}`, subject && `subject "${subject}"`].filter(Boolean).join(', ');
  return [
    `You are painting in a paint app through the drawing-mcp tools.${known ? ` Given: ${known}.` : ''}`,
    '1. Call new_canvas. Pass width, height and subject if you know them; otherwise leave them out and the user is asked.',
    '2. Plan the picture in layers: background, big shapes, details, highlights. Give each its own layer with add_layer, so a mistake is fixed by erasing, hiding (set_layer) or deleting that layer instead of undoing.',
    `3. For each layer pick a brush with select_brush (${Object.keys(BRUSHES).join(', ')}) and a color with select_color, then paint with draw_shape, stroke and fill.`,
    '4. Call view_canvas after each layer, compare with the subject, and fix mistakes: erase removes a path, a shape or a whole layer without changing your brush; undo steps back.',
    '5. When it looks right, save_canvas to a .png file and report the path. new_canvas returns a live preview link: share it with the user at the start. save_timelapse saves the whole process as a GIF.',
    '6. The user can click or drag on the preview to leave comments. When a reply says there are new comments, call get_feedback, fix each spot, then resolve_feedback with a short reply. The user sees a before/after crop of each spot and can reopen it with a one-line reason; a reopened comment comes back in get_feedback with every earlier reply and reason, so try something different from what was rejected.',
  ].join('\n');
}

export function startServer({ input = process.stdin, output = process.stdout, log = (m) => process.stderr.write(`[drawing-mcp] ${m}\n`) } = {}) {
  let clientCaps = {};
  let nextId = 1;
  const pending = new Map();
  const send = (msg) => output.write(JSON.stringify(msg) + '\n');

  /** Send a request to the client and wait for its response. */
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = `srv-${nextId++}`;
    pending.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });

  // Live preview page, started on the first new_canvas. DRAWING_MCP_PREVIEW=0 turns it off; DRAWING_MCP_PREVIEW_PORT pins the port.
  let preview = null;
  const previewOff = ['0', 'false', 'off'].includes(String(process.env.DRAWING_MCP_PREVIEW ?? '').toLowerCase());
  const board = new DrawingBoard({
    log,
    recorder: new Recorder({ dir: process.env.DRAWING_MCP_RECORD, log }),
    preview: previewOff ? undefined : async () => {
      preview ??= startPreview({ board, log, port: Number(process.env.DRAWING_MCP_PREVIEW_PORT) || 0 }).catch((err) => { preview = null; throw err; });
      return (await preview).url;
    },
    onChange: () => { preview?.then((p) => p.notify(), () => {}); },
    onFeedback: () => { preview?.then((p) => p.notifyFeedback(), () => {}); },
    elicit: async (message, requestedSchema) => {
      if (!clientCaps.elicitation) return null; // client has no form UI: the agent must ask the user
      log('asking the user for canvas setup via elicitation');
      return request('elicitation/create', { message, requestedSchema });
    },
  });

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    switch (method) {
      case 'initialize': {
        clientCaps = params.capabilities || {};
        const v = SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
        log(`initialize from ${params.clientInfo?.name ?? 'unknown client'} (protocol ${v}, elicitation ${clientCaps.elicitation ? 'yes' : 'no'})`);
        return { protocolVersion: v, capabilities: { tools: {}, prompts: {} }, serverInfo: SERVER_INFO,
          instructions: 'A paint app with a layered RGBA canvas. Start with new_canvas, choose a brush and color, paint on layers (add_layer, select_layer, set_layer, merge_layers), erase mistakes with erase, and check with view_canvas. new_canvas returns a live preview link for the user; the user can mark spots on it with comments, read them with get_feedback and close them with resolve_feedback.' };
      }
      case 'ping': return {};
      case 'tools/list': return { tools: TOOLS };
      case 'tools/call': return board.call(params.name, params.arguments);
      case 'prompts/list': return { prompts: PROMPTS };
      case 'prompts/get': {
        if (params.name !== 'draw') throw Object.assign(new Error(`Unknown prompt ${params.name}`), { code: -32602 });
        return { description: PROMPTS[0].description, messages: [{ role: 'user', content: { type: 'text', text: drawPrompt(params.arguments) } }] };
      }
      default:
        if (id === undefined) return undefined; // unknown notification
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  }

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch {
      log('received invalid JSON');
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    if (msg.method === undefined && msg.id !== undefined) { // response to our request
      const p = pending.get(msg.id);
      if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
      return;
    }
    try {
      const result = await handle(msg);
      if (msg.id !== undefined && msg.id !== null) send({ jsonrpc: '2.0', id: msg.id, result });
    } catch (err) {
      log(`${msg.method} failed: ${err.message}`);
      if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: err.code ?? -32603, message: err.message } });
    }
  });
  rl.on('close', () => {
    log('stdin closed, exiting');
    preview?.then((p) => p.close(), () => {});
  });
  log('ready on stdio');
  return { board };
}

const isMain = (() => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) startServer();
