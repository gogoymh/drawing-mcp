// MCP tool definitions and handlers for the drawing board.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Canvas, BRUSHES, PALETTE, MAX_SIDE, parseColor } from './canvas.js';
import { encodePNG } from './png.js';
import { Recorder } from './recorder.js';

const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] in pixels, origin top-left' };
const points = { type: 'array', items: point };

export const TOOLS = [
  {
    name: 'new_canvas',
    description: 'Start a drawing: create an empty RGBA canvas. Leave width, height or subject out to ask the user for them (the client shows a form). Call this first.',
    inputSchema: {
      type: 'object',
      properties: {
        width: { type: 'integer', minimum: 1, maximum: MAX_SIDE, description: 'Canvas width in pixels' },
        height: { type: 'integer', minimum: 1, maximum: MAX_SIDE, description: 'Canvas height in pixels' },
        subject: { type: 'string', description: 'What the user wants drawn' },
        background: { description: 'Background color (default transparent)', type: 'string' },
      },
    },
  },
  {
    name: 'get_palette',
    description: 'List the brushes and palette colors of the paint app, plus the current canvas, brush and color.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'select_brush',
    description: `Pick a brush from the paint app: ${Object.entries(BRUSHES).map(([k, b]) => `${k} (${b.description})`).join(' ')} Optional size (diameter px), opacity (0-1), hardness (0-1) and angle override its defaults.`,
    inputSchema: {
      type: 'object',
      properties: {
        brush: { type: 'string', enum: Object.keys(BRUSHES) },
        size: { type: 'number', minimum: 1, maximum: 512 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        hardness: { type: 'number', minimum: 0, maximum: 1 },
        angle: { type: 'number', description: 'Nib angle in degrees for flat tips (calligraphy, highlighter)' },
      },
      required: ['brush'],
    },
  },
  {
    name: 'select_color',
    description: `Pick the paint color: a palette name (${Object.keys(PALETTE).join(', ')}), #rrggbb, #rrggbbaa, rgba(r,g,b,a) with a in 0-1, or [r,g,b,a] with a in 0-255.`,
    inputSchema: {
      type: 'object',
      properties: { color: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4 }] } },
      required: ['color'],
    },
  },
  {
    name: 'stroke',
    description: 'Drag the selected brush through the points with the selected color. One point makes a dot; many points make a line or curve. Pass several strokes at once to save calls.',
    inputSchema: {
      type: 'object',
      properties: {
        points: { ...points, description: 'Points of one stroke' },
        strokes: { type: 'array', items: points, description: 'Several strokes drawn in order' },
      },
    },
  },
  {
    name: 'draw_shape',
    description: 'Draw a rectangle, ellipse or polygon with the selected color. fill=true paints the inside; outline=true traces the edge with the selected brush.',
    inputSchema: {
      type: 'object',
      properties: {
        shape: { type: 'string', enum: ['rectangle', 'ellipse', 'polygon'] },
        x: { type: 'number', description: 'rectangle: left' }, y: { type: 'number', description: 'rectangle: top' },
        width: { type: 'number' }, height: { type: 'number' },
        cx: { type: 'number', description: 'ellipse: center x' }, cy: { type: 'number', description: 'ellipse: center y' },
        rx: { type: 'number' }, ry: { type: 'number' },
        points: { ...points, description: 'polygon vertices' },
        fill: { type: 'boolean', default: true },
        outline: { type: 'boolean', default: false },
      },
      required: ['shape'],
    },
  },
  {
    name: 'fill',
    description: 'Paint bucket: fill the connected area around (x, y) that has the same color (within tolerance 0-255) with the selected color. With the eraser selected it clears the area instead.',
    inputSchema: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' }, tolerance: { type: 'number', minimum: 0, maximum: 255, default: 0 } },
      required: ['x', 'y'],
    },
  },
  {
    name: 'get_pixel',
    description: 'Read the RGBA value of one pixel.',
    inputSchema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' } }, required: ['x', 'y'] },
  },
  {
    name: 'undo',
    description: 'Undo the last drawing action (up to 10 steps).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'view_canvas',
    description: 'Look at the canvas as a PNG image. scale (1-16) enlarges small canvases with crisp pixels; default picks one that makes it at least 256px.',
    inputSchema: { type: 'object', properties: { scale: { type: 'integer', minimum: 1, maximum: 16 } } },
  },
  {
    name: 'save_canvas',
    description: 'Save the canvas as a PNG file and return its absolute path.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Output file path, e.g. drawing.png' } }, required: ['path'] },
  },
  {
    name: 'save_timelapse',
    description: 'Save the whole drawing process, from the blank canvas to the last stroke, as an animated GIF and return its absolute path.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output file path, e.g. timelapse.gif' },
        duration: { type: 'number', minimum: 1, maximum: 60, description: 'Playback seconds before the finished picture holds (default 8)' },
      },
      required: ['path'],
    },
  },
];

const DRAWS = new Set(['new_canvas', 'stroke', 'draw_shape', 'fill', 'undo']);

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

/** One drawing session: a canvas plus the paint app's current brush and color. */
export class DrawingBoard {
  /**
   * @param {{ elicit?: (message: string, schema: object) => Promise<{action: string, content?: object} | null>, log?: (msg: string) => void }} opts
   */
  constructor({ elicit, log, recorder } = {}) {
    this.elicit = elicit;
    this.log = log || (() => {});
    this.recorder = recorder || new Recorder({ log: this.log });
    this.canvas = null;
    this.subject = '';
    this.selectBrush({ brush: 'pen' });
    this.color = [...PALETTE.black];
  }

  selectBrush({ brush, size, opacity, hardness, angle }) {
    const base = BRUSHES[brush];
    if (!base) throw new Error(`Unknown brush "${brush}". Choose one of: ${Object.keys(BRUSHES).join(', ')}`);
    this.brushName = brush;
    this.brush = { ...base, ...(size != null && { size: +size }), ...(opacity != null && { opacity: +opacity }), ...(hardness != null && { hardness: +hardness }), ...(angle != null && { angle: +angle }) };
    return this.brush;
  }

  requireCanvas() {
    if (!this.canvas) throw new Error('No canvas yet. Call new_canvas first.');
    return this.canvas;
  }

  status() {
    const c = this.canvas;
    return `${c ? `Canvas ${c.width}x${c.height}` : 'No canvas'}${this.subject ? ` · subject: "${this.subject}"` : ''} · brush: ${this.brushName} (size ${this.brush.size}, opacity ${this.brush.opacity}) · color: rgba(${this.color.join(', ')})`;
  }

  async call(name, args = {}) {
    const started = Date.now();
    try {
      const result = await this.dispatch(name, args || {});
      if (DRAWS.has(name) && !result.isError && name !== 'stroke') this.recorder.frame(this.canvas);
      this.log(`tool ${name} ok in ${Date.now() - started}ms`);
      this.recorder.call(name, args, !result.isError, Date.now() - started, result.isError ? result.content[0].text : undefined);
      return result;
    } catch (err) {
      this.log(`tool ${name} failed: ${err.message}`);
      this.recorder.call(name, args, false, Date.now() - started, err.message);
      return fail(err.message);
    }
  }

  async dispatch(name, a) {
    switch (name) {
      case 'new_canvas': return this.newCanvas(a);
      case 'get_palette':
        return text(JSON.stringify({
          brushes: Object.fromEntries(Object.entries(BRUSHES).map(([k, b]) => [k, { size: b.size, opacity: b.opacity, hardness: b.hardness, ...(b.tip && { tip: b.tip }), description: b.description }])),
          colors: PALETTE,
          current: { canvas: this.canvas && { width: this.canvas.width, height: this.canvas.height }, subject: this.subject, brush: this.brushName, ...this.brush, color: this.color },
        }, null, 1));
      case 'select_brush': this.selectBrush(a); return text(`Selected ${this.status()}`);
      case 'select_color': this.color = parseColor(a.color); return text(`Selected color rgba(${this.color.join(', ')})`);
      case 'stroke': {
        const c = this.requireCanvas();
        const list = a.strokes || (a.points ? [a.points] : null);
        if (!list || !list.length) throw new Error('Pass points (one stroke) or strokes (several)');
        c.snapshot();
        for (const s of list) { c.stroke(s, this.brush, this.color); this.recorder.frame(c); }
        return text(`Drew ${list.length} stroke(s) with ${this.brushName}.`);
      }
      case 'draw_shape': return this.drawShape(a);
      case 'fill': {
        const c = this.requireCanvas();
        c.snapshot();
        const n = c.floodFill(a.x, a.y, this.brush.erase ? [0, 0, 0, 0] : this.color, a.tolerance ?? 0);
        return text(`Filled ${n} pixel(s).`);
      }
      case 'get_pixel': return text(JSON.stringify(this.requireCanvas().getPixel(a.x, a.y)));
      case 'undo': return text(this.requireCanvas().undo() ? 'Undid the last action.' : 'Nothing to undo.');
      case 'view_canvas': {
        const c = this.requireCanvas();
        const scale = a.scale ?? Math.max(1, Math.min(16, Math.ceil(256 / Math.max(c.width, c.height))));
        const png = encodePNG(c.width * scale, c.height * scale, c.scaled(scale));
        return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: `${this.status()} · shown at ${scale}x` }] };
      }
      case 'save_canvas': {
        const c = this.requireCanvas();
        if (!a.path) throw new Error('path is required');
        const out = resolve(String(a.path));
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, encodePNG(c.width, c.height, c.data));
        return text(`Saved ${c.width}x${c.height} PNG to ${out}`);
      }
      case 'save_timelapse': {
        if (!a.path) throw new Error('path is required');
        const out = resolve(String(a.path));
        const gif = this.recorder.gif({ duration: (a.duration ?? 8) * 1000 });
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, gif);
        return text(`Saved a ${this.recorder.frames.length}-step timelapse GIF (${Math.round(gif.length / 1024)} KB) to ${out}`);
      }
      default: throw new Error(`Unknown tool "${name}"`);
    }
  }

  async newCanvas(a) {
    let { width, height, subject, background } = a;
    if ((width == null || height == null || !subject) && this.elicit) {
      const answer = await this.elicit('Set up the drawing board: how big is the canvas, and what should I draw?', {
        type: 'object',
        properties: {
          width: { type: 'integer', title: 'Width (px)', minimum: 1, maximum: MAX_SIDE, default: width ?? 512 },
          height: { type: 'integer', title: 'Height (px)', minimum: 1, maximum: MAX_SIDE, default: height ?? 512 },
          subject: { type: 'string', title: 'What to draw', default: subject ?? '' },
        },
        required: ['width', 'height', 'subject'],
      });
      if (answer) {
        if (answer.action !== 'accept') return fail(`The user ${answer.action === 'decline' ? 'declined' : 'cancelled'} the canvas setup.`);
        ({ width = width, height = height, subject = subject } = answer.content || {});
      }
    }
    if (width == null || height == null) {
      return fail('Canvas size is missing and this client cannot show a form. Ask the user for width, height and what to draw, then call new_canvas again with them.');
    }
    this.canvas = new Canvas(Math.round(+width), Math.round(+height), background ?? 'transparent');
    this.recorder.reset();
    this.subject = subject ? String(subject) : '';
    return text(`Created a ${width}x${height} RGBA canvas${this.subject ? ` to draw "${this.subject}"` : ''}. Pick a brush (select_brush) and a color (select_color), then draw with stroke, draw_shape and fill. Check your work with view_canvas.`);
  }

  drawShape(a) {
    const c = this.requireCanvas();
    const fill = a.fill ?? true, outline = a.outline ?? false;
    let poly;
    c.snapshot();
    if (a.shape === 'rectangle') {
      const { x, y, width: w, height: h } = a;
      if ([x, y, w, h].some((v) => !Number.isFinite(+v))) throw new Error('rectangle needs x, y, width, height');
      poly = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    } else if (a.shape === 'polygon') {
      poly = a.points;
    } else if (a.shape === 'ellipse') {
      const { cx, cy, rx, ry } = a;
      if ([cx, cy, rx, ry].some((v) => !Number.isFinite(+v))) throw new Error('ellipse needs cx, cy, rx, ry');
      if (fill) c.fillEllipse(cx, cy, rx, ry, this.color, this.brush.opacity);
      if (outline) {
        const n = Math.max(24, Math.ceil(Math.PI * (rx + ry) / 2));
        c.stroke(Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]), this.brush, this.color);
      }
      return text(`Drew ellipse.`);
    } else throw new Error('shape must be rectangle, ellipse or polygon');
    if (!Array.isArray(poly) || poly.length < 3) throw new Error('polygon needs at least 3 points');
    if (fill) c.fillPolygon(poly, this.color, this.brush.opacity);
    if (outline) c.stroke([...poly, poly[0]], this.brush, this.color);
    return text(`Drew ${a.shape}.`);
  }
}
