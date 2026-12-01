// Reference tracing: measure shapes and lines in a reference image so the agent can paint them precisely
// (a lightbox for master studies). Nothing here paints; it only returns coordinates and colours.

/** Ramer-Douglas-Peucker polyline simplification. */
export function simplifyPath(pts, eps) {
  if (pts.length < 3 || eps <= 0) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let best = -1, bestD = eps;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Morphological closing (square kernel) of a w*h mask in place: bridges gaps narrower than 2r. */
function closeMask(m, w, h, r) {
  if (r <= 0) return;
  const tmp = new Uint8Array(w * h);
  const pass = (src, dst, horizontal, want) => {
    // want=1: dilate (any set in window), want=0: erode (all set in window)
    const n = horizontal ? w : h, lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      const idx = (i) => (horizontal ? l * w + i : i * w + l);
      let run = 0; // count of `want` pixels inside the sliding window
      for (let i = 0; i < Math.min(r, n); i++) if (src[idx(i)] === want) run++;
      for (let i = 0; i < n; i++) {
        if (i + r < n && src[idx(i + r)] === want) run++;
        if (i - r - 1 >= 0 && src[idx(i - r - 1)] === want) run--;
        dst[idx(i)] = run > 0 ? want : 1 - want;
      }
    }
  };
  pass(m, tmp, true, 1); pass(tmp, m, false, 1);
  pass(m, tmp, true, 0); pass(tmp, m, false, 0);
}

/** Fill enclosed holes of a w*h mask in place (anything not reachable from the border becomes inside). */
function fillHoles(m, w, h) {
  const out = new Uint8Array(w * h), queue = new Int32Array(w * h);
  let tail = 0;
  const seed = (i) => { if (!m[i] && !out[i]) { out[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  for (let head = 0; head < tail; head++) {
    const p = queue[head], x = p % w;
    if (x > 0) seed(p - 1); if (x < w - 1) seed(p + 1); if (p >= w) seed(p - w); if (p + w < w * h) seed(p + w);
  }
  for (let i = 0; i < m.length; i++) if (!out[i]) m[i] = 1;
}

/**
 * Flood-fill the region of similar colour around (sx, sy) and return its outer contour.
 * The mask is closed (gaps under `close` px bridged) and its holes filled first, so eyes, ink lines and
 * highlights inside a shape do not pull the outline inward: the result is one clean silhouette.
 * @returns {{ points: number[][], color: string, area: number, bbox: number[], holes: number } | null}
 */
export function traceRegion(img, sx, sy, { tolerance = 40, simplify = 2, close = 3 } = {}) {
  const { width: W, height: H, data } = img;
  sx = Math.round(sx); sy = Math.round(sy);
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
  const o = (sy * W + sx) * 4, sr = data[o], sg = data[o + 1], sb = data[o + 2];
  const tol2 = tolerance * tolerance;
  const mask = new Uint8Array(W * H), queue = new Int32Array(W * H);
  let head = 0, tail = 0, area = 0, r = 0, g = 0, b = 0;
  let minX = sx, maxX = sx, minY = sy, maxY = sy;
  mask[sy * W + sx] = 1; queue[tail++] = sy * W + sx;
  while (head < tail) {
    const p = queue[head++], x = p % W, y = (p - x) / W, q = p * 4;
    area++; r += data[q]; g += data[q + 1]; b += data[q + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    for (const n of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) {
      if (n < 0 || mask[n]) continue;
      const k = n * 4, dr = data[k] - sr, dg = data[k + 1] - sg, db = data[k + 2] - sb;
      if (dr * dr + dg * dg + db * db <= tol2) { mask[n] = 1; queue[tail++] = n; }
    }
  }
  // Clean silhouette in a padded local box: close small gaps, then fill holes.
  const c = Math.max(0, Math.round(close)), pad = c + 1;
  const ox = minX - pad, oy = minY - pad, w = maxX - minX + 1 + 2 * pad, h = maxY - minY + 1 + 2 * pad;
  const m = new Uint8Array(w * h);
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) m[(y - oy) * w + x - ox] = mask[y * W + x];
  closeMask(m, w, h, c);
  let before = 0, after = 0;
  for (let i = 0; i < m.length; i++) before += m[i];
  fillHoles(m, w, h);
  for (let i = 0; i < m.length; i++) after += m[i];
  // Clip back to the image so the outline never leaves the reference.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = x + ox, gy = y + oy;
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) m[y * w + x] = 0;
  }
  // Moore-neighbour trace of the outer boundary, starting at the top-left pixel of the region.
  let start = -1;
  for (let i = 0; i < m.length && start < 0; i++) if (m[i]) start = i;
  const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  const pts = [];
  const s0x = start % w, s0y = (start - s0x) / w;
  let cx = s0x, cy = s0y, dir = 7;
  const limit = after * 4 + 8;
  for (let step = 0; step < limit; step++) {
    pts.push([cx + ox, cy + oy]);
    let found = false;
    for (let i = 0; i < 8; i++) {
      const d = (dir + 6 + i) % 8, nx = cx + DX[d], ny = cy + DY[d];
      if (inside(nx, ny)) { cx = nx; cy = ny; dir = d; found = true; break; }
    }
    if (!found || (cx === s0x && cy === s0y && pts.length > 2)) break;
  }
  return { points: simplifyPath(pts, simplify), color: hex(r / area, g / area, b / area), area, bbox: [minX, minY, maxX, maxY], holes: after - before };
}

/** Zhang-Suen thinning of a binary mask (in place). */
function thin(m, w, h) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  let changed = true;
  const del = [];
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!m[y * w + x]) continue;
        const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
        const B = p.reduce((s, v) => s + v, 0);
        if (B < 2 || B > 6) continue;
        let A = 0;
        for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) A++;
        if (A !== 1) continue;
        if (pass === 0 ? (p[0] && p[2] && p[4]) || (p[2] && p[4] && p[6]) : (p[0] && p[2] && p[6]) || (p[0] && p[4] && p[6])) continue;
        del.push(y * w + x);
      }
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
    }
  }
}

/**
 * Extract dark ink lines inside `area` as simplified polylines (centre lines) with their average width.
 * @returns {{ lines: number[][][], width: number, ink: string }}
 */
export function traceLines(img, area, { threshold = 80, simplify = 1.5, minLength = 10, maxLines = 120 } = {}) {
  const { width: W, height: H, data } = img;
  const x0 = Math.max(0, Math.floor(area.x)), y0 = Math.max(0, Math.floor(area.y));
  const w = Math.min(W - x0, Math.ceil(area.width)), h = Math.min(H - y0, Math.ceil(area.height));
  if (w <= 2 || h <= 2) return { lines: [], width: 0, ink: '#000000' };
  const m = new Uint8Array(w * h);
  let dark = 0, r = 0, g = 0, b = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = ((y0 + y) * W + x0 + x) * 4;
    if (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2] < threshold && data[k + 3] > 128) {
      m[y * w + x] = 1; dark++; r += data[k]; g += data[k + 1]; b += data[k + 2];
    }
  }
  thin(m, w, h);
  const nb = (x, y) => {
    const out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[ny * w + nx]) out.push(ny * w + nx);
    }
    return out;
  };
  const seen = new Uint8Array(w * h), lines = [];
  let skeleton = 0;
  const walk = (s) => {
    const path = [];
    let cur = s;
    while (cur >= 0) {
      seen[cur] = 1;
      const x = cur % w, y = (cur - x) / w;
      path.push([x + x0, y + y0]);
      const next = nb(x, y).find((n) => !seen[n]);
      cur = next ?? -1;
    }
    return path;
  };
  // Endpoints first so open lines are walked end to end, then whatever is left (closed loops).
  const order = [];
  for (let i = 0; i < m.length; i++) if (m[i]) { skeleton++; const x = i % w; if (nb(x, (i - x) / w).length === 1) order.push(i); }
  for (let i = 0; i < m.length; i++) if (m[i]) order.push(i);
  for (const s of order) {
    if (seen[s]) continue;
    const path = walk(s);
    if (path.length < minLength) continue;
    lines.push({ len: path.length, pts: simplifyPath(path, simplify) });
  }
  lines.sort((a, b) => b.len - a.len);
  return { lines: lines.slice(0, maxLines).map((l) => l.pts), width: skeleton ? +(dark / skeleton).toFixed(1) : 0, ink: dark ? hex(r / dark, g / dark, b / dark) : '#000000' };
}
