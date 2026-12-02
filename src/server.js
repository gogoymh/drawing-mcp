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
    `You are painting in a Procreate-style paint app through the drawing-mcp tools.${known ? ` Given: ${known}.` : ''}`,
    '1. Call new_canvas (or load_image to start from an existing PNG). Leave width, height or subject out to ask the user.',
    '2. Build a cohesive palette first with manage_palette (e.g. action="harmony", scheme="shading" for warm highlights + cool shadows saved as custom swatches) or sample colors with pick_color (eyedropper). Colors also accept hsl()/hsla() and custom swatch names.',
    '3. Organize in layers (add_layer, move_layer, duplicate_layer): sky/backdrop with draw_gradient, organic silhouettes and linework painted directly with brushes via stroke (never rigid clipart shapes!), ColorDrop coloring under lineart with fill(referenceLayer="lineart", expand=2), shading on clipToBelow=true / blendMode="multiply"|"color_burn"|"soft_light" or alphaLock=true layers, highlights on blendMode="screen"|"add"|"color_dodge", and multilingual Unicode text with draw_text.',
    `4. Paint expressively like an artist: pass Apple Pencil-style [x, y, pressure] points, smooth=true, closed=true, or curve="cubic"|"quadratic" to stroke; use set_symmetry ("vertical", "horizontal", "quadrant", "radial") for symmetrical subjects; confine washes with set_selection; and group steps into batch. Available brushes: ${Object.keys(BRUSHES).join(', ')}.`,
    '5. Polish with layer_effect ("outline"|"shadow"|"glow"), adjust_layer (HSL, contrast, temperature, Gaussian blur, paper noise) and transform_canvas (flip horizontally to check proportions, crop, resize).',
    '5b. Illustration quality bar: flat fills alone look cheap. Give every shape (a) lineart, (b) hard-edged cel shadow from one light direction on a clipToBelow layer, (c) highlights, and (d) a background with depth. Build hair as overlapping tapered clumps with tips, not one blob. Do not shade large canvases with airbrush (it leaves grain); use shapes, soft brushes, or adjust_layer blur on clipped layers. Never lighten or desaturate a warm shadow layer with adjust_layer: it turns grey.',
    '5c. Japanese anime film look (cel animation): character = flat base + exactly one hard shadow tone per material, no gradients except in eyes; shadows hue-shifted, not darkened (skin #e5cdab / shadow #bb8d73, white shirt shadow light blue-grey #c7d2e2, near-black hair #484445 with grey-beige #a09186 streak highlights). Lineart is thin (2-3 px) and coloured, never pure black: run layer_effect outline with targetLayer = a new layer placed just under each part (skin #6b4535, clothes #4f4a45, hair #231f20), then hand-draw interior lines (collar, folds, ear, neck). Eyes: thick dark upper lid line with a few outer lashes, thin crease above, iris dark at the top fading light at the bottom, dark ring, pupil, one tall and one small white highlight, sparse lower lash; nose is only a small shadow shape and two nostril dots; mouth is a short line with a sliver of teeth. Background is painted, not lined: deep saturated sky gradient and draw_scatter kind "cloud" for cumulus (bright crown, blue-shaded flat base).',
    '5d. Copying a reference image: look at it and draw it; never extract it. Call new_canvas at the reference size. Read positions off the reference with view_canvas compare=<reference> grid=50 (both halves share the same rulers), and crop + scale=2 for faces and hands; while your canvas is still empty add referenceOnly=true so the reference fills the view. Block each part as a flat polygon on its own layer at the coordinates you read (draw_gradient shape="polygon" smooth=true color=...; give a vertex twice in a row where the outline turns sharply: hair tips, collar points, where a shape is cut by the canvas edge), outline the parts with layer_effect, then hand-draw interior lines (eyes, folds, hair strands) as strokes. A part with hard corners can also be drawn the Illustrator way: stroke its closed outline on a line layer (straight segments keep every corner sharp), then pour the colour on a layer below with fill(x, y inside the shape, referenceLayer=<line layer>, expand=2, closeGaps=3); if the reply says the paint reached all four canvas edges, the outline has a gap. Round outlines such as iris rings come from stroke shape="ellipse". A cloud in the reference is draw_scatter kind="cloud" shape="polygon" with the outline you see, not a stock dome. After each part, compare the same crop again and fix what drifts. Judge colour on a small crop (scale 8), not on the whole picture: surrounding colours fool the eye.',
    '5e. Line-driven TV anime and backlit scenes: block each part as a flat polygon on its own layer (hair, skin, clothes, the other character), outline every part with layer_effect onto a line layer just below it (replace=true when you run it again after changing the part), and pass except=[the hair layer] when outlining bangs so hair meeting hair gets no line. A lock, tuft or fur spike added to a part that is already painted takes join=true with its outline, so it grows out of the shape instead of being ringed. Draw hair locks as stroke brush "ink" with taper 0, pressure 1 at the root to 0.1 at the tip and outline "#221e1c". Interior lines (eyes, folds, collar, collarbones) go on one top line layer in a near-black warm colour. Backlight: keep figures in muted mid-tones, add one bright rim band along the top edges of shoulders and arms, blur the window background, and finish with a faint screen-blend light pool for haze.',
    '6. Zoom into faces, hands and fine linework with set_zoom (by {x,y,width,height} or {center,factor}, pan with {dx,dy}, zoom out with {reset:true}) so you see a magnified PNG and keep painting accurately; inspect with view_canvas (respects active zoom, or pass full=true / crop, grid, guides), fix mistakes with erase, undo or redo, then export with save_canvas (PNG), save_svg (scalable layered vector SVG), and save_timelapse (GIF) if requested. The server also attaches a check image after every few painting steps: when it does, list what looks wrong and fix it before painting on.',
    '7. When a reply notes unread preview comments, call get_feedback, fix each spot, and call resolve_feedback.',
  ].join('\n');
}

function animatePrompt({ subject, width, height, frames, fps } = {}) {
  const known = [width && height && `${width}x${height}`, frames && `${frames} frames`, fps && `${fps} fps`, subject && `subject "${subject}"`].filter(Boolean).join(', ');
  return [
    `You are animating in drawing-mcp.${known ? ` Given: ${known}.` : ''}`,
    '1. Call new_animation with width, height, frames and fps (e.g. 360x360, 24 frames at 12 fps for transparent animated stickers; 1080x1920 or 1440x2560 at 24 fps for vertical Reels/Shorts).',
    '2. Set up consistent custom color swatches with manage_palette, then paint frame 1 organically with brushes on separate static layers (backdrop, props) and moving layers (body, arms, particles, text). Use set_symmetry, [x, y, pressure] strokes, closed=true + fill, and batch calls.',
    '3. For smooth motion or seamless loops without per-frame boilerplate, call tween_frames (e.g. easing="ping_pong" or "sine" with seamless=true, or wrap=true for drifting snow/bubbles). For custom frame-by-frame poses, advance with next_frame(clearLayers=[...]) and transform_layer(fromFrame=1, ...).',
    '4. Add sticker halos with layer_effect(effect="outline", layer="all", targetLayer="sticker") if making transparent stickers.',
    '5. Inspect motion continuity with view_canvas(sheet=true) or view_canvas(onionSkin=true).',
    '6. Export with save_animation (.webp for transparent stickers, .png for looping APNG), save_svg (animated=true for vector web animations), or save_video (.mp4, with optional audio path for narration/BGM).',
  ].join('\n');
}

export function startServer({ input = process.stdin, output = process.stdout, log = (m) => process.stderr.write(`[drawing-mcp] ${m}\n`) } = {}) {
  const send = (msg) => output.write(JSON.stringify(msg) + '\n');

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
  });
  if (!previewOff && Number(process.env.DRAWING_MCP_PREVIEW_PORT) > 0) {
    board.preview().then((url) => { board.previewUrl = url; }, () => {});
  }

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    switch (method) {
      case 'initialize': {
        const v = SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
        log(`initialize from ${params.clientInfo?.name ?? 'unknown client'} (protocol ${v})`);
        return { protocolVersion: v, capabilities: { tools: {}, prompts: {} }, serverInfo: SERVER_INFO,
          instructions: 'A Procreate-style brush-first paint app with layered RGBA/vector canvases and frame-by-frame animation. Start with new_canvas, new_animation or load_image. Build reusable color palettes & shading harmonies with manage_palette and sample colors with pick_color (HSL/HSLA supported). Paint organically with 26 brushes, Apple Pencil-style [x, y, pressure] strokes, smooth/closed Catmull-Rom & Bezier curves, set_symmetry Drawing Assist, set_selection masks, draw_gradient, reference-layer fill (ColorDrop), 17 blend modes, alphaLock, clipToBelow, move_layer, duplicate_layer, adjust_layer (HSL/blur/noise), layer_effect, global Unicode draw_text, transform_canvas, undo/redo, batch, and tween_frames. Zoom in to paint and inspect details visually with set_zoom, inspect with view_canvas (crop, full, grid, guides, onionSkin, sheet) and export PNG (save_canvas), scalable vector/animated SVG (save_svg), WebP/APNG (save_animation), MP4 (save_video), or timelapse GIF (save_timelapse).' };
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
    if (msg.method === undefined) return; // a response: this server never sends requests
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
