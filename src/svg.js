// Native zero-dependency SVG 1.1 exporter for layered RGBA/vector canvases and animations.
import { layerPixels, generateScribbleSegments, shapeGeometry } from './canvas.js';
import { catmullToBezierSegments } from './curves.js';
import { encodePNG } from './png.js';
import { layoutText } from './text.js';

const RAINBOW_BANDS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#007aff', '#af52de'];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function slugId(name, idx) {
  const clean = String(name || `layer-${idx}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `layer-${idx}${clean ? `-${clean}` : ''}`;
}

function rgbHex([r, g, b]) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function colorOpacity([, , , a = 255], extra = 1) {
  return Math.max(0, Math.min(1, (a / 255) * extra));
}

function cssBlendMode(mode) {
  if (!mode || mode === 'normal') return null;
  if (mode === 'add') return 'plus-lighter';
  return mode.replace(/_/g, '-');
}

// Deterministic hash matching canvas.js so splatter/sparkle positions match raster pixels.
function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Check whether a layer's pixel buffer has any pixel different from its uniform paper color (or alpha > 0). */
function hasPaintedPixels(layer) {
  const px = layerPixels(layer), p = layer.paper;
  if (p && p[3] > 0) {
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] !== p[0] || px[i + 1] !== p[1] || px[i + 2] !== p[2] || px[i + 3] !== p[3]) return true;
    }
    return false;
  }
  for (let i = 3; i < px.length; i += 4) if (px[i] > 0) return true;
  return false;
}

/** Check whether a layer can be rendered purely from its vector ops without losing pixel-dependent effects. */
function isVectorLayer(layer) {
  const ops = layer.ops || [];
  if (!ops.length) return !hasPaintedPixels(layer); // empty or uniform paper background is pure vector
  for (const op of ops) {
    if (op.type === 'fill') return false;
    if (op.type === 'stroke' && op.brush?.mode) return false; // smudge/blur read underlying pixels
  }
  return true;
}

/** Vectorize an RGBA buffer into compact per-color merged-rectangle <path> elements (for pure vector mode). */
function vectorizeRGBA(rgba, W, H, f) {
  // Count distinct colors; if > 256 (e.g. photographic/blur), quantize channels to 16-step buckets to keep SVG compact.
  const exact = new Set();
  for (let i = 0; i < rgba.length && exact.size <= 256; i += 4) {
    if (rgba[i + 3] === 0) continue;
    exact.add(((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0);
  }
  const quant = exact.size > 256;
  const q = (v) => (quant ? Math.min(255, Math.round(v / 16) * 16) : v);

  // Merge horizontal runs on each row, then merge vertically adjacent runs of identical (x0, x1, color).
  const byColor = new Map();
  let active = new Map(); // key "x0,x1,colorKey" -> { x, y, w, h, color }

  const flush = (rect) => {
    let list = byColor.get(rect.ck);
    if (!list) { list = { rgba: rect.rgba, d: [] }; byColor.set(rect.ck, list); }
    list.d.push(`M${rect.x} ${rect.y}h${rect.w}v${rect.h}h${-rect.w}z`);
  };

  for (let y = 0; y < H; y++) {
    const next = new Map();
    let x = 0;
    while (x < W) {
      const o = (y * W + x) * 4;
      const a = rgba[o + 3];
      if (a < 8) { x++; continue; }
      const r = q(rgba[o]), g = q(rgba[o + 1]), b = q(rgba[o + 2]), aq = quant ? Math.max(16, q(a)) : a;
      const ck = `${r},${g},${b},${aq}`;
      const x0 = x;
      x++;
      while (x < W) {
        const o2 = (y * W + x) * 4;
        if (rgba[o2 + 3] < 8) break;
        if (q(rgba[o2]) !== r || q(rgba[o2 + 1]) !== g || q(rgba[o2 + 2]) !== b || (quant ? Math.max(16, q(rgba[o2 + 3])) : rgba[o2 + 3]) !== aq) break;
        x++;
      }
      const rk = `${x0},${x},${ck}`;
      const prev = active.get(rk);
      if (prev) {
        prev.h++;
        next.set(rk, prev);
        active.delete(rk);
      } else {
        next.set(rk, { x: x0, y, w: x - x0, h: 1, ck, rgba: [r, g, b, aq] });
      }
    }
    for (const r of active.values()) flush(r);
    active = next;
  }
  for (const r of active.values()) flush(r);

  const out = [];
  for (const { rgba: col, d } of byColor.values()) {
    const op = colorOpacity(col);
    const opAttr = op < 0.999 ? ` fill-opacity="${f(op)}"` : '';
    out.push(`<path d="${d.join('')}" fill="${rgbHex(col)}"${opAttr}/>`);
  }
  return out;
}

/**
 * Export a Canvas as a clean, scalable SVG document.
 * @param {import('./canvas.js').Canvas} canvas
 * @param {{ subject?: string, mode?: 'auto' | 'vector' | 'raster', textAsPath?: boolean, precision?: number, includeHidden?: boolean }} [opts]
 */
export function exportCanvasSVG(canvas, opts = {}) {
  const mode = opts.mode || 'auto';
  if (!['auto', 'vector', 'raster'].includes(mode)) throw new Error('mode must be "auto", "vector" or "raster"');
  const prec = Math.max(0, Math.min(4, Number.isInteger(opts.precision) ? opts.precision : 2));
  const textAsPath = !!opts.textAsPath;
  const includeHidden = !!opts.includeHidden;
  const W = canvas.width, H = canvas.height;

  const f = (n) => {
    const v = +Number(n).toFixed(prec);
    return Object.is(v, -0) ? '0' : String(v);
  };

  let defSeq = 0;
  const nextId = (prefix) => `${prefix}-${++defSeq}`;
  const defs = [];
  const blurFilterCache = new Map();
  let hasAlphaToWhite = false;
  let elementCount = 0;

  const ensureAlphaToWhite = () => {
    if (hasAlphaToWhite) return 'dm-alpha-white';
    hasAlphaToWhite = true;
    defs.push('<filter id="dm-alpha-white" x="-10%" y="-10%" width="120%" height="120%"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter>');
    return 'dm-alpha-white';
  };

  const softBlurFilter = (stdDev) => {
    const key = f(stdDev);
    if (blurFilterCache.has(key)) return blurFilterCache.get(key);
    const id = nextId('blur');
    defs.push(`<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${key}"/></filter>`);
    blurFilterCache.set(key, id);
    return id;
  };

  const shapeElement = (shape, args, attrs) => {
    const rot = args?.angle ? ` transform="rotate(${f(args.angle)} ${f(shapeCenter(shape, args)[0])} ${f(shapeCenter(shape, args)[1])})"` : '';
    if (shape === 'rectangle') {
      return `<rect x="${f(args.x)}" y="${f(args.y)}" width="${f(args.width)}" height="${f(args.height)}"${rot}${attrs}/>`;
    }
    if (shape === 'rounded_rectangle') {
      const r = Math.max(0, Math.min(+args.width / 2, +args.height / 2, Number.isFinite(+args.radius) ? +args.radius : Math.min(+args.width, +args.height) * 0.2));
      return `<rect x="${f(args.x)}" y="${f(args.y)}" width="${f(args.width)}" height="${f(args.height)}" rx="${f(r)}" ry="${f(r)}"${rot}${attrs}/>`;
    }
    if (shape === 'ellipse') {
      return `<ellipse cx="${f(args.cx)}" cy="${f(args.cy)}" rx="${f(args.rx)}" ry="${f(args.ry)}"${rot}${attrs}/>`;
    }
    if (shape === 'arc') {
      const { cx, cy, rx } = args;
      const ry = args.ry ?? rx;
      const start = +(args.startAngle ?? 0), end = +(args.endAngle ?? 180);
      const span = end - start;
      if (Math.abs(span) >= 359.99) {
        return `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}"${rot}${attrs}/>`;
      }
      const r0 = (start * Math.PI) / 180, r1 = (end * Math.PI) / 180;
      const sx = +cx + +rx * Math.cos(r0), sy = +cy + +ry * Math.sin(r0);
      const ex = +cx + +rx * Math.cos(r1), ey = +cy + +ry * Math.sin(r1);
      const largeArc = Math.abs(span) > 180 ? 1 : 0;
      const sweep = span >= 0 ? 1 : 0;
      let d = `M${f(sx)} ${f(sy)}A${f(rx)} ${f(ry)} 0 ${largeArc} ${sweep} ${f(ex)} ${f(ey)}`;
      if (args.close === 'pie') d = `M${f(cx)} ${f(cy)}L${f(sx)} ${f(sy)}A${f(rx)} ${f(ry)} 0 ${largeArc} ${sweep} ${f(ex)} ${f(ey)}Z`;
      else if (args.close === 'chord' || args.close === true) d += 'Z';
      return `<path d="${d}"${rot}${attrs}/>`;
    }
    if (shape === 'polygon') {
      if (args.smooth && args.rawPoints?.length >= 3) {
        const segs = catmullToBezierSegments(args.rawPoints, true, typeof args.smooth === 'number' ? args.smooth : 0.5);
        if (segs.length) {
          const d = `M${f(segs[0].p0[0])} ${f(segs[0].p0[1])}` +
            segs.map((s) => `C${f(s.c1[0])} ${f(s.c1[1])} ${f(s.c2[0])} ${f(s.c2[1])} ${f(s.p1[0])} ${f(s.p1[1])}`).join('') + 'Z';
          return `<path d="${d}"${rot}${attrs}/>`;
        }
      }
      const pts = (args.points || []).map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
      return `<polygon points="${pts}"${rot}${attrs}/>`;
    }
    return '';
  };

  const shapeCenter = (shape, args) => {
    if (shape === 'rectangle' || shape === 'rounded_rectangle') return [+args.x + +args.width / 2, +args.y + +args.height / 2];
    if (shape === 'ellipse' || shape === 'arc') return [+args.cx, +args.cy];
    const pts = args.points || [[0, 0]];
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  };

  /** Build a smooth closed ribbon <path> for variable-width (tapered, pressure-sensitive, or flat-nib calligraphy) strokes. */
  const variableWidthRibbon = (pts, brush, fillHex, opacity) => {
    const r = Math.max(0.5, brush.size / 2);
    if (brush.taper > 0) {
      // The taper swells between the points too: sample long segments, or a 2-point stroke stays a hairline.
      const total = pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
      const step = Math.max(2, r, total / 48), dense = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
        const pa = a[2] ?? 1, pb = b[2] ?? 1;
        for (let k = 1; k <= n; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, pa + ((pb - pa) * k) / n]);
      }
      if (dense.length > 1) pts = dense;
    }
    const lens = [];
    let L = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      lens.push(l); L += l;
    }
    const taperLen = brush.taper && L > 0 ? Math.max(r * 2, L * brush.taper * 0.5) : 0;
    const flat = brush.tip === 'flat';
    const nibRad = ((brush.angle ?? 45) * Math.PI) / 180;
    const nibCos = Math.cos(nibRad), nibSin = Math.sin(nibRad), aspect = Math.max(0.05, brush.aspect ?? 0.3);

    const left = [], right = [];
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += lens[i - 1];
      const [x, y, pr = 1] = pts[i];
      const baseR = taperLen ? Math.max(0.5, r * Math.sqrt(Math.max(0.03, Math.min(1, acc / taperLen, (L - acc) / taperLen)))) : r;
      const rr = Math.max(0.5, baseR * pr);
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next[0] - prev[0], ty = next[1] - prev[1];
      const tl = Math.hypot(tx, ty);
      if (tl > 1e-4) { tx /= tl; ty /= tl; } else { tx = 1; ty = 0; }
      let nx = -ty, ny = tx;
      if (flat) {
        // Compute support point of the rotated ellipse (major=rr along nibRad, minor=rr*aspect perpendicular) along normal (nx, ny).
        const dotMaj = nx * nibCos + ny * nibSin;
        const dotMin = -nx * nibSin + ny * nibCos;
        const rx = rr, ry = rr * aspect;
        const denom = Math.max(1e-4, Math.hypot(rx * dotMaj, ry * dotMin));
        const ux = (rx * rx * dotMaj) / denom, uy = (ry * ry * dotMin) / denom;
        const ox = ux * nibCos - uy * nibSin, oy = ux * nibSin + uy * nibCos;
        left.push([x + ox, y + oy]);
        right.push([x - ox, y - oy]);
      } else {
        left.push([x + nx * rr, y + ny * rr]);
        right.push([x - nx * rr, y - ny * rr]);
      }
    }
    const startR = Math.max(0.5, (taperLen ? Math.max(0.5, r * Math.sqrt(0.03)) : r) * (pts[0][2] ?? 1));
    const endR = Math.max(0.5, (taperLen ? Math.max(0.5, r * Math.sqrt(0.03)) : r) * (pts.at(-1)[2] ?? 1));
    let d = `M${f(left[0][0])} ${f(left[0][1])}`;
    for (let i = 1; i < left.length; i++) d += `L${f(left[i][0])} ${f(left[i][1])}`;
    if (!flat) d += `A${f(endR)} ${f(endR)} 0 0 0 ${f(right.at(-1)[0])} ${f(right.at(-1)[1])}`;
    else d += `L${f(right.at(-1)[0])} ${f(right.at(-1)[1])}`;
    for (let i = right.length - 2; i >= 0; i--) d += `L${f(right[i][0])} ${f(right[i][1])}`;
    if (!flat) d += `A${f(startR)} ${f(startR)} 0 0 0 ${f(left[0][0])} ${f(left[0][1])}`;
    d += 'Z';
    const opAttr = opacity < 0.999 ? ` fill-opacity="${f(opacity)}"` : '';
    return `<path d="${d}" fill="${fillHex}"${opAttr}/>`;
  };

  /** Build SVG path data from either raw curve metadata or sampled polyline. */
  const strokePathD = (pts, rawPts, curve, smooth, closed = false) => {
    const z = closed ? 'Z' : '';
    if (rawPts && rawPts.length >= 3) {
      if (curve === 'cubic' && rawPts.length >= 4) {
        let d = `M${f(rawPts[0][0])} ${f(rawPts[0][1])}`;
        let i = 0;
        for (; i + 3 < rawPts.length; i += 3) {
          const [, c1, c2, p1] = [rawPts[i], rawPts[i + 1], rawPts[i + 2], rawPts[i + 3]];
          d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p1[0])} ${f(p1[1])}`;
        }
        const rem = rawPts.length - 1 - i;
        if (rem === 2) d += `Q${f(rawPts[i + 1][0])} ${f(rawPts[i + 1][1])} ${f(rawPts[i + 2][0])} ${f(rawPts[i + 2][1])}`;
        else if (rem === 1) d += `L${f(rawPts[i + 1][0])} ${f(rawPts[i + 1][1])}`;
        return d + z;
      }
      if (curve === 'quadratic') {
        let d = `M${f(rawPts[0][0])} ${f(rawPts[0][1])}`;
        let i = 0;
        for (; i + 2 < rawPts.length; i += 2) {
          d += `Q${f(rawPts[i + 1][0])} ${f(rawPts[i + 1][1])} ${f(rawPts[i + 2][0])} ${f(rawPts[i + 2][1])}`;
        }
        if (i + 1 < rawPts.length) d += `L${f(rawPts[i + 1][0])} ${f(rawPts[i + 1][1])}`;
        return d + z;
      }
      if (smooth || curve === 'catmull') {
        const segs = catmullToBezierSegments(rawPts, closed, typeof smooth === 'number' ? smooth : 0.5);
        if (segs.length) {
          return `M${f(segs[0].p0[0])} ${f(segs[0].p0[1])}` +
            segs.map((s) => `C${f(s.c1[0])} ${f(s.c1[1])} ${f(s.c2[0])} ${f(s.c2[1])} ${f(s.p1[0])} ${f(s.p1[1])}`).join('') + z;
        }
      }
    }
    return `M${f(pts[0][0])} ${f(pts[0][1])}` + pts.slice(1).map((p) => `L${f(p[0])} ${f(p[1])}`).join('') + z;
  };

  /** Emit SVG elements for a single stroke polyline with brush characteristics. */
  const renderSingleStroke = (pts, rawPts, op, brush, color, seed, overrideFill = null) => {
    const out = [];
    if (!pts.length) return out;
    const hex = overrideFill || rgbHex(color);
    const opacity = overrideFill ? Math.max(0, Math.min(1, brush.opacity)) : colorOpacity(color, brush.opacity);
    const opAttr = opacity < 0.999 ? ` opacity="${f(opacity)}"` : '';
    const r = Math.max(0.5, brush.size / 2);

    // Scribble brush: opaque overlapping short round-capped strokes
    if (brush.scribble) {
      const subSegs = generateScribbleSegments(pts, brush, seed ?? brush.seed ?? 1);
      if (!subSegs.length) return out;
      const byWidth = new Map();
      for (const [ax, ay, bx, by, rSub] of subSegs) {
        const sw = f(rSub * 2);
        let list = byWidth.get(sw);
        if (!list) { list = []; byWidth.set(sw, list); }
        list.push(`M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}`);
      }
      const opStrokeAttr = opacity < 0.999 ? ` stroke-opacity="${f(opacity)}"` : '';
      if (byWidth.size === 1) {
        const [[sw, list]] = byWidth.entries();
        out.push(`<path d="${list.join('')}" fill="none" stroke="${hex}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${opStrokeAttr}/>`);
      } else {
        const paths = [...byWidth.entries()].map(([sw, list]) => `<path d="${list.join('')}" stroke-width="${sw}"/>`).join('');
        out.push(`<g fill="none" stroke="${hex}" stroke-linecap="round" stroke-linejoin="round"${opAttr}>${paths}</g>`);
      }
      return out;
    }

    // Stamp-based brushes: dotted, splatter, sparkle
    if (brush.spacing) {
      const step = Math.max(1, brush.spacing * brush.size), star = brush.tip === 'star';
      const stamps = [];
      let carry = 0;
      const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, i) => [pts[i], p]);
      for (const [[ax, ay, ap = 1], [bx, by, bp = 1]] of segs) {
        const len = Math.hypot(bx - ax, by - ay);
        if (!stamps.length) stamps.push([ax, ay, ap]);
        let s = step - carry;
        for (; s <= len; s += step) {
          const u = len > 0 ? s / len : 0;
          stamps.push([ax + (bx - ax) * u, ay + (by - ay) * u, ap + (bp - ap) * u]);
        }
        carry = len - (s - step);
      }
      const parts = [];
      stamps.forEach(([sx, sy, pr = 1], k) => {
        const rnd = (j) => hash(k, j, seed ?? 1);
        if (brush.scatter) {
          const a = rnd(1) * 2 * Math.PI, dist = Math.sqrt(rnd(2)) * brush.scatter * brush.size;
          sx += Math.cos(a) * dist; sy += Math.sin(a) * dist;
        }
        const rr = Math.max(0.5, r * pr * (1 - (brush.sizeJitter || 0) * rnd(3)));
        if (star) {
          // 4-pointed sparkle star matching astroid shape
          const q = rr * 0.28;
          parts.push(`<path d="M${f(sx)} ${f(sy - rr)}Q${f(sx + q)} ${f(sy - q)} ${f(sx + rr)} ${f(sy)}Q${f(sx + q)} ${f(sy + q)} ${f(sx)} ${f(sy + rr)}Q${f(sx - q)} ${f(sy + q)} ${f(sx - rr)} ${f(sy)}Q${f(sx - q)} ${f(sy - q)} ${f(sx)} ${f(sy - rr)}Z"/>`);
        } else {
          parts.push(`<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(rr)}"/>`);
        }
      });
      if (parts.length) out.push(`<g fill="${hex}"${opAttr}>${parts.join('')}</g>`);
      return out;
    }

    // Single dot
    if (pts.length === 1) {
      const [x, y, pr = 1] = pts[0], rr = Math.max(0.5, r * pr);
      if (brush.tip === 'square') {
        out.push(`<rect x="${f(x - rr)}" y="${f(y - rr)}" width="${f(rr * 2)}" height="${f(rr * 2)}" fill="${hex}"${opAttr}/>`);
      } else {
        out.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill="${hex}"${opAttr}/>`);
      }
      return out;
    }

    // Rainbow brush: 6 parallel color bands
    if (brush.rainbow && !overrideFill) {
      const bandW = brush.size / 6;
      const gParts = [];
      for (let b = 0; b < 6; b++) {
        const offset = (-2.5 + b) * bandW;
        const shifted = pts.map((p, i) => {
          const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
          let tx = next[0] - prev[0], ty = next[1] - prev[1];
          const tl = Math.hypot(tx, ty) || 1;
          return [p[0] - (ty / tl) * offset, p[1] + (tx / tl) * offset];
        });
        const d = `M${f(shifted[0][0])} ${f(shifted[0][1])}` + shifted.slice(1).map((p) => `L${f(p[0])} ${f(p[1])}`).join('');
        gParts.push(`<path d="${d}" stroke="${RAINBOW_BANDS[b]}" stroke-width="${f(bandW * 1.15)}"/>`);
      }
      out.push(`<g fill="none" stroke-linecap="round" stroke-linejoin="round"${opAttr}>${gParts.join('')}</g>`);
      return out;
    }

    const hasPressure = pts.some((p) => p.length >= 3 && p[2] < 0.999);

    // Neon brush: glowing halo filter + white-hot core (variable-width ribbon when tapered or pressure-sensitive)
    if (brush.glow && !overrideFill) {
      const glowId = softBlurFilter(Math.max(1.5, brush.size * 0.55));
      const coreCol = rgbHex(color.slice(0, 3).map((v) => v + (255 - v) * 0.75));
      if (hasPressure || brush.taper > 0) {
        const glowRibbon = variableWidthRibbon(pts, { ...brush, size: brush.size * (1 + brush.glow) }, hex, 0.7);
        const coreRibbon = variableWidthRibbon(pts, { ...brush, size: brush.size * 0.85 }, coreCol, 1);
        out.push(`<g${opAttr}><g filter="url(#${glowId})">${glowRibbon}</g>${coreRibbon}</g>`);
      } else {
        const d = strokePathD(pts, rawPts, op.curve, op.smooth, !!op.closed);
        out.push(
          `<g fill="none" stroke-linecap="round" stroke-linejoin="round"${opAttr}>` +
          `<path d="${d}" stroke="${hex}" stroke-width="${f(brush.size * (1 + brush.glow))}" stroke-opacity="0.7" filter="url(#${glowId})"/>` +
          `<path d="${d}" stroke="${coreCol}" stroke-width="${f(brush.size * 0.85)}"/>` +
          `</g>`,
        );
      }
      return out;
    }

    const softFilter = !overrideFill && !brush.aliased && (brush.hardness ?? 0.9) < 0.65 && brush.size >= 4
      ? ` filter="url(#${softBlurFilter(Math.max(0.5, (1 - brush.hardness) * brush.size * 0.14))})"`
      : '';

    // Variable width (taper, Apple Pencil pressure, or flat nib calligraphy/highlighter)
    if ((brush.taper > 0 || hasPressure || brush.tip === 'flat') && !brush.dash) {
      const ribbon = variableWidthRibbon(pts, brush, hex, opacity);
      out.push(softFilter ? `<g${softFilter}>${ribbon}</g>` : ribbon);
      return out;
    }

    // Crisp vector stroke path
    const d = strokePathD(pts, rawPts, op.curve, op.smooth, !!op.closed);
    const cap = brush.tip === 'square' ? 'square' : 'round';
    const join = brush.tip === 'square' ? 'miter' : 'round';
    const dashAttr = brush.dash ? ` stroke-dasharray="${f(brush.dash[0] * brush.size)} ${f(brush.dash[1] * brush.size)}"` : '';
    const opStrokeAttr = opacity < 0.999 ? ` stroke-opacity="${f(opacity)}"` : '';
    const crispAttr = brush.aliased ? ' shape-rendering="crispEdges"' : '';
    out.push(`<path d="${d}" fill="none" stroke="${hex}" stroke-width="${f(brush.size)}" stroke-linecap="${cap}" stroke-linejoin="${join}"${dashAttr}${opStrokeAttr}${crispAttr}${softFilter}/>`);
    return out;
  };

  /** Emit SVG elements for a single layer op. */
  const renderOp = (op, layerElements, paper = null) => {
    const eraseWithMask = (cutouts) => {
      if (!cutouts.length) return [];
      if (paper && paper[3] > 0) {
        // On a solid-paper background layer, erasing restores paper color.
        const paperHex = rgbHex(paper), paperOp = colorOpacity(paper);
        const painted = cutouts.map((el) => el.replace(/#000000/g, paperHex));
        elementCount += painted.length;
        return paperOp < 0.999 ? [`<g opacity="${f(paperOp)}">${painted.join('')}</g>`] : painted;
      }
      if (!layerElements.length) return [];
      const mid = nextId('erase-mask');
      defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>${cutouts.join('')}</mask>`);
      const wrapped = `<g mask="url(#${mid})">${layerElements.join('')}</g>`;
      layerElements.length = 0;
      return [wrapped];
    };

    if (op.type === 'stroke') {
      if (op.brush?.erase) {
        const cutouts = [];
        op.strokes.forEach((pts, k) => {
          cutouts.push(...renderSingleStroke(pts, op.rawStrokes?.[k], op, op.brush, [0, 0, 0, 255], op.seeds?.[k], '#000000'));
        });
        return eraseWithMask(cutouts);
      }
      const els = [];
      op.strokes.forEach((pts, k) => {
        els.push(...renderSingleStroke(pts, op.rawStrokes?.[k], op, op.brush, op.color, op.seeds?.[k]));
      });
      elementCount += els.length;
      return els;
    }

    if (op.type === 'shape') {
      if (op.erase) {
        const cutouts = [];
        const eOp = Math.max(0, Math.min(1, op.brush?.opacity ?? 1));
        if (op.fill) cutouts.push(shapeElement(op.shape, op.args, ` fill="#000000"${eOp < 0.999 ? ` fill-opacity="${f(eOp)}"` : ''} stroke="none"`));
        if (op.outline) cutouts.push(shapeElement(op.shape, op.args, ` fill="none" stroke="#000000" stroke-width="${f(op.brush?.size ?? 3)}" stroke-linecap="round" stroke-linejoin="round"${eOp < 0.999 ? ` stroke-opacity="${f(eOp)}"` : ''}`));
        return eraseWithMask(cutouts);
      }
      const els = [];
      if (op.fill) {
        const fillOp = colorOpacity(op.color, op.brush?.opacity ?? 1);
        const attrs = ` fill="${rgbHex(op.color)}"${fillOp < 0.999 ? ` fill-opacity="${f(fillOp)}"` : ''} stroke="none"`;
        els.push(shapeElement(op.shape, op.args, attrs));
      }
      if (op.outline) {
        const oCol = op.outlineColor || op.color;
        const oBrush = op.outlineBrush || op.brush;
        if (oBrush?.scribble) {
          const g = shapeGeometry(op.shape, op.args, op.args.points);
          els.push(...renderSingleStroke(g.outline, null, op, oBrush, oCol, op.seed));
        } else {
          const strokeOp = colorOpacity(oCol, oBrush?.opacity ?? 1);
          const cap = oBrush?.tip === 'square' ? 'square' : 'round';
          const dashAttr = oBrush?.dash ? ` stroke-dasharray="${f(oBrush.dash[0] * oBrush.size)} ${f(oBrush.dash[1] * oBrush.size)}"` : '';
          const attrs = ` fill="none" stroke="${rgbHex(oCol)}" stroke-width="${f(oBrush?.size ?? 3)}" stroke-linecap="${cap}" stroke-linejoin="round"${dashAttr}${strokeOp < 0.999 ? ` stroke-opacity="${f(strokeOp)}"` : ''}`;
          els.push(shapeElement(op.shape, op.args, attrs));
        }
      }
      elementCount += els.length;
      return els;
    }

    if (op.type === 'gradient') {
      const gid = nextId('grad');
      const stopsXml = (op.stops || []).map((s) => {
        const opS = colorOpacity(s.color);
        return `<stop offset="${f(s.offset * 100)}%" stop-color="${rgbHex(s.color)}"${opS < 0.999 ? ` stop-opacity="${f(opS)}"` : ''}/>`;
      }).join('');
      if (op.gradientType === 'radial') {
        const frAttr = op.r0 > 0 ? ` fr="${f(op.r0)}"` : '';
        defs.push(`<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="${f(op.cx)}" cy="${f(op.cy)}" r="${f(op.r)}" fx="${f(op.cx)}" fy="${f(op.cy)}"${frAttr}>${stopsXml}</radialGradient>`);
      } else {
        defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${f(op.x0)}" y1="${f(op.y0)}" x2="${f(op.x1)}" y2="${f(op.y1)}">${stopsXml}</linearGradient>`);
      }
      const opAttr = (op.opacity ?? 1) < 0.999 ? ` fill-opacity="${f(op.opacity)}"` : '';
      const el = op.shape
        ? shapeElement(op.shape, op.shapeArgs, ` fill="url(#${gid})"${opAttr}`)
        : `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#${gid})"${opAttr}/>`;
      elementCount++;
      return [el];
    }

    if (op.type === 'text') {
      const layout = layoutText(op);
      const fillHex = rgbHex(op.color);
      const fillOp = colorOpacity(op.color, op.opacity ?? 1);
      if (textAsPath || op.font === 'pixel') {
        const parts = [];
        const strokeOpAttr = fillOp < 0.999 ? ` stroke-opacity="${f(fillOp)}"` : '';
        if (op.outlineColor && op.outlineWidth > 0) {
          const outHex = rgbHex(op.outlineColor), outOp = colorOpacity(op.outlineColor, op.opacity ?? 1);
          const outOpAttr = outOp < 0.999 ? ` stroke-opacity="${f(outOp)}"` : '';
          const d = layout.allStrokes.map((pts) => `M${f(pts[0][0])} ${f(pts[0][1])}` + pts.slice(1).map((p) => `L${f(p[0])} ${f(p[1])}`).join('')).join('');
          if (d) parts.push(`<path d="${d}" fill="none" stroke="${outHex}" stroke-width="${f(layout.strokePx + op.outlineWidth * 2)}" stroke-linecap="round" stroke-linejoin="round"${outOpAttr}/>`);
        }
        const d = layout.allStrokes.map((pts) => `M${f(pts[0][0])} ${f(pts[0][1])}` + pts.slice(1).map((p) => `L${f(p[0])} ${f(p[1])}`).join('')).join('');
        if (d) parts.push(`<path d="${d}" fill="none" stroke="${fillHex}" stroke-width="${f(layout.strokePx)}" stroke-linecap="round" stroke-linejoin="round"${strokeOpAttr}/>`);
        elementCount += parts.length;
        return parts;
      }
      const anchor = op.align === 'center' ? 'middle' : op.align === 'right' ? 'end' : 'start';
      const fam = op.fontFamily
        ? `"${op.fontFamily.replace(/"/g, '')}", system-ui, sans-serif`
        : op.font === 'serif' ? 'Georgia, "Noto Serif", serif'
          : op.font === 'mono' ? 'ui-monospace, "SF Mono", Consolas, monospace'
            : op.font === 'round' ? 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, sans-serif'
              : 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
      const weight = op.font === 'bold' ? '700' : op.font === 'round' ? '600' : '500';
      const rot = op.angle ? ` transform="rotate(${f(op.angle)} ${f(op.x)} ${f(op.y)})"` : '';
      const ls = op.letterSpacing != null ? ` letter-spacing="${f(op.letterSpacing)}"` : '';
      const opAttr = fillOp < 0.999 ? ` fill-opacity="${f(fillOp)}"` : '';
      let outlineAttrs = '';
      if (op.outlineColor && op.outlineWidth > 0) {
        const outOp = colorOpacity(op.outlineColor, op.opacity ?? 1);
        outlineAttrs = ` paint-order="stroke" stroke="${rgbHex(op.outlineColor)}" stroke-width="${f(op.outlineWidth * 2)}" stroke-linejoin="round"${outOp < 0.999 ? ` stroke-opacity="${f(outOp)}"` : ''}`;
      }
      const tspans = layout.lines.map((line, i) =>
        // dominant-baseline is repeated on each line: WebKit does not inherit it from <text>, and would hang the text a line too high.
        `<tspan x="${f(op.x)}" y="${f(op.y + i * layout.stepY)}" dominant-baseline="hanging">${esc(line || ' ')}</tspan>`,
      ).join('');
      elementCount++;
      return [`<text x="${f(op.x)}" y="${f(op.y)}" font-family="${esc(fam)}" font-size="${f(layout.s)}" font-weight="${weight}" text-anchor="${anchor}" direction="auto" dominant-baseline="hanging" fill="${fillHex}"${opAttr}${outlineAttrs}${ls}${rot}>${tspans}</text>`];
    }

    if (op.type === 'erase') {
      const cutouts = [];
      if (op.shape) {
        const eOp = Math.max(0, Math.min(1, op.brush?.opacity ?? 1));
        cutouts.push(shapeElement(op.shape, op.args, ` fill="#000000"${eOp < 0.999 ? ` fill-opacity="${f(eOp)}"` : ''}`));
      }
      if (op.strokes) {
        op.strokes.forEach((pts, k) => {
          cutouts.push(...renderSingleStroke(pts, op.rawStrokes?.[k], op, op.brush, [0, 0, 0, 255], op.seeds?.[k], '#000000'));
        });
      }
      return eraseWithMask(cutouts);
    }

    if (op.type === 'effect') {
      if (!layerElements.length) return [];
      const fid = nextId('fx');
      const fxCol = rgbHex(op.color);
      const fxOp = colorOpacity(op.color, op.opacity ?? 1);
      const dx = +(op.dx || 0), dy = +(op.dy || 0), sz = Math.max(0, +(op.size || 0)), bl = Math.max(0, +(op.blur || 0));
      const steps = [];
      let cur = 'SourceAlpha';
      if (dx !== 0 || dy !== 0) {
        steps.push(`<feOffset in="${cur}" dx="${f(dx)}" dy="${f(dy)}" result="off"/>`);
        cur = 'off';
      }
      if (sz > 0) {
        steps.push(`<feMorphology in="${cur}" operator="dilate" radius="${f(sz)}" result="dil"/>`);
        cur = 'dil';
      }
      const blurStd = bl > 0 ? bl * 0.6 : op.effect === 'shadow' ? Math.max(1, sz * 0.6 || 2) : op.effect === 'glow' ? Math.max(1, sz * 0.5) : 0;
      if (blurStd > 0) {
        steps.push(`<feGaussianBlur in="${cur}" stdDeviation="${f(blurStd)}" result="blr"/>`);
        cur = 'blr';
      }
      steps.push(`<feFlood flood-color="${fxCol}" flood-opacity="${f(fxOp)}" result="col"/>`);
      steps.push(`<feComposite in="col" in2="${cur}" operator="in" result="fx"/>`);
      steps.push('<feMerge><feMergeNode in="fx"/><feMergeNode in="SourceGraphic"/></feMerge>');
      // The region is the canvas plus the reach of the effect: a box relative to the painted shape would clip a wide glow around a small one.
      const reach = Math.ceil(sz + blurStd * 3 + Math.max(Math.abs(dx), Math.abs(dy))) + 2;
      defs.push(`<filter id="${fid}" filterUnits="userSpaceOnUse" x="${-reach}" y="${-reach}" width="${W + 2 * reach}" height="${H + 2 * reach}">${steps.join('')}</filter>`);
      const wrapped = `<g filter="url(#${fid})">${layerElements.join('')}</g>`;
      layerElements.length = 0;
      return [wrapped];
    }

    return [];
  };

  /** Render one layer's inner SVG content (vector or raster fallback). */
  const buildLayerContent = (layer) => {
    const useVector = mode === 'vector' || (mode === 'auto' && isVectorLayer(layer));
    if (!useVector) {
      const png = encodePNG(W, H, layerPixels(layer));
      elementCount++;
      return {
        vector: false,
        content: `<image href="data:image/png;base64,${png.toString('base64')}" x="0" y="0" width="${W}" height="${H}"/>`,
      };
    }
    if (mode === 'vector' && !isVectorLayer(layer)) {
      const traced = vectorizeRGBA(layerPixels(layer), W, H, f);
      elementCount += traced.length;
      return { vector: true, content: traced.join('') };
    }

    const els = [];
    if (layer.paper && layer.paper[3] > 0) {
      const op = colorOpacity(layer.paper);
      els.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${rgbHex(layer.paper)}"${op < 0.999 ? ` fill-opacity="${f(op)}"` : ''}/>`);
      elementCount++;
    }
    const ops = layer.ops || [];
    let i = 0;
    while (i < ops.length) {
      const op = ops[i];
      if (op.alphaLock && els.length) {
        // Group consecutive alpha-locked ops and mask them by the prior silhouette on this layer.
        const locked = [];
        while (i < ops.length && ops[i].alphaLock) {
          locked.push(...renderOp(ops[i], locked, layer.paper));
          i++;
        }
        const maskId = nextId('alock');
        const whiteFilter = ensureAlphaToWhite();
        defs.push(`<mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><g filter="url(#${whiteFilter})">${els.join('')}</g></mask>`);
        els.push(`<g mask="url(#${maskId})">${locked.join('')}</g>`);
      } else {
        els.push(...renderOp(op, els, layer.paper));
        i++;
      }
    }
    return { vector: true, content: els.join('') };
  };

  let vectorLayers = 0, rasterLayers = 0;
  const body = [];
  let activeBaseMaskId = null;
  let activeBaseVisible = false;

  canvas.layers.forEach((layer, idx) => {
    const isClipped = !!layer.clipToBelow && idx > 0;
    if (!layer.visible && !includeHidden) {
      if (!isClipped) { activeBaseMaskId = null; activeBaseVisible = false; }
      return;
    }
    if (isClipped && !activeBaseVisible && !includeHidden) return;

    const { vector, content } = buildLayerContent(layer);
    if (vector) vectorLayers++; else rasterLayers++;

    const id = slugId(layer.name, idx);
    const attrs = [`id="${esc(id)}"`, `data-layer="${esc(layer.name)}"`];
    if (!layer.visible) attrs.push('display="none"');
    if (layer.opacity < 0.999) attrs.push(`opacity="${f(layer.opacity)}"`);
    const bm = cssBlendMode(layer.blendMode);
    if (bm) attrs.push(`style="mix-blend-mode:${bm}"`);

    // Check if any upper layer clips to this non-clipped base layer.
    const hasClippedChild = !isClipped && idx + 1 < canvas.layers.length && canvas.layers[idx + 1].clipToBelow;
    if (!isClipped) {
      activeBaseVisible = layer.visible && layer.opacity > 0;
      if (hasClippedChild && content) {
        const baseRefId = nextId('base');
        const maskId = nextId('clip');
        const whiteFilter = ensureAlphaToWhite();
        defs.push(`<g id="${baseRefId}">${content}</g>`);
        defs.push(`<mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><use href="#${baseRefId}" filter="url(#${whiteFilter})"${layer.opacity < 0.999 ? ` opacity="${f(layer.opacity)}"` : ''}/></mask>`);
        activeBaseMaskId = maskId;
        body.push(`<g ${attrs.join(' ')}><use href="#${baseRefId}"/></g>`);
        return;
      }
      activeBaseMaskId = null;
      body.push(`<g ${attrs.join(' ')}>${content}</g>`);
    } else {
      const maskAttr = activeBaseMaskId ? ` mask="url(#${activeBaseMaskId})"` : '';
      body.push(`<g ${attrs.join(' ')}${maskAttr}>${content}</g>`);
    }
  });

  const titleXml = opts.subject ? `\n  <title>${esc(opts.subject)}</title>` : '';
  const defsXml = defs.length ? `\n  <defs>\n    ${defs.join('\n    ')}\n  </defs>` : '';
  const bodyXml = body.length ? `\n  ${body.join('\n  ')}` : '';
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${titleXml}${defsXml}${bodyXml}\n</svg>\n`;

  return { svg, stats: { width: W, height: H, layers: body.length, vectorLayers, rasterLayers, elements: elementCount, mode } };
}

/**
 * Export a multi-frame animation as a looping CSS-keyframe animated SVG.
 */
export function exportAnimationSVG(frames, blank, fps, opts = {}) {
  const W = blank.width, H = blank.height, n = frames.length;
  const dur = n / fps;
  const loops = opts.loops === 0 || opts.loops == null ? 'infinite' : String(opts.loops);
  const allDefs = [];
  const frameGroups = [];
  let totalElements = 0;

  frames.forEach((fr, fi) => {
    const c = fr ?? blank;
    const prefix = `f${fi + 1}-`;
    const { svg, stats } = exportCanvasSVG(c, { ...opts, subject: undefined });
    totalElements += stats.elements;
    // Namespace all IDs per frame so <defs> never collide across frames.
    let inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    inner = inner
      .replace(/\bid="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`)
      .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`)
      .replace(/href="#([^"]+)"/g, (_, id) => `href="#${prefix}${id}"`);
    const defMatch = inner.match(/<defs>([\s\S]*?)<\/defs>/);
    if (defMatch) {
      allDefs.push(defMatch[1].trim());
      inner = inner.replace(/<defs>[\s\S]*?<\/defs>/, '');
    }
    frameGroups.push(`<g class="dm-frame dm-f${fi}">${inner.trim()}</g>`);
  });

  const pct = (i) => ((i / n) * 100).toFixed(3);
  const rules = [
    `.dm-frame{opacity:0;animation:dm-play ${dur.toFixed(3)}s steps(1,end) ${loops}}`,
    `@keyframes dm-play{0%{opacity:1}${pct(1)}%{opacity:0}100%{opacity:0}}`,
    ...Array.from({ length: n }, (_, i) => `.dm-f${i}{animation-delay:${(i / fps).toFixed(4)}s}`),
  ];
  const titleXml = opts.subject ? `\n  <title>${esc(opts.subject)}</title>` : '';
  const defsXml = allDefs.length ? `\n  <defs>\n    ${allDefs.join('\n    ')}\n  </defs>` : '';
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${titleXml}\n  <style>${rules.join('')}</style>${defsXml}\n  ${frameGroups.join('\n  ')}\n</svg>\n`;
  return { svg, stats: { width: W, height: H, frames: n, fps, duration: +dur.toFixed(2), elements: totalElements, mode: opts.mode || 'auto' } };
}
