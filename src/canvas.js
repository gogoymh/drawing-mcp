// Layered RGBA canvas with paint-app brushes, a color palette, shapes, a fill bucket and undo.
import { deflateSync, inflateSync } from 'node:zlib';

export const MAX_SIDE = 4096;
const UNDO_LIMIT = 10;
/** Pixel bytes undo may hold on its own; big canvases keep fewer steps (at least one). */
const UNDO_BYTES = 96 * 1024 * 1024;
/** Deflated copy of each raw layer buffer already packed, so a buffer shared by many frames is compressed once. */
const packedOf = new WeakMap();

/** Pixels of a layer, inflating a packed one (a fresh buffer each call). */
export function layerPixels(l) {
  if (l.data) return l.data;
  const b = inflateSync(l.z);
  return new Uint8ClampedArray(b.buffer, b.byteOffset, b.length);
}

/**
 * Brushes as a paint app offers them. size = diameter in px, opacity 0..1, hardness 0..1 (edge softness).
 * Optional: tip 'round' | 'square' | 'flat' (angled nib with aspect ratio) | 'star', grain 0..1 (paper texture),
 * spray 0..1 (fraction of pixels kept), wetEdge 0..1 (darker rim), taper 0..1 (thin ends), dash [on, off] in sizes,
 * spacing (stamp every spacing*size px) with scatter (offset in sizes) and sizeJitter 0..1, bristles (count) with dry 0..1,
 * glow 0..1 (bright core and halo), rainbow (color bands across the stroke), mode 'smudge' | 'blur' (mix what is painted), erase.
 */
export const BRUSHES = {
  pencil: { group: 'line', size: 1, opacity: 1, hardness: 1, aliased: true, description: 'Hard 1px line without anti-aliasing. Outlines and sketches.' },
  pixel: { group: 'line', size: 1, opacity: 1, hardness: 1, aliased: true, tip: 'square', description: 'Square, aliased tip that fills whole pixels. Pixel art.' },
  pen: { group: 'line', size: 3, opacity: 1, hardness: 0.9, description: 'Crisp anti-aliased ink line.' },
  ink: { group: 'line', size: 8, opacity: 1, hardness: 0.9, taper: 0.6, description: 'Ink brush that swells in the middle and thins to points at both ends. Hair, leaves, expressive lines.' },
  calligraphy: { group: 'line', size: 10, opacity: 1, hardness: 0.9, tip: 'flat', angle: -45, aspect: 0.25, description: 'Flat nib at an angle: thick and thin strokes by direction. Lettering, elegant lines.' },
  dashed: { group: 'line', size: 3, opacity: 1, hardness: 0.9, dash: [3, 2], description: 'Dashed line. Seams, paths, cut lines, motion.' },
  dotted: { group: 'line', size: 5, opacity: 1, hardness: 0.9, spacing: 2, description: 'Row of round dots. Stitches, bead strings, trails.' },
  marker: { group: 'paint', size: 12, opacity: 0.5, hardness: 0.85, description: 'Wide translucent stroke. Overlap within one stroke does not darken.' },
  highlighter: { group: 'paint', size: 16, opacity: 0.35, hardness: 1, tip: 'flat', angle: 90, aspect: 0.35, description: 'Chisel tip, very translucent. Glazes and color washes.' },
  brush: { group: 'paint', size: 10, opacity: 0.9, hardness: 0.4, description: 'Soft-edged paint brush.' },
  oil: { group: 'paint', size: 14, opacity: 1, hardness: 0.7, bristles: 9, description: 'Thick paint with visible bristle streaks. Fur, wood, grass, painterly texture.' },
  dry_brush: { group: 'paint', size: 16, opacity: 0.95, hardness: 0.6, bristles: 14, dry: 0.6, description: 'Bristles that run out of paint and break up toward the end. Bark, rough stone, weathered surfaces.' },
  watercolor: { group: 'paint', size: 20, opacity: 0.6, hardness: 0.3, wetEdge: 0.5, grain: 0.15, description: 'Soft wash with a darker drying rim. Layer it for depth.' },
  crayon: { group: 'paint', size: 8, opacity: 0.95, hardness: 0.8, grain: 0.55, description: 'Waxy stroke that skips over paper grain.' },
  charcoal: { group: 'paint', size: 14, opacity: 0.8, hardness: 0.2, grain: 0.7, description: 'Dark, smudgy, heavily textured. Shading and drama.' },
  airbrush: { group: 'effect', size: 24, opacity: 0.35, hardness: 0, spray: 0.45, description: 'Speckled soft spray for shading and gradients.' },
  splatter: { group: 'effect', size: 6, opacity: 1, hardness: 0.95, spacing: 0.4, scatter: 2, sizeJitter: 0.8, description: 'Paint droplets flung around the path. Splashes, dirt, rain, texture.' },
  sparkle: { group: 'effect', size: 14, opacity: 1, hardness: 0.9, tip: 'star', spacing: 1.6, scatter: 0.5, sizeJitter: 0.5, description: 'Four-pointed stars along the path. Glints, stars, magic.' },
  neon: { group: 'effect', size: 6, opacity: 1, hardness: 0.9, glow: 1, description: 'Bright white-hot core with a colored glow around it. Lights, signs, lasers. Best on dark backgrounds.' },
  rainbow: { group: 'effect', size: 18, opacity: 1, hardness: 0.9, rainbow: true, description: 'Six color bands side by side, red to purple. Ignores the selected color.' },
  smudge: { group: 'blend', size: 14, opacity: 0.9, hardness: 0.4, mode: 'smudge', description: 'Drags the paint already on the layer along the stroke. Soften edges, blend colors, smoke.' },
  blur: { group: 'blend', size: 14, opacity: 1, hardness: 0.5, mode: 'blur', description: 'Blurs the paint under the stroke. Soft shadows, depth of field, smooth gradients.' },
  eraser: { group: 'eraser', size: 12, opacity: 1, hardness: 0.85, erase: true, description: 'Removes paint: transparent on upper layers, the background color on the background layer. With fill it clears an area.' },
  soft_eraser: { group: 'eraser', size: 24, opacity: 0.6, hardness: 0, erase: true, description: 'Soft, partial eraser that fades paint out. Lighten or feather edges.' },
  pixel_eraser: { group: 'eraser', size: 3, opacity: 1, hardness: 1, aliased: true, tip: 'square', erase: true, description: 'Square, aliased eraser that clears whole pixels. Pixel art cleanup.' },
};

export const BRUSH_GROUPS = { line: 'Lines', paint: 'Paint', effect: 'Effects', blend: 'Blend', eraser: 'Erasers' };

/** Named palette colors, RGBA 0..255. */
export const PALETTE = {
  black: [0, 0, 0, 255], white: [255, 255, 255, 255], gray: [128, 128, 128, 255], silver: [192, 192, 192, 255],
  red: [255, 0, 0, 255], orange: [255, 140, 0, 255], yellow: [255, 220, 0, 255], lime: [0, 255, 0, 255],
  green: [0, 160, 60, 255], cyan: [0, 220, 255, 255], blue: [0, 80, 255, 255], navy: [0, 0, 128, 255],
  purple: [140, 50, 200, 255], pink: [255, 105, 180, 255], brown: [140, 80, 30, 255], skin: [255, 205, 170, 255],
  sky: [135, 206, 235, 255], transparent: [0, 0, 0, 0],
};

/** Parse a palette name, #rgb, #rrggbb, #rrggbbaa, rgb()/rgba() (alpha 0..1) or [r,g,b,a?]. */
export function parseColor(input) {
  if (Array.isArray(input)) {
    const [r, g, b, a = 255] = input.map(Number);
    if ([r, g, b, a].some((v) => !Number.isFinite(v))) throw new Error(`Invalid color array: ${JSON.stringify(input)}`);
    return [r, g, b, a].map(clamp255);
  }
  const s = String(input ?? '').trim().toLowerCase();
  if (PALETTE[s]) return [...PALETTE[s]];
  let m = s.match(/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 6) h += 'ff';
    return [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.every(Number.isFinite)) return [clamp255(p[0]), clamp255(p[1]), clamp255(p[2]), p.length > 3 ? clamp255(p[3] * 255) : 255];
  }
  throw new Error(`Unknown color "${input}". Use a palette name (${Object.keys(PALETTE).join(', ')}), #rrggbb[aa], rgba(r,g,b,a) or [r,g,b,a].`);
}

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(+v) ? +v : 1));

/** Source-over composite src onto dst in place, with an extra layer opacity. */
function over(dst, src, opacity = 1) {
  const k = opacity / 255;
  for (let i = 0, n = dst.length; i < n; i += 4) {
    const s = src[i + 3];
    if (s === 0) continue;
    const sa = s * k;
    if (sa <= 0) continue;
    if (sa >= 1 || dst[i + 3] === 0) { // most pixels: opaque paint or nothing below, so no mixing
      dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = sa * 255;
      continue;
    }
    const da = dst[i + 3] / 255, oa = sa + da * (1 - sa);
    for (let k = 0; k < 3; k++) dst[i + k] = (src[i + k] * sa + dst[i + k] * da * (1 - sa)) / oa;
    dst[i + 3] = oa * 255;
  }
}

// Deterministic per-pixel noise for the airbrush spray.
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const MAX_LAYERS = 32;

export class Canvas {
  constructor(width, height, background = [0, 0, 0, 0]) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
      throw new Error(`Canvas size must be whole numbers from 1 to ${MAX_SIDE}, got ${width}x${height}`);
    }
    this.width = width;
    this.height = height;
    const data = new Uint8ClampedArray(width * height * 4);
    const bg = parseColor(background);
    if (bg[3] > 0) for (let i = 0; i < data.length; i += 4) data.set(bg, i);
    // Layers bottom to top. Layer objects are replaced, never mutated in place, so undo entries can share them.
    // paper: the color the eraser brings the background layer back to (none on a transparent canvas).
    this.layers = [{ name: 'Background', visible: true, opacity: 1, data, ...(bg[3] > 0 && { paper: bg }) }];
    this.active = 0;
    this.history = [];
    this.strokeCount = 0;
  }

  /** Pixels of the active layer: every drawing operation paints here. */
  get data() { return this.layers[this.active].data; }
  set data(v) { this.layers[this.active] = { ...this.layers[this.active], data: v }; }

  /** Fork the current layers with fresh undo history. Drawing must snapshot before writing shared pixels. */
  fork() {
    return Object.assign(Object.create(Canvas.prototype), this, { layers: this.layers.slice(), history: [] });
  }

  /**
   * Remember the current state for undo. Cheap: it keeps references to the layer objects.
   * draw=true (before painting) gives the active layer a fresh pixel copy, so only that one layer is copied.
   */
  snapshot(draw = true, layer = this.active) {
    this.history.push({ layers: this.layers.slice(), active: this.active });
    if (this.history.length > UNDO_LIMIT) this.history.shift();
    if (draw) this.layers[layer] = { ...this.layers[layer], data: this.layers[layer].data.slice() };
    while (this.history.length > 1 && this.undoBytes() > UNDO_BYTES) this.history.shift();
  }

  /** Bytes of raw pixels only the undo history keeps alive. */
  undoBytes() {
    const live = new Set(this.layers.map((l) => l.data)), seen = new Set();
    let n = 0;
    for (const h of this.history) for (const l of h.layers) if (l.data && !live.has(l.data) && !seen.has(l.data)) { seen.add(l.data); n += l.data.byteLength; }
    return n;
  }

  /**
   * Compress every layer and undo step (an animation frame that is not selected). Layer objects are replaced, not changed,
   * so forks that share them keep their pixels. Returns the packed byte count.
   */
  pack() {
    if (this.packed) return 0;
    const done = new Map();
    const p = (l) => {
      if (!l.data) return l;
      if (!done.has(l)) {
        let z = packedOf.get(l.data);
        if (!z) { z = deflateSync(l.data, { level: 1 }); packedOf.set(l.data, z); }
        const { data, ...rest } = l;
        done.set(l, { ...rest, z });
      }
      return done.get(l);
    };
    this.layers = this.layers.map(p);
    this.history = this.history.map((h) => ({ ...h, layers: h.layers.map(p) }));
    this.packed = true;
    let n = 0;
    for (const l of done.values()) n += l.z.length;
    return n;
  }

  /** Inflate what pack compressed, so the canvas can be drawn on again. */
  unpack() {
    if (!this.packed) return;
    const done = new Map(), raw = new Map();
    const u = (l) => {
      if (l.data) return l;
      if (!done.has(l)) {
        if (!raw.has(l.z)) raw.set(l.z, layerPixels(l));
        const { z, ...rest } = l;
        done.set(l, { ...rest, data: raw.get(l.z) });
      }
      return done.get(l);
    };
    this.layers = this.layers.map(u);
    this.history = this.history.map((h) => ({ ...h, layers: h.layers.map(u) }));
    this.packed = false;
  }

  /** Run fn with layer i active (one undo step), then give the previous layer back. */
  onLayer(i, fn) {
    const prev = this.active;
    this.snapshot(true, i);
    this.active = i;
    try { return fn(); } finally { this.active = prev; }
  }

  /** What erasing leaves on the active layer: its paper color on the background layer, else transparent. */
  eraseColor() { return this.layers[this.active].paper ? [...this.layers[this.active].paper] : [0, 0, 0, 0]; }

  /** Erase the whole active layer. */
  clearLayer() {
    const d = this.data, p = this.eraseColor();
    if (p[3] === 0) d.fill(0); else for (let i = 0; i < d.length; i += 4) d.set(p, i);
    this.layers[this.active] = { ...this.layers[this.active], ops: [] };
  }

  /** Record a drawing operation on layer `li` so frame-to-frame tools can inspect or re-render it. */
  pushOp(op, li = this.active) {
    const l = this.layers[li];
    this.layers[li] = { ...l, ops: [...(l.ops || []), op] };
  }

  /** Bounding box { x, y, width, height } of painted pixels on layer `l`, or null when empty. */
  layerBounds(li = this.active, l = this.layers[li]) {
    const d = layerPixels(l), p = l.paper;
    let x0 = this.width, y0 = this.height, x1 = -1, y1 = -1;
    for (let y = 0, o = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++, o += 4) {
        const painted = p ? (d[o] !== p[0] || d[o + 1] !== p[1] || d[o + 2] !== p[2] || d[o + 3] !== p[3]) : d[o + 3] > 0;
        if (painted) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  /** Transform layer `li` from `srcLayer` by re-rendering held ops (crisp brushes) or shifting/warping pixels (wrap mode). */
  transformLayer(li, { dx = 0, dy = 0, scaleX = 1, scaleY = 1, rotate = 0, anchor, wrap = false, opacity } = {}, srcLayer = this.layers[li]) {
    const dst = this.layers[li];
    const bounds = this.layerBounds(li, srcLayer);
    const [ax, ay] = Array.isArray(anchor) && anchor.length === 2 ? [+anchor[0], +anchor[1]]
      : bounds ? [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2] : [this.width / 2, this.height / 2];
    const rad = (+rotate * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const mapPt = ([x, y]) => {
      const sx = (x - ax) * scaleX, sy = (y - ay) * scaleY;
      return [ax + sx * cos - sy * sin + dx, ay + sx * sin + sy * cos + dy];
    };
    const kSize = Math.max(0.1, Math.sqrt(Math.abs(scaleX * scaleY)));

    if (!wrap && srcLayer.ops?.length) {
      const fresh = new Uint8ClampedArray(this.width * this.height * 4);
      if (dst.paper && dst.paper[3] > 0) for (let i = 0; i < fresh.length; i += 4) fresh.set(dst.paper, i);
      const nextOps = [];
      const prevActive = this.active;
      this.layers[li] = { ...dst, ...(opacity != null && { opacity: clamp01(opacity) }), data: fresh, ops: nextOps };
      this.active = li;
      try {
        for (const op of srcLayer.ops) {
          if (op.type === 'stroke') {
            const strokes = op.strokes.map((s) => s.map(mapPt));
            const brush = { ...op.brush, size: op.brush.size * kSize, ...(op.brush.angle != null && { angle: op.brush.angle + rotate }) };
            strokes.forEach((s, idx) => this.stroke(s, brush, op.color, op.seeds?.[idx]));
            nextOps.push({ ...op, brush, strokes });
          } else if (op.type === 'shape') {
            const poly = shapeGeometry(op.shape, op.args, op.args.points).polygon.map(mapPt);
            const g = { polygon: poly, outline: [...poly, poly[0]] };
            const brush = { ...op.brush, size: op.brush.size * kSize };
            if (op.fill) this.fillPolygon(poly, op.color, brush.opacity, op.erase);
            if (op.outline) this.stroke(g.outline, brush, op.color, op.seed);
            nextOps.push({ ...op, shape: 'polygon', args: { points: poly }, brush });
          } else if (op.type === 'fill') {
            const [fx, fy] = mapPt([op.x, op.y]).map(Math.round);
            if (fx >= 0 && fy >= 0 && fx < this.width && fy < this.height) {
              this.floodFill(fx, fy, op.erase ? this.eraseColor() : op.color, op.tolerance);
              nextOps.push({ ...op, x: fx, y: fy });
            }
          } else if (op.type === 'erase') {
            const brush = { ...op.brush, size: op.brush.size * kSize };
            let nextPoly;
            if (op.shape) {
              nextPoly = shapeGeometry(op.shape, op.args, op.args.points).polygon.map(mapPt);
              this.fillPolygon(nextPoly, [0, 0, 0, 0], brush.opacity, true);
            }
            const strokes = op.strokes ? op.strokes.map((s) => s.map(mapPt)) : undefined;
            if (strokes) strokes.forEach((s, idx) => this.stroke(s, brush, [0, 0, 0, 255], op.seeds?.[idx]));
            nextOps.push({ ...op, brush, ...(nextPoly && { shape: 'polygon', args: { points: nextPoly } }), ...(strokes && { strokes }) });
          }
        }
      } finally {
        this.active = prevActive;
      }
      return;
    }

    // Pixel-space inverse affine warp (also supports seamless edge wrapping).
    const src = layerPixels(srcLayer), W = this.width, H = this.height;
    const out = new Uint8ClampedArray(W * H * 4);
    const invSx = scaleX ? 1 / scaleX : 0, invSy = scaleY ? 1 / scaleY : 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ux = x - dx - ax, uy = y - dy - ay;
        let sx = ax + (ux * cos + uy * sin) * invSx;
        let sy = ay + (-ux * sin + uy * cos) * invSy;
        if (wrap) {
          sx = ((Math.round(sx) % W) + W) % W;
          sy = ((Math.round(sy) % H) + H) % H;
        } else {
          sx = Math.round(sx);
          sy = Math.round(sy);
          if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
        }
        const si = (sy * W + sx) * 4, di = (y * W + x) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
    }
    this.layers[li] = { ...dst, ...(opacity != null && { opacity: clamp01(opacity) }), data: out, ops: [] };
  }

  undo() {
    const prev = this.history.pop();
    if (!prev) return false;
    this.layers = prev.layers;
    this.active = prev.active;
    return true;
  }

  /** Resolve a layer by index or name (case-insensitive); default the active layer. */
  layerIndex(ref) {
    if (ref == null || ref === '') return this.active;
    if (Number.isInteger(+ref) && String(ref).trim() !== '' && this.layers[+ref]) return +ref;
    const i = this.layers.findIndex((l) => l.name.toLowerCase() === String(ref).trim().toLowerCase());
    if (i < 0) throw new Error(`No layer "${ref}". Layers: ${this.layers.map((l, k) => `${k}:${l.name}`).join(', ')}`);
    return i;
  }

  addLayer(name, opacity = 1) {
    if (this.layers.length >= MAX_LAYERS) throw new Error(`At most ${MAX_LAYERS} layers`);
    name = String(name || `Layer ${this.layers.length}`).trim();
    if (this.layers.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw new Error(`A layer named "${name}" already exists`);
    this.snapshot(false);
    const at = this.active + 1;
    this.layers.splice(at, 0, { name, visible: true, opacity: clamp01(opacity), data: new Uint8ClampedArray(this.width * this.height * 4) });
    this.active = at;
    return at;
  }

  selectLayer(ref) { this.active = this.layerIndex(ref); return this.active; }

  setLayer(ref, { visible, opacity, name } = {}) {
    const i = this.layerIndex(ref), l = this.layers[i];
    if (name != null && this.layers.some((o, k) => k !== i && o.name.toLowerCase() === String(name).trim().toLowerCase())) throw new Error(`A layer named "${name}" already exists`);
    this.snapshot(false);
    this.layers[i] = { ...l, ...(visible != null && { visible: !!visible }), ...(opacity != null && { opacity: clamp01(opacity) }), ...(name != null && { name: String(name).trim() }) };
    return i;
  }

  deleteLayer(ref) {
    const i = this.layerIndex(ref);
    if (this.layers.length === 1) throw new Error('Cannot delete the only layer');
    this.snapshot(false);
    this.layers.splice(i, 1);
    if (this.active >= i && this.active > 0) this.active--;
    return i;
  }

  /** Merge a layer into the one below it (keeps the lower layer's name). */
  mergeDown(ref) {
    const i = this.layerIndex(ref);
    if (i === 0) throw new Error(`"${this.layers[0].name}" is the bottom layer; nothing to merge into`);
    const top = this.layers[i], below = this.layers[i - 1];
    if (!top.visible) throw new Error(`"${top.name}" is hidden. Show it (set_layer visible=true) or delete it first`);
    this.snapshot(false);
    const data = below.data.slice();
    over(data, top.data, top.opacity);
    this.layers.splice(i - 1, 2, { ...below, data });
    if (this.active >= i) this.active--;
    return i - 1;
  }

  /** Flatten all visible layers into one; hidden layers are dropped. */
  flatten() {
    this.snapshot(false);
    const data = this.composite();
    const { name, paper } = this.layers[0];
    this.layers = [{ name, visible: true, opacity: 1, data: data === this.layers[0].data ? data.slice() : data, ...(paper && { paper }) }];
    this.active = 0;
  }

  /** The picture as seen: visible layers composited bottom to top. Returns the layer's own buffer when only one shows. */
  composite() {
    const shown = this.layers.filter((l) => l.visible && l.opacity > 0);
    if (shown.length === 1 && shown[0].opacity === 1) return layerPixels(shown[0]);
    // An opaque bottom layer is copied in one go; layers above are mostly transparent and skip fast.
    const first = shown[0]?.opacity === 1 ? shown.shift() : null;
    const out = first ? (first.data ? first.data.slice() : layerPixels(first)) : new Uint8ClampedArray(this.width * this.height * 4);
    for (const l of shown) over(out, layerPixels(l), l.opacity);
    return out;
  }

  layerInfo() {
    return this.layers.map((l, i) => ({ index: i, name: l.name, visible: l.visible, opacity: l.opacity, active: i === this.active, ...(l.ops?.length && { ops: l.ops.length }) }));
  }

  /** Read one pixel of the given buffer (default: the active layer). */
  getPixel(x, y, data = this.data) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) throw new Error(`Pixel (${x}, ${y}) is outside the ${this.width}x${this.height} canvas`);
    const i = (y * this.width + x) * 4;
    return Array.from(data.subarray(i, i + 4));
  }

  /** Composite color over pixel i with coverage c (0..1), or erase when erase=true (toward the layer's paper color if it has one). */
  blend(i, color, c, erase) {
    const d = this.data;
    if (erase) {
      const paper = this.layers[this.active].paper;
      if (paper) { color = paper; } else {
        d[i + 3] = d[i + 3] * (1 - c);
        if (d[i + 3] === 0) d[i] = d[i + 1] = d[i + 2] = 0;
        return;
      }
    }
    const sa = (color[3] / 255) * c;
    if (sa <= 0) return;
    const da = d[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    for (let k = 0; k < 3; k++) d[i + k] = (color[k] * sa + d[i + k] * da * (1 - sa)) / oa;
    d[i + 3] = oa * 255;
  }

  /** Apply a coverage mask (Float32Array over a bbox) once, so overlaps in one stroke don't accumulate. */
  applyMask(mask, x0, y0, w, h, color, erase) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = mask[y * w + x];
        if (c > 0) this.blend(((y0 + y) * this.width + x0 + x) * 4, color, Math.min(1, c), erase);
      }
    }
  }

  /**
   * Draw a polyline with a brush. points: [[x,y], ...] in pixel coordinates (centers at .5 offsets are fine).
   * The brush builds one coverage mask for the whole stroke (so overlaps don't darken), then paints, erases or mixes with it.
   */
  stroke(points, brush, color, seedOverride) {
    if (!Array.isArray(points) || points.length === 0) throw new Error('stroke needs at least one [x, y] point');
    const pts = points.map((p) => {
      const [x, y] = Array.isArray(p) ? p : [p?.x, p?.y];
      if (!Number.isFinite(+x) || !Number.isFinite(+y)) throw new Error(`Invalid point ${JSON.stringify(p)}`);
      return [+x, +y];
    });
    const r = Math.max(0.5, brush.size / 2);
    const glowR = brush.glow ? r * (1 + 2 * brush.glow) : r;
    const pad = (brush.spacing ? r + (brush.scatter || 0) * brush.size : glowR) + 1;
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])) - pad));
    const x1 = Math.min(this.width, Math.ceil(Math.max(...pts.map((p) => p[0])) + pad));
    const y1 = Math.min(this.height, Math.ceil(Math.max(...pts.map((p) => p[1])) + pad));
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, i) => [pts[i], p]);
    const seed = seedOverride ?? ++this.strokeCount;
    if (x1 <= x0 || y1 <= y0) return 0;
    const w = x1 - x0, h = y1 - y0, n = w * h;
    const m = { mask: new Float32Array(n), x0, y0, w, h, segs,
      u: brush.rainbow ? new Float32Array(n) : null, seg: brush.mode === 'smudge' ? new Int32Array(n).fill(-1) : null, core: brush.glow ? new Float32Array(n) : null };
    if (brush.spacing) this.stampMask(m, brush, r, seed);
    else this.sweepMask(m, brush, r, glowR);
    const { mask } = m;
    if (brush.spray) for (let i = 0; i < n; i++) if (mask[i] > 0 && hash(x0 + (i % w), y0 + ((i / w) | 0), seed) > brush.spray) mask[i] = 0;
    const op = brush.opacity;
    if (op < 1) for (let i = 0; i < n; i++) mask[i] *= op;
    if (brush.mode) this.mixMask(m, brush);
    else if (brush.rainbow || brush.glow) this.paintMask(m, brush, color);
    else this.applyMask(mask, x0, y0, w, h, color, !!brush.erase);
    return segs.length;
  }

  /** Coverage of a brush tip dragged along the segments (round, square or flat nib), with taper, dashes, bristles and glow. */
  sweepMask(m, brush, r, glowR) {
    const { mask, x0, y0, w, h, segs } = m;
    const x1 = x0 + w, y1 = y0 + h, pad = glowR + 1;
    // A flat nib is an ellipse; sweeping it is affine-invariant, so map space so the nib becomes a circle.
    const flat = brush.tip === 'flat';
    const th = ((brush.angle ?? 45) * Math.PI) / 180, cos = Math.cos(th), sin = Math.sin(th), k = Math.max(0.05, brush.aspect ?? 0.3);
    const map = flat ? (x, y) => [x * cos + y * sin, (-x * sin + y * cos) / k] : (x, y) => [x, y];
    const square = brush.tip === 'square';
    // Arc length along the path (canvas pixels) drives taper, dashes and dry bristles.
    const lens = segs.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]));
    const cum = []; let L = 0;
    for (const l of lens) { cum.push(L); L += l; }
    const taperLen = brush.taper && L > 0 ? Math.max(r * 2, L * brush.taper * 0.5) : 0;
    const radius = (s) => (taperLen ? Math.max(0.5, r * Math.sqrt(Math.max(0.03, Math.min(1, s / taperLen, (L - s) / taperLen)))) : r);
    const dashOn = brush.dash ? brush.dash[0] * brush.size : 0, period = brush.dash ? (brush.dash[0] + brush.dash[1]) * brush.size : 0;
    const nb = brush.bristles || 0, dryStep = Math.max(1, r * 0.6);
    segs.forEach(([[ax0, ay0], [bx0, by0]], si) => {
      const [ax, ay] = map(ax0, ay0), [bx, by] = map(bx0, by0);
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
      const sx0 = Math.max(x0, Math.floor(Math.min(ax0, bx0) - pad)), sx1 = Math.min(x1, Math.ceil(Math.max(ax0, bx0) + pad));
      const sy0 = Math.max(y0, Math.floor(Math.min(ay0, by0) - pad)), sy1 = Math.min(y1, Math.ceil(Math.max(ay0, by0) + pad));
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const [px, py] = map(x + 0.5, y + 0.5);
          const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
          const ox = px - (ax + t * dx), oy = py - (ay + t * dy);
          const d = square ? Math.max(Math.abs(ox), Math.abs(oy)) : Math.hypot(ox, oy);
          const s = cum[si] + t * lens[si];
          if (period && s % period > dashOn) continue;
          const rr = radius(s);
          let c;
          if (brush.aliased) c = d <= rr ? 1 : 0;
          else {
            const inner = Math.min(rr * brush.hardness, rr - 0.5), outer = rr + 0.5;
            c = d <= inner ? 1 : d >= outer ? 0 : (outer - d) / (outer - inner);
          }
          const halo = brush.glow && d < glowR ? (1 - d / glowR) ** 1.5 * 0.7 : 0;
          if (c <= 0 && halo <= 0) continue;
          // Signed offset across the stroke, -1 (left edge) .. 1 (right edge).
          const u = Math.max(-1, Math.min(1, (len ? (dx * oy - dy * ox) / len : ox) / rr));
          if (c > 0) {
            if (brush.wetEdge) c *= 1 - brush.wetEdge * (1 - Math.min(1, d / rr));
            if (brush.grain) c *= 1 - brush.grain * hash(x, y, 7); // fixed seed: the same paper texture for every stroke
            if (nb) {
              const b = Math.min(nb - 1, Math.floor(((u + 1) / 2) * nb));
              c *= 0.5 + 0.5 * hash(b, 0, 11);
              if (brush.dry && hash(b, Math.floor(s / dryStep), 13) < brush.dry * (0.3 + 0.7 * (L ? s / L : 0))) c = 0;
            }
          }
          const v = Math.max(c, halo), mi = (y - y0) * w + (x - x0);
          if (v > mask[mi]) {
            mask[mi] = v;
            if (m.u) m.u[mi] = u;
            if (m.seg) m.seg[mi] = si;
          }
          if (m.core && c > m.core[mi]) m.core[mi] = c;
        }
      }
    });
  }

  /** Coverage of separate tip stamps every spacing*size px along the path, each optionally scattered and resized. */
  stampMask(m, brush, r, seed) {
    const { mask, x0, y0, w, h, segs } = m;
    const step = Math.max(1, brush.spacing * brush.size), star = brush.tip === 'star';
    const stamps = [];
    let carry = 0; // distance already walked past the last stamp
    for (const [[ax, ay], [bx, by]] of segs) {
      const len = Math.hypot(bx - ax, by - ay);
      if (!stamps.length) stamps.push([ax, ay]);
      let s = step - carry;
      for (; s <= len; s += step) stamps.push([ax + ((bx - ax) * s) / len, ay + ((by - ay) * s) / len]);
      carry = len - (s - step);
    }
    stamps.forEach(([sx, sy], k) => {
      const rnd = (j) => hash(k, j, seed);
      if (brush.scatter) {
        const a = rnd(1) * 2 * Math.PI, dist = Math.sqrt(rnd(2)) * brush.scatter * brush.size;
        sx += Math.cos(a) * dist; sy += Math.sin(a) * dist;
      }
      const rr = Math.max(0.5, r * (1 - (brush.sizeJitter || 0) * rnd(3)));
      const inner = Math.min(rr * brush.hardness, rr - 0.5), outer = rr + 0.5;
      const bx0 = Math.max(x0, Math.floor(sx - outer)), bx1 = Math.min(x0 + w, Math.ceil(sx + outer));
      const by0 = Math.max(y0, Math.floor(sy - outer)), by1 = Math.min(y0 + h, Math.ceil(sy + outer));
      for (let y = by0; y < by1; y++) {
        for (let x = bx0; x < bx1; x++) {
          const ox = Math.abs(x + 0.5 - sx), oy = Math.abs(y + 0.5 - sy);
          // A four-pointed star is the astroid sqrt|x| + sqrt|y| = sqrt(r).
          const d = star ? (Math.sqrt(ox) + Math.sqrt(oy)) ** 2 : Math.hypot(ox, oy);
          const c = d <= inner ? 1 : d >= outer ? 0 : (outer - d) / (outer - inner);
          const mi = (y - y0) * w + (x - x0);
          if (c > mask[mi]) mask[mi] = c;
        }
      }
    });
  }

  /** Paint a mask whose color changes per pixel: rainbow bands across the stroke, or a white-hot core inside a glow. */
  paintMask({ mask, x0, y0, w, h, u, core }, brush, color) {
    const BANDS = [[255, 59, 48], [255, 149, 0], [255, 214, 10], [52, 199, 89], [0, 122, 255], [175, 82, 222]];
    const col = [0, 0, 0, color[3]];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mi = y * w + x, c = mask[mi];
        if (c <= 0) continue;
        if (u) {
          const b = BANDS[Math.min(5, Math.floor(((u[mi] + 1) / 2) * 6))];
          col[0] = b[0]; col[1] = b[1]; col[2] = b[2];
        } else {
          const t = Math.min(1, core[mi]) * 0.75;
          for (let k = 0; k < 3; k++) col[k] = color[k] + (255 - color[k]) * t;
        }
        this.blend(((y0 + y) * this.width + x0 + x) * 4, col, Math.min(1, c), false);
      }
    }
  }

  /** Mix what is already on the active layer: smudge drags it along the stroke, blur averages it. */
  mixMask({ mask, x0, y0, w, h, segs, seg }, brush) {
    const d = this.data, W = this.width, H = this.height;
    const src = d.slice();
    let sample;
    if (brush.mode === 'smudge') {
      const reach = Math.max(1, brush.size * 0.9), dirs = segs.map(([[ax, ay], [bx, by]]) => {
        const l = Math.hypot(bx - ax, by - ay);
        return l ? [(bx - ax) / l, (by - ay) / l] : null;
      });
      sample = (x, y, mi, out) => {
        const dir = seg[mi] >= 0 && dirs[seg[mi]];
        if (!dir) return false;
        out.fill(0);
        for (let j = 0; j < 5; j++) { // average the pixel and a few points behind it along the stroke: a streak, not a copy
          const sx = Math.min(W - 1, Math.max(0, Math.round(x - (dir[0] * reach * j) / 4)));
          const sy = Math.min(H - 1, Math.max(0, Math.round(y - (dir[1] * reach * j) / 4)));
          const i = (sy * W + sx) * 4, a = src[i + 3] / 255;
          for (let k = 0; k < 3; k++) out[k] += (src[i + k] * a) / 5;
          out[3] += a / 5;
        }
        return true;
      };
    } else {
      // Separable box blur of the premultiplied pixels around the stroke.
      const br = Math.max(1, Math.round(brush.size / 2.5));
      const bx0 = Math.max(0, x0 - br), by0 = Math.max(0, y0 - br), bx1 = Math.min(W, x0 + w + br), by1 = Math.min(H, y0 + h + br);
      const bw = bx1 - bx0, bh = by1 - by0, pre = new Float32Array(bw * bh * 4), tmp = new Float32Array(bw * bh * 4);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = ((by0 + y) * W + bx0 + x) * 4, o = (y * bw + x) * 4, a = src[i + 3] / 255;
        pre[o] = src[i] * a; pre[o + 1] = src[i + 1] * a; pre[o + 2] = src[i + 2] * a; pre[o + 3] = a;
      }
      const pass = (from, to, horizontal) => {
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          let n = 0; const acc = [0, 0, 0, 0];
          for (let k = -br; k <= br; k++) {
            const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
            if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
            const o = (yy * bw + xx) * 4;
            for (let q = 0; q < 4; q++) acc[q] += from[o + q];
            n++;
          }
          const o = (y * bw + x) * 4;
          for (let q = 0; q < 4; q++) to[o + q] = acc[q] / n;
        }
      };
      pass(pre, tmp, true); pass(tmp, pre, false);
      sample = (x, y, mi, out) => { const o = ((y - by0) * bw + x - bx0) * 4; for (let q = 0; q < 4; q++) out[q] = pre[o + q]; return true; };
    }
    const out = new Float32Array(4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mi = y * w + x, c = Math.min(1, mask[mi]);
        if (c <= 0) continue;
        const px = x0 + x, py = y0 + y;
        if (!sample(px, py, mi, out)) continue;
        const i = (py * W + px) * 4, a = src[i + 3] / 255, oa = a + (out[3] - a) * c;
        for (let k = 0; k < 3; k++) d[i + k] = oa > 0 ? (src[i + k] * a + (out[k] - src[i + k] * a) * c) / oa : 0;
        d[i + 3] = oa * 255;
      }
    }
  }

  /** Fill a polygon (even-odd rule) with 4x4 supersampling for smooth edges. */
  fillPolygon(points, color, opacity = 1, erase = false) {
    const pts = points.map(([x, y]) => [+x, +y]);
    if (pts.length < 3) throw new Error('A filled polygon needs at least 3 points');
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))), x1 = Math.min(this.width, Math.ceil(Math.max(...pts.map((p) => p[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))), y1 = Math.min(this.height, Math.ceil(Math.max(...pts.map((p) => p[1]))));
    const inside = (px, py) => {
      let r = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) r = !r;
      }
      return r;
    };
    this.fillCoverage(x0, y0, x1, y1, inside, color, opacity, erase);
  }

  fillEllipse(cx, cy, rx, ry, color, opacity = 1, erase = false) {
    const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(this.width, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(this.height, Math.ceil(cy + ry));
    this.fillCoverage(x0, y0, x1, y1, (px, py) => ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1, color, opacity, erase);
  }

  fillCoverage(x0, y0, x1, y1, inside, color, opacity, erase = false) {
    if (x1 <= x0 || y1 <= y0) return;
    const w = x1 - x0, h = y1 - y0, mask = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let n = 0;
        for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x0 + x + (sx + 0.5) / 4, y0 + y + (sy + 0.5) / 4)) n++;
        mask[y * w + x] = (n / 16) * opacity;
      }
    }
    this.applyMask(mask, x0, y0, w, h, color, erase);
  }

  /** Flood fill the contiguous region around (x, y) whose color is within tolerance (0..255) of the seed. */
  floodFill(x, y, color, tolerance = 0, opacity = 1) {
    x = Math.floor(x); y = Math.floor(y);
    const seed = this.getPixel(x, y);
    const { width: W, height: H, data: d } = this;
    const match = (p) => {
      const i = p * 4;
      return Math.abs(d[i] - seed[0]) <= tolerance && Math.abs(d[i + 1] - seed[1]) <= tolerance &&
        Math.abs(d[i + 2] - seed[2]) <= tolerance && Math.abs(d[i + 3] - seed[3]) <= tolerance;
    };
    const seen = new Uint8Array(W * H);
    const region = [];
    const stack = [y * W + x];
    seen[y * W + x] = 1;
    while (stack.length) {
      const p = stack.pop();
      if (!match(p)) continue;
      region.push(p);
      const px = p % W, py = (p / W) | 0;
      if (px > 0 && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (px < W - 1 && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (py > 0 && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
      if (py < H - 1 && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
    }
    // Replace (not composite) for an opaque fill so the region becomes exactly the chosen color.
    for (const p of region) {
      if (opacity >= 1) d.set(color, p * 4);
      else this.blend(p * 4, color, opacity, false);
    }
    return region.length;
  }

  /** Nearest-neighbour upscaled copy for viewing small (pixel-art) canvases. */
  scaled(scale, data = this.composite()) {
    if (scale === 1) return data;
    const W = this.width * scale, out = new Uint8ClampedArray(W * this.height * scale * 4);
    for (let y = 0; y < this.height * scale; y++) {
      for (let x = 0; x < W; x++) {
        const s = (((y / scale) | 0) * this.width + ((x / scale) | 0)) * 4;
        out.set(data.subarray(s, s + 4), (y * W + x) * 4);
      }
    }
    return out;
  }
}

/** Rectangle, ellipse or polygon from tool arguments: what to fill and the closed path that traces its edge. */
export function shapeGeometry(shape, a, poly) {
  if (shape === 'ellipse') {
    const { cx, cy, rx, ry } = a;
    if ([cx, cy, rx, ry].some((v) => !Number.isFinite(+v))) throw new Error('ellipse needs cx, cy, rx, ry');
    const n = Math.max(24, Math.ceil(Math.PI * (rx + ry) / 2));
    return { ellipse: [+cx, +cy, +rx, +ry], polygon: Array.from({ length: n }, (_, i) => [+cx + +rx * Math.cos((i / n) * 2 * Math.PI), +cy + +ry * Math.sin((i / n) * 2 * Math.PI)]),
      outline: Array.from({ length: n + 1 }, (_, i) => [+cx + +rx * Math.cos((i / n) * 2 * Math.PI), +cy + +ry * Math.sin((i / n) * 2 * Math.PI)]) };
  }
  if (shape === 'rectangle') {
    const { x, y, width: w, height: h } = a;
    if ([x, y, w, h].some((v) => !Number.isFinite(+v))) throw new Error('rectangle needs x, y, width, height');
    poly = [[+x, +y], [+x + +w, +y], [+x + +w, +y + +h], [+x, +y + +h]];
  } else if (shape !== 'polygon') throw new Error('shape must be rectangle, ellipse or polygon');
  if (!Array.isArray(poly) || poly.length < 3) throw new Error('polygon needs at least 3 points');
  return { polygon: poly, outline: [...poly, poly[0]] };
}
