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

const PROMPTS = [
  {
    name: 'draw',
    title: 'Draw a picture',
    description: 'Ask for the canvas size and subject, then paint it with layers, gradients, curves and brushes.',
    arguments: [
      { name: 'subject', description: 'What to draw', required: false },
      { name: 'width', description: 'Canvas width in px', required: false },
      { name: 'height', description: 'Canvas height in px', required: false },
    ],
  },
  {
    name: 'animate',
    title: 'Animate a loop or video',
    description: 'Create a frame-by-frame animation, emoticon sticker or vertical video reel with layered motion and tweening.',
    arguments: [
      { name: 'subject', description: 'What to animate', required: false },
      { name: 'width', description: 'Frame width in px', required: false },
      { name: 'height', description: 'Frame height in px', required: false },
      { name: 'frames', description: 'Frame count (e.g. 24)', required: false },
      { name: 'fps', description: 'Frames per second (e.g. 12 or 24)', required: false },
    ],
  },
];

function drawPrompt({ subject, width, height } = {}) {
  const known = [width && height && `canvas ${width}x${height}`, subject && `subject "${subject}"`].filter(Boolean).join(', ');
  return [
    `You are painting in a paint app through the drawing-mcp tools.${known ? ` Given: ${known}.` : ''}`,
    '1. Call new_canvas (or load_image to start from an existing PNG). Leave width, height or subject out to ask the user.',
    '2. Organize in layers (add_layer): sky/backdrop with draw_gradient, main silhouettes with draw_shape (supports angle, rounded_rectangle, arc, and smooth=true closed polygons), shading on clipToBelow=true / blendMode="multiply" or alphaLock=true layers, highlights on blendMode="screen"|"add" layers, and text with draw_text.',
    `3. Save round-trips: pass inline brush, size, color and layer directly to stroke / draw_shape / fill, pass smooth=true or curve="cubic"|"quadratic" to stroke for clean curves, and group multi-step sequences into one batch call. Available brushes: ${Object.keys(BRUSHES).join(', ')}.`,
    '4. Use layer_effect (effect="outline"|"shadow"|"glow") for sticker borders, cast shadows or outer halos.',
    '5. Call view_canvas after key stages (use crop and grid=true on large canvases to check pixel coordinates), fix mistakes with erase or undo, then save_canvas (and save_timelapse if requested).',
    '6. When a reply notes unread preview comments, call get_feedback, fix each spot, and call resolve_feedback.',
  ].join('\n');
}

function animatePrompt({ subject, width, height, frames, fps } = {}) {
  const known = [width && height && `${width}x${height}`, frames && `${frames} frames`, fps && `${fps} fps`, subject && `subject "${subject}"`].filter(Boolean).join(', ');
  return [
    `You are animating in drawing-mcp.${known ? ` Given: ${known}.` : ''}`,
    '1. Call new_animation with width, height, frames and fps (e.g. 360x360, 24 frames at 12 fps for KakaoTalk emoticons; 1080x1920 or 1440x2560 at 24 fps for Reels/Shorts).',
    '2. Paint frame 1 with separate static layers (backdrop, props) and moving layers (body, arms, particles, text). Use batch and inline brush/color/layer options to keep tool calls low.',
    '3. For smooth motion or seamless loops without per-frame boilerplate, call tween_frames (e.g. easing="ping_pong" or "sine" with seamless=true, or wrap=true for drifting snow/bubbles). For custom frame-by-frame poses, advance with next_frame(clearLayers=[...]) and transform_layer(fromFrame=1, ...).',
    '4. Add sticker halos with layer_effect(effect="outline", layer="all", targetLayer="sticker") if making transparent stickers.',
    '5. Inspect motion continuity with view_canvas(sheet=true) or view_canvas(onionSkin=true).',
    '6. Export with save_animation (.webp for transparent stickers, .png for looping APNG) or save_video (.mp4, with optional audio path for narration/BGM).',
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
  if (!previewOff && Number(process.env.DRAWING_MCP_PREVIEW_PORT) > 0) {
    board.preview().then((url) => { board.previewUrl = url; }, () => {});
  }

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    switch (method) {
      case 'initialize': {
        clientCaps = params.capabilities || {};
        const v = SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
        log(`initialize from ${params.clientInfo?.name ?? 'unknown client'} (protocol ${v}, elicitation ${clientCaps.elicitation ? 'yes' : 'no'})`);
        return { protocolVersion: v, capabilities: { tools: {}, prompts: {} }, serverInfo: SERVER_INFO,
          instructions: 'A paint app with a layered RGBA canvas and frame-by-frame animation. Start with new_canvas, new_animation or load_image. Save round-trips with batch and inline brush/color/layer args on stroke, draw_shape and fill. Paint gradients with draw_gradient, shade cleanly with blendMode ("multiply", "screen", "overlay", "add"), alphaLock and clipToBelow on layers, draw splines/Bezier curves with smooth or curve on stroke, add sticker borders or shadows with layer_effect, render Korean/ASCII text with draw_text, tween animation frames with tween_frames, and inspect details/motion with view_canvas (crop, grid, onionSkin, sheet).' };
      }
      case 'ping': return {};
      case 'tools/list': return { tools: TOOLS };
      case 'tools/call': return board.call(params.name, params.arguments);
      case 'prompts/list': return { prompts: PROMPTS };
      case 'prompts/get': {
        const p = PROMPTS.find((item) => item.name === params.name);
        if (!p) throw Object.assign(new Error(`Unknown prompt ${params.name}`), { code: -32602 });
        const body = params.name === 'animate' ? animatePrompt(params.arguments) : drawPrompt(params.arguments);
        return { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: body } }] };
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
