// Spline/Bezier curve builders, extended shape geometry, and O(W*H) Euclidean distance layer effects.

const TAU = Math.PI * 2;
const deg = (d) => (+d * Math.PI) / 180;

function rotPt(cx, cy, x, y, rad) {
  if (!rad) return [x, y];
  const dx = x - cx, dy = y - cy, c = Math.cos(rad), s = Math.sin(rad);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

function toPt(p) {
  if (Array.isArray(p)) return p.length >= 3 && p[2] != null ? [+p[0], +p[1], Math.max(0.05, Math.min(1, +p[2]))] : [+p[0], +p[1]];
  return p?.pressure != null ? [+p.x, +p.y, Math.max(0.05, Math.min(1, +p.pressure))] : [+p.x, +p.y];
}

const samePt = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-3;

/**
 * Drop repeated points and remember where they were: a point given twice in a row is a sharp corner
 * (a hair tip, a collar point) inside an otherwise smooth curve. A closed path that ends on its first
 * point is only an explicit closure, not a corner.
 */
function dedupeCorners(pts, closed) {
  const clean = [pts[0]], corner = [false];
  for (let i = 1; i < pts.length; i++) {
    if (samePt(pts[i], clean.at(-1))) corner[clean.length - 1] = true;
    else { clean.push(pts[i]); corner.push(false); }
  }
  if (closed && clean.length > 2 && samePt(clean[0], clean.at(-1))) {
    if (corner.pop()) corner[0] = true;
    clean.pop();
  }
  return { clean, corner };
}

/** The smooth runs between corners (each shares its end points with its neighbours), or null when there is no corner. */
function cornerRuns(clean, corner, closed) {
  const n = clean.length;
  const at = [];
  for (let i = 0; i < n; i++) if (corner[i] && (closed || (i > 0 && i < n - 1))) at.push(i);
  if (!at.length || n < 3) return null;
  const runs = [];
  if (closed) {
    for (let k = 0; k < at.length; k++) {
      const from = at[k], to = at[(k + 1) % at.length];
      const run = [clean[from]];
      for (let i = (from + 1) % n; ; i = (i + 1) % n) { run.push(clean[i]); if (i === to) break; }
      runs.push(run);
    }
  } else {
    const cuts = [0, ...at, n - 1];
    for (let k = 0; k + 1 < cuts.length; k++) runs.push(clean.slice(cuts[k], cuts[k + 1] + 1));
  }
  return runs;
}

/**
 * Centripetal Catmull-Rom spline passing smoothly through every point (preserving optional 3rd pressure coordinate).
 * A point repeated twice in a row stays a sharp corner: the curve is smooth up to it and smooth again after it.
 */
export function smoothPolyline(points, closed = false, tension = 0.5) {
  const pts = points.map(toPt);
  const hasP = pts.some((p) => p.length >= 3);
  const norm = (p) => (hasP ? [p[0], p[1], p[2] ?? 1] : [p[0], p[1]]);
  if (pts.length < (closed ? 3 : 2)) return pts;
  if (!closed && pts.length === 2) return pts;
  // Deduplicate adjacent identical points so knot intervals never collapse to zero.
  const { clean, corner } = dedupeCorners(pts.map(norm), closed);
  const n = clean.length;
  if (n < (closed ? 3 : 2)) return clean;
  if (!closed && n === 2) return clean;
  const runs = cornerRuns(clean, corner, closed);
  if (runs) {
    const joined = [];
    for (const run of runs) {
      const part = run.length < 3 ? run : smoothPolyline(run, false, tension);
      for (let i = joined.length ? 1 : 0; i < part.length; i++) joined.push(part[i]);
    }
    if (closed) joined.pop(); // a closed path leaves the return to its first point to the caller, as below
    return joined;
  }

  const at = (i) => {
    if (closed) return clean[((i % n) + n) % n];
    if (i < 0) return hasP ? [2 * clean[0][0] - clean[1][0], 2 * clean[0][1] - clean[1][1], clean[0][2]] : [2 * clean[0][0] - clean[1][0], 2 * clean[0][1] - clean[1][1]];
    if (i >= n) return hasP ? [2 * clean[n - 1][0] - clean[n - 2][0], 2 * clean[n - 1][1] - clean[n - 2][1], clean[n - 1][2]] : [2 * clean[n - 1][0] - clean[n - 2][0], 2 * clean[n - 1][1] - clean[n - 2][1]];
    return clean[i];
  };

  const alpha = Math.max(0.01, Math.min(1, Number.isFinite(+tension) ? +tension : 0.5));
  const out = [];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const dt = (a, b) => Math.max(0.5, Math.hypot(b[0] - a[0], b[1] - a[1])) ** alpha;
    const t0 = 0, t1 = t0 + dt(p0, p1), t2 = t1 + dt(p1, p2), t3 = t2 + dt(p2, p3);
    const dist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(4, Math.min(48, Math.ceil(dist / 2)));
    const start = i === 0 ? 0 : 1;
    for (let s = start; s <= steps; s++) {
      if (closed && i === segCount - 1 && s === steps) continue;
      const t = t1 + ((t2 - t1) * s) / steps;
      const lerp = (a, b, ta, tb) => {
        const w = tb === ta ? 0 : (t - ta) / (tb - ta);
        return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
      };
      const A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3);
      const B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3);
      const xy = lerp(B1, B2, t1, t2);
      if (hasP) {
        const u = s / steps;
        xy.push(Math.max(0.05, Math.min(1, p1[2] + (p2[2] - p1[2]) * u)));
      }
      out.push(xy);
    }
  }
  return out;
}

/** Sample quadratic [p0, cp, p1, ...] or cubic [p0, cp1, cp2, p1, ...] Bezier chains into polylines (preserving optional pressure). */
export function bezierPolyline(points, kind = 'cubic') {
  const pts = points.map(toPt);
  const hasP = pts.some((p) => p.length >= 3);
  if (pts.length <= 2) return pts;
  if (kind === 'catmull') return smoothPolyline(pts, false);
  const quad = kind === 'quadratic' || pts.length === 3;
  const out = [hasP ? [pts[0][0], pts[0][1], pts[0][2] ?? 1] : [pts[0][0], pts[0][1]]];
  if (quad) {
    for (let i = 0; i + 2 < pts.length; i += 2) {
      const [p0, c, p1] = [pts[i], pts[i + 1], pts[i + 2]];
      const approx = Math.hypot(c[0] - p0[0], c[1] - p0[1]) + Math.hypot(p1[0] - c[0], p1[1] - c[1]);
      const steps = Math.max(6, Math.min(64, Math.ceil(approx / 2)));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        const pt = [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]];
        if (hasP) pt.push(Math.max(0.05, Math.min(1, (p0[2] ?? 1) * u + (p1[2] ?? 1) * t)));
        out.push(pt);
      }
    }
    if ((pts.length - 1) % 2 === 1) {
      const last = pts.at(-1);
      out.push(hasP ? [last[0], last[1], last[2] ?? 1] : [last[0], last[1]]);
    }
    return out;
  }
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const [p0, c1, c2, p1] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]];
    const approx = Math.hypot(c1[0] - p0[0], c1[1] - p0[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(p1[0] - c2[0], p1[1] - c2[1]);
    const steps = Math.max(8, Math.min(72, Math.ceil(approx / 2)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, u = 1 - t;
      const pt = [
        u ** 3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p1[0],
        u ** 3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p1[1],
      ];
      if (hasP) pt.push(Math.max(0.05, Math.min(1, (p0[2] ?? 1) * u + (p1[2] ?? 1) * t)));
      out.push(pt);
    }
  }
  const rem = (pts.length - 1) % 3;
  if (rem === 2) {
    const [p0, c, p1] = [pts.at(-3), pts.at(-2), pts.at(-1)];
    for (let s = 1; s <= 16; s++) {
      const t = s / 16, u = 1 - t;
      const pt = [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]];
      if (hasP) pt.push(Math.max(0.05, Math.min(1, (p0[2] ?? 1) * u + (p1[2] ?? 1) * t)));
      out.push(pt);
    }
  } else if (rem === 1) {
    const last = pts.at(-1);
    out.push(hasP ? [last[0], last[1], last[2] ?? 1] : [last[0], last[1]]);
  }
  return out;
}

/** Convert Catmull-Rom control points to cubic Bezier segments [{ p0, c1, c2, p1 }] for clean native SVG paths. */
export function catmullToBezierSegments(points, closed = false, tension = 0.5) {
  const pts = points.map((p) => (Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y]));
  if (!pts.length) return [];
  const { clean, corner } = dedupeCorners(pts, closed);
  const n = clean.length;
  if (n < 2) return [];
  // Same corners as smoothPolyline, so the SVG path matches the painted one.
  const runs = cornerRuns(clean, corner, closed);
  if (runs) {
    return runs.flatMap((run) => (run.length < 3
      ? [{ p0: run[0], c1: run[0], c2: run[1], p1: run[1] }]
      : catmullToBezierSegments(run, false, tension)));
  }
  const at = (i) => {
    if (closed) return clean[((i % n) + n) % n];
    if (i < 0) return [2 * clean[0][0] - clean[1][0], 2 * clean[0][1] - clean[1][1]];
    if (i >= n) return [2 * clean[n - 1][0] - clean[n - 2][0], 2 * clean[n - 1][1] - clean[n - 2][1]];
    return clean[i];
  };
  const alpha = Math.max(0.01, Math.min(1, Number.isFinite(+tension) ? +tension : 0.5));
  const segCount = closed ? n : n - 1;
  const out = [];
  for (let i = 0; i < segCount; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const d1 = Math.max(1e-3, Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) ** alpha;
    const d2 = Math.max(1e-3, Math.hypot(p2[0] - p1[0], p2[1] - p1[1])) ** alpha;
    const d3 = Math.max(1e-3, Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) ** alpha;
    const a1 = 2 * d1 * d1 + 3 * d1 * d2 + d2 * d2;
    const b1 = 3 * d1 * (d1 + d2);
    const c1 = [
      (d1 * d1 * p2[0] - d2 * d2 * p0[0] + a1 * p1[0]) / b1,
      (d1 * d1 * p2[1] - d2 * d2 * p0[1] + a1 * p1[1]) / b1,
    ];
    const a2 = 2 * d3 * d3 + 3 * d3 * d2 + d2 * d2;
    const b2 = 3 * d3 * (d3 + d2);
    const c2 = [
      (d3 * d3 * p1[0] - d2 * d2 * p3[0] + a2 * p2[0]) / b2,
      (d3 * d3 * p1[1] - d2 * d2 * p3[1] + a2 * p2[1]) / b2,
    ];
    out.push({ p0: p1, c1, c2, p1: p2 });
  }
  return out;
}

/**
 * Build a list of symmetry point-transform descriptors for Procreate Drawing Assist.
 * Each descriptor has { mapPoint(pt), rotateDeg, reflect }. The first is always identity.
 */
export function symmetryTransforms(sym, W, H) {
  if (!sym || sym.mode === 'off') {
    return [{ mapPoint: (p) => p, rotateDeg: 0, reflect: false }];
  }
  const cx = sym.cx != null ? +sym.cx : W / 2;
  const cy = sym.cy != null ? +sym.cy : H / 2;
  const axisDeg = +(sym.angle || 0);
  const axisRad = deg(axisDeg);
  const ca = Math.cos(axisRad), sa = Math.sin(axisRad);

  const makeTransform = (localFn, rotateDeg, reflect) => ({
    rotateDeg,
    reflect,
    mapPoint: (p) => {
      const dx = p[0] - cx, dy = p[1] - cy;
      // Rotate into symmetry-local frame
      const lx = dx * ca + dy * sa, ly = -dx * sa + dy * ca;
      const [nx, ny] = localFn(lx, ly);
      // Rotate back to canvas frame
      const rx = cx + nx * ca - ny * sa, ry = cy + nx * sa + ny * ca;
      return p.length >= 3 ? [rx, ry, p[2]] : [rx, ry];
    },
  });

  if (sym.mode === 'vertical') {
    return [
      makeTransform((x, y) => [x, y], 0, false),
      makeTransform((x, y) => [-x, y], 0, true),
    ];
  }
  if (sym.mode === 'horizontal') {
    return [
      makeTransform((x, y) => [x, y], 0, false),
      makeTransform((x, y) => [x, -y], 0, true),
    ];
  }
  if (sym.mode === 'quadrant') {
    return [
      makeTransform((x, y) => [x, y], 0, false),
      makeTransform((x, y) => [-x, y], 0, true),
      makeTransform((x, y) => [x, -y], 0, true),
      makeTransform((x, y) => [-x, -y], 180, false),
    ];
  }
  if (sym.mode === 'radial') {
    const slices = Math.max(2, Math.min(24, Math.round(+(sym.slices ?? 6))));
    const list = [];
    for (let k = 0; k < slices; k++) {
      const aDeg = (360 * k) / slices, a = deg(aDeg), c = Math.cos(a), s = Math.sin(a);
      list.push(makeTransform((x, y) => [x * c - y * s, x * s + y * c], aDeg, false));
      if (sym.mirror) {
        list.push(makeTransform((x, y) => {
          const mx = -x;
          return [mx * c - y * s, mx * s + y * c];
        }, aDeg, true));
      }
    }
    return list;
  }
  return [{ mapPoint: (p) => p, rotateDeg: 0, reflect: false }];
}

/**
 * Build fill/outline geometry for rectangle, rounded_rectangle, ellipse, arc or polygon.
 * Supports optional rotation `angle` (degrees) and `smooth` (closed spline on polygon).
 */
export function buildShapeGeometry(shape, a, poly = a?.points) {
  const rad = a?.angle ? deg(a.angle) : 0;
  if (shape === 'ellipse') {
    const { cx, cy, rx, ry } = a;
    if ([cx, cy, rx, ry].some((v) => !Number.isFinite(+v)) || +rx <= 0 || +ry <= 0) throw new Error('ellipse needs positive cx, cy, rx, ry');
    const n = Math.max(24, Math.ceil((Math.PI * (+rx + +ry)) / 2));
    const ring = Array.from({ length: n + 1 }, (_, i) => {
      const th = (i / n) * TAU;
      return rotPt(+cx, +cy, +cx + +rx * Math.cos(th), +cy + +ry * Math.sin(th), rad);
    });
    if (!rad) return { ellipse: [+cx, +cy, +rx, +ry], polygon: ring.slice(0, n), outline: ring };
    return { rotatedEllipse: [+cx, +cy, +rx, +ry, rad], polygon: ring.slice(0, n), outline: ring };
  }
  if (shape === 'rectangle') {
    const { x, y, width: w, height: h } = a;
    if ([x, y, w, h].some((v) => !Number.isFinite(+v))) throw new Error('rectangle needs x, y, width, height');
    const cx = +x + +w / 2, cy = +y + +h / 2;
    const corners = [[+x, +y], [+x + +w, +y], [+x + +w, +y + +h], [+x, +y + +h]].map(([px, py]) => rotPt(cx, cy, px, py, rad));
    return { polygon: corners, outline: [...corners, corners[0]] };
  }
  if (shape === 'rounded_rectangle') {
    const { x, y, width: w, height: h } = a;
    if ([x, y, w, h].some((v) => !Number.isFinite(+v)) || +w <= 0 || +h <= 0) throw new Error('rounded_rectangle needs positive x, y, width, height');
    const r = Math.max(0, Math.min(+w / 2, +h / 2, Number.isFinite(+(a.radius ?? a.rx)) ? +(a.radius ?? a.rx) : Math.min(+w, +h) * 0.2));
    if (r <= 0) return buildShapeGeometry('rectangle', a);
    const cx = +x + +w / 2, cy = +y + +h / 2;
    const seg = Math.max(6, Math.ceil((Math.PI * r) / 3));
    const centers = [
      [+x + +w - r, +y + r, -Math.PI / 2, 0],
      [+x + +w - r, +y + +h - r, 0, Math.PI / 2],
      [+x + r, +y + +h - r, Math.PI / 2, Math.PI],
      [+x + r, +y + r, Math.PI, Math.PI * 1.5],
    ];
    const pts = [];
    for (const [ox, oy, a0, a1] of centers) {
      for (let i = 0; i <= seg; i++) {
        const th = a0 + ((a1 - a0) * i) / seg;
        pts.push(rotPt(cx, cy, ox + r * Math.cos(th), oy + r * Math.sin(th), rad));
      }
    }
    return { polygon: pts, outline: [...pts, pts[0]] };
  }
  if (shape === 'arc') {
    const { cx, cy, rx } = a;
    const ry = Number.isFinite(+a.ry) ? +a.ry : +rx;
    const start = Number.isFinite(+a.startAngle) ? +a.startAngle : 0;
    const end = Number.isFinite(+a.endAngle) ? +a.endAngle : 180;
    if ([cx, cy, rx, ry].some((v) => !Number.isFinite(+v)) || +rx <= 0 || +ry <= 0) throw new Error('arc needs cx, cy, rx (and optional ry, startAngle, endAngle)');
    const span = end - start;
    const n = Math.max(12, Math.ceil((Math.abs(deg(span)) * (+rx + +ry)) / 3));
    const curve = Array.from({ length: n + 1 }, (_, i) => {
      const th = deg(start + (span * i) / n);
      return rotPt(+cx, +cy, +cx + +rx * Math.cos(th), +cy + +ry * Math.sin(th), rad);
    });
    const closeMode = a.close ?? (a.fill ? 'chord' : false);
    if (closeMode === 'pie') {
      const polyPts = [[+cx, +cy], ...curve];
      return { polygon: polyPts, outline: [...polyPts, polyPts[0]] };
    }
    if (closeMode === 'chord' || closeMode === true) {
      return { polygon: curve, outline: [...curve, curve[0]] };
    }
    return { polygon: curve.length >= 3 ? curve : [...curve, [+cx, +cy]], outline: curve, openOutline: true };
  }
  if (shape !== 'polygon') throw new Error('shape must be rectangle, rounded_rectangle, ellipse, arc or polygon');
  if (!Array.isArray(poly) || poly.length < 3) throw new Error('polygon needs at least 3 points');
  const raw = poly.map((p) => (Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y]));
  let pts = a?.smooth ? smoothPolyline(raw, true, typeof a.smooth === 'number' ? a.smooth : 0.5) : raw;
  if (rad) {
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    pts = pts.map(([px, py]) => rotPt(mx, my, px, py, rad));
  }
  return { polygon: pts, outline: [...pts, pts[0]] };
}

/** 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, O(n)). */
function edt1d(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/** Exact 2D Euclidean distance to painted pixels (alpha > 0), with sub-pixel boundary offset for smooth outlines. */
export function alphaDistanceField(rgba, W, H) {
  const INF = 1e12, N = W * H;
  const grid = new Float64Array(N);
  let any = false;
  for (let i = 0; i < N; i++) {
    const a = rgba[i * 4 + 3];
    if (a >= 250) { grid[i] = 0; any = true; }
    else if (a > 0) { const edge = 0.5 * (1 - a / 255); grid[i] = edge * edge; any = true; }
    else grid[i] = INF;
  }
  if (!any) return null;
  const maxDim = Math.max(W, H);
  const f = new Float64Array(maxDim), d = new Float64Array(maxDim), z = new Float64Array(maxDim + 1);
  const v = new Int32Array(maxDim);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = grid[y * W + x];
    edt1d(f, d, v, z, H);
    for (let y = 0; y < H; y++) grid[y * W + x] = d[y];
  }
  const out = new Float32Array(N);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) f[x] = grid[row + x];
    edt1d(f, d, v, z, W);
    for (let x = 0; x < W; x++) out[row + x] = Math.sqrt(d[x]);
  }
  return out;
}

/** Separable O(W*H) running-sum box blur on a 1-channel Float32Array alpha mask. */
export function blurAlpha(mask, W, H, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return mask;
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  const win = 2 * r + 1;
  // Two passes of box blur approximate a clean Gaussian halo/shadow.
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? mask : out;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + Math.max(0, Math.min(W - 1, k))];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = sum / win;
        const sub = Math.max(0, x - r), add = Math.min(W - 1, x + r + 1);
        sum += src[row + add] - src[row + sub];
      }
    }
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[Math.max(0, Math.min(H - 1, k)) * W + x];
      for (let y = 0; y < H; y++) {
        out[y * W + x] = sum / win;
        const sub = Math.max(0, y - r), add = Math.min(H - 1, y + r + 1);
        sum += tmp[add * W + x] - tmp[sub * W + x];
      }
    }
  }
  return out;
}

/**
 * Render an 'outline' (sticker border), 'shadow' (drop shadow) or 'glow' (outer halo) RGBA buffer from `srcRGBA`.
 * Returns the effect pixels alone (caller can place them on a lower layer or composite `srcRGBA` over them).
 */
export function renderLayerEffect(srcRGBA, W, H, { effect = 'outline', size = 6, blur = 0, dx = 0, dy = 0, color = [255, 255, 255, 255], opacity = 1 } = {}) {
  const N = W * H, out = new Uint8ClampedArray(N * 4);
  const kOp = Math.max(0, Math.min(1, +opacity)) * (color[3] / 255);
  if (kOp <= 0) return out;

  // Optionally shift source alpha first for drop shadows.
  let work = srcRGBA;
  const ix = Math.round(+dx || 0), iy = Math.round(+dy || 0);
  if (ix !== 0 || iy !== 0) {
    work = new Uint8ClampedArray(N * 4);
    for (let y = 0; y < H; y++) {
      const sy = y - iy;
      if (sy < 0 || sy >= H) continue;
      for (let x = 0; x < W; x++) {
        const sx = x - ix;
        if (sx < 0 || sx >= W) continue;
        work[(y * W + x) * 4 + 3] = srcRGBA[(sy * W + sx) * 4 + 3];
      }
    }
  }

  const rad = Math.max(0, +size || 0);
  let alpha = new Float32Array(N);
  if (rad > 0) {
    const dist = alphaDistanceField(work, W, H);
    if (!dist) return out;
    const soft = effect === 'glow' ? Math.max(1, rad) : 1;
    for (let i = 0; i < N; i++) {
      if (effect === 'glow' && blur <= 0) {
        alpha[i] = dist[i] <= 0 ? 1 : dist[i] >= rad ? 0 : (1 - dist[i] / rad) ** 1.6;
      } else {
        alpha[i] = Math.max(0, Math.min(1, (rad + 0.5 - dist[i]) / Math.min(1, soft)));
      }
    }
  } else {
    let any = false;
    for (let i = 0; i < N; i++) { const a = work[i * 4 + 3] / 255; alpha[i] = a; if (a > 0) any = true; }
    if (!any) return out;
  }

  const blurPx = blur > 0 ? blur : effect === 'shadow' ? Math.max(2, rad || 4) : 0;
  if (blurPx > 0) alpha = blurAlpha(alpha, W, H, blurPx);

  for (let i = 0; i < N; i++) {
    const a = Math.round(Math.max(0, Math.min(1, alpha[i] * kOp)) * 255);
    if (a <= 0) continue;
    const o = i * 4;
    out[o] = color[0]; out[o + 1] = color[1]; out[o + 2] = color[2]; out[o + 3] = a;
  }
  return out;
}
