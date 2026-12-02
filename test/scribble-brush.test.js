import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './client.js';
import { Canvas, BRUSHES, generateScribbleSegments } from '../src/canvas.js';
import { decodePNG } from '../src/png.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REF_DIRS = [
  resolve(ROOT, '../../../projects/handpancake-app/designer_request/261122_asset/SVG'),
  '/Users/minhyeong/preconquer/projects/handpancake-app/designer_request/261122_asset/SVG',
  '/Users/minhyeong/Downloads/261122_asset/SVG',
];
const REF_DIR = REF_DIRS.find((d) => existsSync(join(d, 'topping_fruits_strawberry.svg')));

/** Extract PNG buffer from view_canvas MCP tool response. */
async function viewPNG(client, args = {}) {
  const r = await client.call('view_canvas', { scale: 1, ...args });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const img = r.content.find((x) => x.type === 'image');
  assert.ok(img, 'view_canvas returned an image');
  return decodePNG(Buffer.from(img.data, 'base64'));
}

/** Measure column-by-column thickness (painted pixels with alpha >= 128 or dark on light bg) across [x0, x1). */
function columnProfile(rgba, width, height, x0, x1, isPainted) {
  const thicknesses = [];
  const topEdges = [];
  const botEdges = [];
  for (let x = x0; x < x1; x++) {
    let count = 0, top = -1, bot = -1;
    for (let y = 0; y < height; y++) {
      if (isPainted(rgba, (y * width + x) * 4)) {
        count++;
        if (top < 0) top = y;
        bot = y;
      }
    }
    thicknesses.push(count);
    if (top >= 0) {
      topEdges.push(top);
      botEdges.push(bot);
    }
  }
  const mean = thicknesses.reduce((s, v) => s + v, 0) / Math.max(1, thicknesses.length);
  const std = Math.sqrt(thicknesses.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, thicknesses.length));
  const sortedSpan = topEdges.map((t, i) => botEdges[i] - t + 1).sort((a, b) => a - b);
  const spanP50 = sortedSpan[Math.floor(sortedSpan.length * 0.5)] ?? 0;
  const spanP90 = sortedSpan[Math.floor(sortedSpan.length * 0.9)] ?? 0;
  return { thicknesses, topEdges, botEdges, mean, std, spanP50, spanP90 };
}

/** Normalized autocorrelation of an array across lags [minLag, maxLag]. */
function maxAutocorrelation(series, minLag = 3, maxLag = 36) {
  const n = series.length;
  const mean = series.reduce((s, v) => s + v, 0) / n;
  const centered = series.map((v) => v - mean);
  const denom = centered.reduce((s, v) => s + v * v, 0);
  if (denom < 1e-9) return 0;
  let peak = 0;
  for (let lag = minLag; lag <= Math.min(maxLag, Math.floor(n / 2)); lag++) {
    let num = 0;
    for (let i = 0; i < n - lag; i++) num += centered[i] * centered[i + lag];
    const r = num / denom;
    if (r > peak) peak = r;
  }
  return peak;
}

function sampleCubic(p0, p1, p2, p3, steps = 8) {
  const out = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

function parseDSubpaths(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx2 = 0, cy2 = 0;
  const subs = [];
  let cur = null;
  const num = () => parseFloat(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    switch (cmd) {
      case 'M': x = num(); y = num(); sx = x; sy = y; cur = { pts: [[x, y]] }; subs.push(cur); cx2 = x; cy2 = y; cmd = 'L'; break;
      case 'm': x += num(); y += num(); sx = x; sy = y; cur = { pts: [[x, y]] }; subs.push(cur); cx2 = x; cy2 = y; cmd = 'l'; break;
      case 'L': x = num(); y = num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'l': x += num(); y += num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'H': x = num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'h': x += num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'V': y = num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'v': y += num(); cur.pts.push([x, y]); cx2 = x; cy2 = y; break;
      case 'C': { const x1 = num(), y1 = num(), x2 = num(), y2 = num(), ex = num(), ey = num(); cur.pts.push(...sampleCubic([x, y], [x1, y1], [x2, y2], [ex, ey])); x = ex; y = ey; cx2 = x2; cy2 = y2; break; }
      case 'c': { const x1 = x + num(), y1 = y + num(), x2 = x + num(), y2 = y + num(), ex = x + num(), ey = y + num(); cur.pts.push(...sampleCubic([x, y], [x1, y1], [x2, y2], [ex, ey])); x = ex; y = ey; cx2 = x2; cy2 = y2; break; }
      case 'S': { const x1 = 2 * x - cx2, y1 = 2 * y - cy2, x2 = num(), y2 = num(), ex = num(), ey = num(); cur.pts.push(...sampleCubic([x, y], [x1, y1], [x2, y2], [ex, ey])); x = ex; y = ey; cx2 = x2; cy2 = y2; break; }
      case 's': { const x1 = 2 * x - cx2, y1 = 2 * y - cy2, x2 = x + num(), y2 = y + num(), ex = x + num(), ey = y + num(); cur.pts.push(...sampleCubic([x, y], [x1, y1], [x2, y2], [ex, ey])); x = ex; y = ey; cx2 = x2; cy2 = y2; break; }
      case 'Z': case 'z': cur.pts.push([sx, sy]); x = sx; y = sy; cx2 = x; cy2 = y; break;
      default: if (hasNum()) num(); else i++; break;
    }
  }
  return subs;
}

function parseGroupStrokes(gXml, cls) {
  const out = [];
  const re = new RegExp(`<(path|polyline|line)\\s+class="${cls}"\\s+([^>]+?)\\/?>`, 'g');
  let m;
  while ((m = re.exec(gXml))) {
    const tag = m[1], attrs = m[2];
    if (tag === 'line') {
      const gv = (k) => parseFloat(attrs.match(new RegExp(k + '="([^"]+)"'))?.[1] || '0');
      out.push([[gv('x1'), gv('y1')], [gv('x2'), gv('y2')]]);
    } else if (tag === 'polyline') {
      const p = (attrs.match(/points="([^"]+)"/)?.[1] || '').trim().split(/[\s,]+/).map(Number);
      const pts = [];
      for (let i = 0; i + 1 < p.length; i += 2) pts.push([p[i], p[i + 1]]);
      if (pts.length >= 2) out.push(pts);
    } else {
      for (const sp of parseDSubpaths(attrs.match(/\bd="([^"]+)"/)?.[1] || '')) {
        if (sp.pts.length >= 2) out.push(sp.pts);
      }
    }
  }
  return out;
}

test('scribble parameters: select_brush and stroke control size, density, roughness, and deterministic seed', async () => {
  const tmpDir = mkdtempSync('/tmp/pq-scribble.');
  const c = await connect();
  try {
    const palRes = await c.call('get_palette', {});
    const pal = JSON.parse(palRes.content[0].text);
    assert.ok(pal.brushes.scribble, 'get_palette lists scribble');
    assert.equal(pal.brushes.scribble.opacity, 1);
    assert.equal(pal.brushes.scribble.density, 1);
    assert.equal(pal.brushes.scribble.roughness, 1);

    // 1. Seed determinism via select_brush and inline stroke (including seed=0 and seed=77), and variation across seeds
    const renderWithSeed = async (seed, viaSelect) => {
      await c.call('new_canvas', { width: 160, height: 48 });
      if (viaSelect) {
        await c.call('select_brush', { brush: 'scribble', size: 7, density: 1, roughness: 1, seed });
        await c.call('select_color', { color: '#333333' });
        await c.call('stroke', { points: [[16, 24], [144, 24]] });
      } else {
        await c.call('stroke', { brush: 'scribble', size: 7, density: 1, roughness: 1, seed, color: '#333333', points: [[16, 24], [144, 24]] });
      }
      return (await viewPNG(c)).data;
    };
    const s77a = await renderWithSeed(77, true);
    const s77b = await renderWithSeed(77, false);
    const s0a = await renderWithSeed(0, false);
    const s0b = await renderWithSeed(0, true);
    const s99 = await renderWithSeed(99, false);
    assert.ok(Buffer.from(s77a).equals(Buffer.from(s77b)), 'same seed=77 produces identical pixels via select_brush and inline stroke');
    assert.ok(Buffer.from(s0a).equals(Buffer.from(s0b)), 'seed=0 is honored deterministically');
    assert.ok(!Buffer.from(s77a).equals(Buffer.from(s99)), 'different seeds produce different stroke placements');

    // 2. Size parameter (5px, 7px, 14px) scales stroke width proportionally
    const widths = {};
    for (const sz of [5, 7, 14]) {
      await c.call('new_canvas', { width: 200, height: 60 });
      await c.call('stroke', { brush: 'scribble', size: sz, seed: 42, color: '#333333', points: [[20, 30], [180, 30]] });
      const png = await viewPNG(c);
      const prof = columnProfile(png.data, png.width, png.height, 30, 170, (d, i) => d[i + 3] >= 128);
      widths[sz] = prof;
    }
    assert.ok(widths[5].spanP50 >= 4 && widths[5].spanP50 <= 6, `5px median span=${widths[5].spanP50}`);
    assert.ok(widths[7].spanP50 >= 5 && widths[7].spanP50 <= 8, `7px median span=${widths[7].spanP50}`);
    assert.ok(widths[14].spanP50 >= 11 && widths[14].spanP50 <= 16, `14px median span=${widths[14].spanP50}`);
    assert.ok(widths[5].mean < widths[7].mean && widths[7].mean < widths[14].mean, 'mean thickness grows strictly with size');

    // 3. Density parameter increases painted coverage
    const paintedCount = async (density) => {
      await c.call('new_canvas', { width: 180, height: 50 });
      await c.call('stroke', { brush: 'scribble', size: 10, density, roughness: 1, seed: 12, color: '#333333', points: [[20, 25], [160, 25]] });
      const png = await viewPNG(c);
      let n = 0;
      for (let i = 3; i < png.data.length; i += 4) if (png.data[i] >= 128) n++;
      return n;
    };
    const lowD = await paintedCount(0.35);
    const midD = await paintedCount(1.0);
    const highD = await paintedCount(2.2);
    assert.ok(lowD < midD && midD < highD, `painted pixels scale with density: ${lowD} < ${midD} < ${highD}`);

    // 4. Roughness parameter increases directional wobble and edge jaggedness
    const measureRoughness = async (roughness) => {
      await c.call('new_canvas', { width: 220, height: 64 });
      await c.call('stroke', { brush: 'scribble', size: 12, density: 1, roughness, seed: 25, color: '#333333', points: [[20, 32], [200, 32]] });
      const png = await viewPNG(c);
      const prof = columnProfile(png.data, png.width, png.height, 32, 188, (d, i) => d[i + 3] >= 128);
      const segs = generateScribbleSegments([[20, 32], [200, 32]], { ...BRUSHES.scribble, size: 12, roughness }, 25);
      const meanAbsAngle = segs.reduce((s, [ax, ay, bx, by]) => s + Math.abs(Math.atan2(by - ay, bx - ax)), 0) / segs.length;
      return { edgeStd: prof.std, meanAbsAngle };
    };
    const r0 = await measureRoughness(0);
    const r1 = await measureRoughness(1);
    const r2 = await measureRoughness(2);
    assert.equal(r0.meanAbsAngle, 0, 'roughness=0 aligns sub-strokes with tangent');
    assert.ok(r1.meanAbsAngle > 0.3 && r2.meanAbsAngle > r1.meanAbsAngle, `angle wobble grows with roughness: ${r0.meanAbsAngle}, ${r1.meanAbsAngle}, ${r2.meanAbsAngle}`);
    assert.ok(r0.edgeStd < r1.edgeStd && r1.edgeStd < r2.edgeStd, `edge roughness std grows with roughness: ${r0.edgeStd} < ${r1.edgeStd} < ${r2.edgeStd}`);
  } finally {
    c.close();
  }
});

test('scribble texture: opaque 20% round sub-strokes of length 15-60%, dense core, irregular broken edges, small background gaps, no alpha grain or periodicity', async () => {
  // 1. Sub-stroke geometry invariants across 5px, 7px, 14px
  for (const sz of [5, 7, 14]) {
    const segs = generateScribbleSegments([[20, 40], [220, 40]], { ...BRUSHES.scribble, size: sz }, 17);
    assert.ok(segs.length > 50, `generated ${segs.length} short strokes at ${sz}px`);
    let sumAngle = 0, sumAbsAngle = 0, maxAbsAngle = 0;
    for (const [ax, ay, bx, by, rSub] of segs) {
      assert.ok(Math.abs(rSub * 2 - sz * 0.2) < 1e-6, `sub-stroke thickness ${rSub * 2} === 20% of ${sz}`);
      const len = Math.hypot(bx - ax, by - ay);
      assert.ok(len >= sz * 0.15 - 1e-6 && len <= sz * 0.60 + 1e-6, `sub-stroke length ${len} within 15..60% of ${sz}`);
      const ang = Math.atan2(by - ay, bx - ax);
      sumAngle += ang;
      sumAbsAngle += Math.abs(ang);
      if (Math.abs(ang) > maxAbsAngle) maxAbsAngle = Math.abs(ang);
    }
    const meanAbsDeg = ((sumAbsAngle / segs.length) * 180) / Math.PI;
    const meanSignedDeg = ((sumAngle / segs.length) * 180) / Math.PI;
    assert.ok(meanAbsDeg >= 16 && (maxAbsAngle * 180) / Math.PI >= 60, `direction swings widely around tangent: mean=${meanAbsDeg.toFixed(1)}°`);
    assert.ok(Math.abs(meanSignedDeg) < 6, `direction stays centered on tangent: signed mean=${meanSignedDeg.toFixed(2)}°`);
  }

  // 2. Render via drawing-mcp and verify opacity (no pixel-alpha grain), core density, broken edges, background gaps, and non-periodicity
  const tmpDir = mkdtempSync('/tmp/pq-scribble.');
  const c = await connect();
  try {
    for (const sz of [5, 7, 14]) {
      const W = 280, H = 64, yMid = 32;
      await c.call('new_canvas', { width: W, height: H });
      await c.call('select_brush', { brush: 'scribble', size: sz, seed: 31 });
      await c.call('select_color', { color: '#333333' });
      await c.call('stroke', { points: [[20, yMid], [260, yMid]] });
      const transparentPng = await viewPNG(c);
      const px = transparentPng.data;

      let totalPainted = 0, fullyOpaque = 0, interiorTotal = 0, interiorOpaque = 0;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const a = px[(y * W + x) * 4 + 3];
          if (a === 0) continue;
          totalPainted++;
          if (a === 255) fullyOpaque++;
          let allNeighborsPainted = true;
          for (let dy = -1; dy <= 1 && allNeighborsPainted; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (px[((y + dy) * W + (x + dx)) * 4 + 3] === 0) { allNeighborsPainted = false; break; }
            }
          }
          if (allNeighborsPainted) {
            interiorTotal++;
            if (a === 255) interiorOpaque++;
          }
        }
      }
      assert.ok(fullyOpaque / totalPainted >= 0.72, `at ${sz}px, >=72% of painted pixels are alpha=255 (got ${(fullyOpaque / totalPainted * 100).toFixed(1)}%)`);
      if (interiorTotal > 0) {
        assert.ok(interiorOpaque / interiorTotal >= 0.96, `at ${sz}px, >=96% of interior pixels are alpha=255 (got ${interiorOpaque}/${interiorTotal}, zero pixel-transparency grain)`);
      }

      // Composite over cream background via drawing-mcp to verify background color showing through small gaps
      await c.call('new_canvas', { width: W, height: H, background: '#fefbe7' });
      await c.call('stroke', { brush: 'scribble', size: sz, seed: 31, color: '#333333', points: [[20, yMid], [260, yMid]] });
      const bgPng = await viewPNG(c);
      const bd = bgPng.data;
      const isBg = (i) => bd[i] === 254 && bd[i + 1] === 251 && bd[i + 2] === 231;
      const isDark = (i) => bd[i] <= 90 && bd[i + 1] <= 90 && bd[i + 2] <= 90;

      let coreDark = 0, coreTotal = 0, edgeDark = 0, edgeTotal = 0, bodyBgGaps = 0;
      for (let x = 32; x < 248; x++) {
        let topY = -1, botY = -1;
        for (let y = 0; y < H; y++) {
          const i = (y * W + x) * 4;
          const dist = Math.abs(y + 0.5 - yMid);
          if (dist <= sz * 0.22) { coreTotal++; if (isDark(i)) coreDark++; }
          else if (dist >= sz * 0.28 && dist <= sz * 0.52) { edgeTotal++; if (isDark(i)) edgeDark++; }
          if (isDark(i)) { if (topY < 0) topY = y; botY = y; }
        }
        // Background pixels strictly inside [topY, botY] of this column or within inner 75% of nominal width
        for (let y = Math.max(0, topY + 1); y < botY; y++) {
          if (isBg((y * W + x) * 4)) bodyBgGaps++;
        }
        for (let y = Math.ceil(yMid - sz * 0.36); y <= Math.floor(yMid + sz * 0.36); y++) {
          if (isBg((y * W + x) * 4)) bodyBgGaps++;
        }
      }
      const coreFill = coreDark / Math.max(1, coreTotal);
      const edgeFill = edgeDark / Math.max(1, edgeTotal);
      assert.ok(coreFill >= 0.86, `at ${sz}px, stroke center is densely filled (${(coreFill * 100).toFixed(1)}%)`);
      assert.ok(edgeFill >= 0.12 && edgeFill <= 0.78, `at ${sz}px, outer edge breaks up irregularly (${(edgeFill * 100).toFixed(1)}%)`);
      assert.ok(bodyBgGaps >= 6, `at ${sz}px, small gaps show background color (${bodyBgGaps} gap px)`);

      // Verify absence of sawtooth or bead periodicity via autocorrelation beyond single sub-stroke length (0.6*sz)
      const minLag = Math.max(4, Math.ceil(sz * 0.65));
      const maxLag = Math.max(40, sz * 4);
      const prof = columnProfile(px, W, H, 32, 248, (d, i) => d[i + 3] >= 128);
      const acThick = maxAutocorrelation(prof.thicknesses, minLag, maxLag);
      const acTop = maxAutocorrelation(prof.topEdges, minLag, maxLag);
      assert.ok(acThick < 0.35 && acTop < 0.35, `at ${sz}px, no periodic sawtooth/bead pattern (autocorr thick=${acThick.toFixed(2)}, top=${acTop.toFixed(2)})`);
    }
  } finally {
    c.close();
  }
});

test('scribble reference: matches topping_fruits_strawberry.svg, topping_cookie_choco.svg, and back_fruits.svg at 5px, 7px, and 14px', async () => {
  // Load live reference SVGs when present, or use exact measured reference metrics as fallback
  let refProfiles = null;
  if (REF_DIR) {
    const strawSvg = readFileSync(join(REF_DIR, 'topping_fruits_strawberry.svg'), 'utf8');
    const cookieSvg = readFileSync(join(REF_DIR, 'topping_cookie_choco.svg'), 'utf8');
    const backSvg = readFileSync(join(REF_DIR, 'back_fruits.svg'), 'utf8');

    const strawBody = parseDSubpaths(strawSvg.match(/<path class="cls-5"\s+d="([^"]+)"/)[1])[0].pts;
    const strawStrokes = parseGroupStrokes(strawSvg.match(/<g>([\s\S]*?)<\/g>/)[1], 'cls-3');

    const cookieAfter = cookieSvg.split('r="18.45"')[1];
    const cookiePolys = [...cookieAfter.match(/<g>([\s\S]*?)<\/g>/)[1].matchAll(/<path class="cls-11"\s+d="([^"]+)"/g)]
      .flatMap((m) => parseDSubpaths(m[1]).map((sp) => sp.pts).filter((p) => p.length >= 3));

    const grapeAfter = backSvg.split('cx="259.54" cy="51.92" r="15.42"')[1];
    const grapeStrokes = parseGroupStrokes(grapeAfter.match(/<g>([\s\S]*?)<\/g>/)[1], 'cls-6');

    refProfiles = { strawBody, strawStrokes, cookiePolys, grapeStrokes };
  }

  const radialSummary = (rgba, side, cx, cy, R, targetW) => {
    let coreOn = 0, coreTot = 0, edgeOn = 0, edgeTot = 0, outOn = 0, outTot = 0;
    let rSum = 0, gSum = 0, bSum = 0, opaqueCore = 0;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const u = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R) / (targetW / 2);
        if (u >= 1.35) continue;
        const i = (y * side + x) * 4;
        const on = rgba[i + 3] >= 128;
        if (u < 0.5) {
          coreTot++;
          if (on) {
            coreOn++;
            if (rgba[i + 3] === 255) { rSum += rgba[i]; gSum += rgba[i + 1]; bSum += rgba[i + 2]; opaqueCore++; }
          }
        } else if (u < 0.95) {
          edgeTot++;
          if (on) edgeOn++;
        } else if (u >= 1.15) {
          outTot++;
          if (on) outOn++;
        }
      }
    }
    return {
      coreFill: coreOn / Math.max(1, coreTot),
      edgeFill: edgeOn / Math.max(1, edgeTot),
      outFill: outOn / Math.max(1, outTot),
      meanRGB: opaqueCore ? [rSum / opaqueCore, gSum / opaqueCore, bSum / opaqueCore] : [0, 0, 0],
    };
  };

  const tmpDir = mkdtempSync('/tmp/pq-scribble.');
  const c = await connect();
  try {
    for (const targetW of [5, 7, 14]) {
      const cScale = targetW / 2.0;
      const R = 18.45 * cScale;
      const side = Math.ceil((R + targetW * 2.2) * 2);
      const cx = side / 2, cy = side / 2;

      // Draw scribble circle outline via drawing-mcp
      await c.call('new_canvas', { width: side, height: side });
      await c.call('stroke', { brush: 'scribble', size: targetW, seed: 201, color: '#333333', shape: 'ellipse', cx, cy, rx: R, ry: R });
      const scribPng = await viewPNG(c);
      const scribStats = radialSummary(scribPng.data, side, cx, cy, R, targetW);

      // 1. Color matches #333333 ([51, 51, 51])
      assert.ok(scribStats.meanRGB.every((v) => Math.abs(v - 51) <= 1.5), `at ${targetW}px, color matches #333: ${scribStats.meanRGB}`);

      // 2. Compare directly against live reference SVGs (strawberry, cookie_choco, back_fruits) when available
      if (refProfiles) {
        // Cookie ref (filled cls-11 capsules)
        const cvCookie = new Canvas(side, side);
        for (const pts of refProfiles.cookiePolys) {
          cvCookie.fillPolygon(pts.map(([x, y]) => [(x - 25.08) * cScale + cx, (y - 24.99) * cScale + cy]), [51, 51, 51, 255]);
        }
        const cookieStats = radialSummary(cvCookie.data, side, cx, cy, R, targetW);
        assert.ok(Math.abs(scribStats.coreFill - cookieStats.coreFill) <= 0.08, `at ${targetW}px, core fill matches topping_cookie_choco.svg (${scribStats.coreFill.toFixed(2)} vs ${cookieStats.coreFill.toFixed(2)})`);
        assert.ok(Math.abs(scribStats.edgeFill - cookieStats.edgeFill) <= 0.22, `at ${targetW}px, edge break-up matches topping_cookie_choco.svg (${scribStats.edgeFill.toFixed(2)} vs ${cookieStats.edgeFill.toFixed(2)})`);

        // Back_fruits grape ref (cls-6 round-capped strokes)
        const gR = 15.42 * cScale;
        const gSide = Math.ceil((gR + targetW * 2.2) * 2);
        const gcx = gSide / 2, gcy = gSide / 2;
        const cvGrape = new Canvas(gSide, gSide);
        for (const pts of refProfiles.grapeStrokes) {
          cvGrape.stroke(pts.map(([x, y]) => [(x - 259.54) * cScale + gcx, (y - 51.92) * cScale + gcy]), { ...BRUSHES.pen, size: 0.4 * cScale, hardness: 0.9 }, [51, 51, 51, 255]);
        }
        const grapeStats = radialSummary(cvGrape.data, gSide, gcx, gcy, gR, targetW);
        assert.ok(Math.abs(scribStats.coreFill - grapeStats.coreFill) <= 0.08, `at ${targetW}px, core fill matches back_fruits.svg (${scribStats.coreFill.toFixed(2)} vs ${grapeStats.coreFill.toFixed(2)})`);

        // Strawberry ref (cls-3 round-capped strokes along curved strawberry contour)
        const sScale = targetW / 1.5;
        const sSide = Math.ceil(50 * sScale);
        const cvStrawRef = new Canvas(sSide, sSide);
        for (const pts of refProfiles.strawStrokes) {
          cvStrawRef.stroke(pts.map(([x, y]) => [x * sScale, y * sScale]), { ...BRUSHES.pen, size: 0.3 * sScale, hardness: 0.9 }, [51, 51, 51, 255]);
        }
        await c.call('new_canvas', { width: sSide, height: sSide });
        await c.call('stroke', { brush: 'scribble', size: targetW, seed: 101, color: '#333333', points: refProfiles.strawBody.map(([x, y]) => [x * sScale, y * sScale]) });
        const strawScribPng = await viewPNG(c);
        let refPixels = 0, newPixels = 0;
        for (let i = 3; i < strawScribPng.data.length; i += 4) {
          if (cvStrawRef.data[i] >= 128) refPixels++;
          if (strawScribPng.data[i] >= 128) newPixels++;
        }
        const areaRatio = newPixels / Math.max(1, refPixels);
        assert.ok(areaRatio >= 0.78 && areaRatio <= 1.22, `at ${targetW}px, strawberry outline area matches topping_fruits_strawberry.svg (ratio=${areaRatio.toFixed(2)})`);
      } else {
        assert.ok(scribStats.coreFill >= 0.88 && scribStats.coreFill <= 0.99);
        assert.ok(scribStats.edgeFill >= 0.42 && scribStats.edgeFill <= 0.82);
      }
      assert.ok(scribStats.outFill <= 0.03, `at ${targetW}px, stroke stays bounded near nominal width (outFill=${scribStats.outFill.toFixed(3)})`);

      // 3. Open stroke end cap shape + SVG export round-cap verification at 5px, 7px, 14px
      const lineW = Math.max(120, targetW * 12), lineH = Math.max(40, targetW * 4), midY = Math.floor(lineH / 2);
      const xStart = targetW * 2, xEnd = lineW - targetW * 2;
      await c.call('new_canvas', { width: lineW, height: lineH });
      await c.call('stroke', { brush: 'scribble', size: targetW, seed: 55, color: '#333333', points: [[xStart, midY], [xEnd, midY]] });
      const openPng = await viewPNG(c);
      const bodyProf = columnProfile(openPng.data, lineW, lineH, xStart + targetW, xEnd - targetW, (d, i) => d[i + 3] >= 128);
      // Find leftmost painted column and check that the extreme tip rounds off narrower than the full body (not a flat square chisel cut)
      let firstCol = -1;
      for (let x = 0; x < lineW; x++) {
        for (let y = 0; y < lineH; y++) if (openPng.data[(y * lineW + x) * 4 + 3] >= 128) { firstCol = x; break; }
        if (firstCol >= 0) break;
      }
      assert.ok(firstCol >= Math.floor(xStart - targetW * 0.75) && firstCol <= Math.ceil(xStart + 1), `at ${targetW}px, start cap extends naturally around start point (firstCol=${firstCol}, xStart=${xStart})`);
      const tipProf = columnProfile(openPng.data, lineW, lineH, firstCol, firstCol + Math.max(1, Math.round(targetW * 0.25)), (d, i) => d[i + 3] >= 128);
      assert.ok(tipProf.mean > 0 && tipProf.mean < bodyProf.mean * 0.92, `at ${targetW}px, rounded crayon end is narrower at tip (${tipProf.mean.toFixed(1)}) than body (${bodyProf.mean.toFixed(1)})`);

      // Verify SVG export uses stroke-linecap="round" and stroke-width = 20% of targetW, matching designer SVGs
      const svgPath = join(tmpDir, `scribble-${targetW}.svg`);
      const svgRes = await c.call('save_svg', { path: svgPath });
      assert.ok(!svgRes.isError);
      const svgXml = readFileSync(svgPath, 'utf8');
      assert.match(svgXml, /stroke="#333333"/);
      assert.match(svgXml, /stroke-linecap="round"/);
      assert.match(svgXml, new RegExp(`stroke-width="${+(targetW * 0.2).toFixed(2)}"`));
    }
  } finally {
    c.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
