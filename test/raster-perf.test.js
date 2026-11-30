import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Canvas, BRUSHES, shapeGeometry } from '../src/canvas.js';

/** Reference brute-force 4x4 supersampled even-odd point-in-polygon alpha map. */
function refPolygonAlpha(pts, W, H) {
  const out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let sy = 0; sy < 4; sy++) {
        const py = y + (sy + 0.5) / 4;
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          let inside = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j];
            if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
          }
          if (inside) n++;
        }
      }
      out[y * W + x] = Math.round((n / 16) * 255);
    }
  }
  return out;
}

/** Reference brute-force 4x4 supersampled ellipse alpha map (with optional rotation). */
function refEllipseAlpha(cx, cy, rx, ry, rad, W, H) {
  const out = new Uint8ClampedArray(W * H);
  const cos = Math.cos(rad), sin = Math.sin(rad);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let sy = 0; sy < 4; sy++) {
        const py = y + (sy + 0.5) / 4;
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const dx = px - cx, dy = py - cy;
          const ux = rad ? dx * cos + dy * sin : dx;
          const uy = rad ? -dx * sin + dy * cos : dy;
          if ((ux / rx) ** 2 + (uy / ry) ** 2 <= 1) n++;
        }
      }
      out[y * W + x] = Math.round((n / 16) * 255);
    }
  }
  return out;
}

test('scanline 4x4 polygon rasterizer matches reference across concave, self-intersecting, smooth and clipped polygons', () => {
  const W = 96, H = 96;
  const cases = [
    // Concave star with horizontal edges & subpixel vertices
    [[48, 8], [58, 34.125], [86, 34.125], [63, 52], [72, 82], [48, 64], [24, 82], [33, 52], [10, 34.125], [38, 34.125]],
    // Self-intersecting bowtie (even-odd rule)
    [[12, 14], [84, 80], [84, 14], [12, 80]],
    // Partially clipped outside all four canvas edges
    [[-20, 40], [45, -15], [115, 50], [50, 118]],
    // Smooth closed spline polygon
    shapeGeometry('polygon', { smooth: true }, [[16, 72], [20, 30], [48, 12], [78, 28], [82, 70], [48, 84]]).polygon,
  ];

  for (const pts of cases) {
    const c = new Canvas(W, H);
    c.fillPolygon(pts, [255, 80, 40, 255], 1, false);
    const ref = refPolygonAlpha(pts, W, H);
    let maxDiff = 0;
    for (let p = 0; p < W * H; p++) {
      const diff = Math.abs(c.data[p * 4 + 3] - ref[p]);
      if (diff > maxDiff) maxDiff = diff;
    }
    assert.ok(maxDiff <= 1, `polygon alpha max diff ${maxDiff} should be <= 1`);

    // setSelection should produce the same coverage mask
    c.setSelection({ shape: 'polygon', points: pts });
    let selMaxDiff = 0;
    for (let p = 0; p < W * H; p++) {
      const got = Math.round(c.selection[p] * 255);
      const diff = Math.abs(got - ref[p]);
      if (diff > selMaxDiff) selMaxDiff = diff;
    }
    assert.ok(selMaxDiff <= 1, `selection alpha max diff ${selMaxDiff} should be <= 1`);
  }
});

test('analytical 4x4 ellipse and rotated-ellipse rasterizers match reference', () => {
  const W = 96, H = 96;
  const c1 = new Canvas(W, H);
  c1.fillEllipse(48.3, 47.7, 34.5, 22.2, [40, 180, 255, 255], 1, false);
  const ref1 = refEllipseAlpha(48.3, 47.7, 34.5, 22.2, 0, W, H);
  for (let p = 0; p < W * H; p++) {
    assert.ok(Math.abs(c1.data[p * 4 + 3] - ref1[p]) <= 1);
  }

  const c2 = new Canvas(W, H);
  const rad = (37 * Math.PI) / 180;
  c2.fillRotatedEllipse(48.3, 47.7, 38.5, 19.4, rad, [255, 120, 180, 255], 1, false);
  const ref2 = refEllipseAlpha(48.3, 47.7, 38.5, 19.4, rad, W, H);
  for (let p = 0; p < W * H; p++) {
    assert.ok(Math.abs(c2.data[p * 4 + 3] - ref2[p]) <= 1);
  }
});

test('2K smooth-polygon drawGradient, setSelection and large brush stroke stay fast', () => {
  const c = new Canvas(1440, 2560);
  const cloud = [
    [-40, 1540], [-40, 940], [40, 860], [120, 760], [180, 640], [270, 560],
    [360, 480], [455, 445], [535, 485], [595, 560], [670, 610], [740, 700],
    [795, 795], [865, 865], [920, 975], [960, 1110], [990, 1260], [1010, 1410], [970, 1540],
  ];
  const t0 = performance.now();
  c.drawGradient({
    type: 'linear', x0: 440, y0: 440, x1: 580, y1: 1540,
    stops: [{ offset: 0, color: '#fff0cc' }, { offset: 0.5, color: '#be6b87' }, { offset: 1, color: '#3e3463' }],
    shape: 'polygon', shapeArgs: { points: cloud, smooth: true },
  });
  c.setSelection({ shape: 'polygon', points: cloud, smooth: true });
  c.setSelection({ clear: true });
  const pts = [];
  for (let i = 0; i <= 60; i++) pts.push([120 + i * 18, 1200 + Math.sin(i * 0.25) * 180, 0.4 + 0.6 * Math.sin((i / 60) * Math.PI)]);
  c.stroke(pts, { ...BRUSHES.brush, size: 140, hardness: 0.25 }, [255, 200, 140, 255]);
  const elapsed = performance.now() - t0;

  // Previously a single 2K smooth-polygon gradient took ~60,000+ ms.
  assert.ok(elapsed < 1500, `2K smooth-polygon gradient + selection + stroke took ${elapsed.toFixed(1)} ms (expected < 1500 ms)`);
  // Verify pixels were actually painted inside the cloud.
  assert.ok(c.getPixel(450, 1000)[3] === 255, 'cloud interior should be opaque');
  assert.equal(c.getPixel(1300, 200)[3], 0, 'sky outside cloud should remain transparent');
});
