// Color math (HSL, hex, harmony ramps, gamma-aware mixing) and Procreate-style RGBA layer adjustments.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));

/** Convert RGB (0..255) to [h (0..360), s (0..100), l (0..100)]. */
export function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  return [+(h % 360).toFixed(1), +(s * 100).toFixed(1), +(l * 100).toFixed(1)];
}

/** Convert HSL (h 0..360, s 0..100, l 0..100) to [r, g, b] in 0..255. */
export function hslToRgb(h, s, l) {
  const hh = (((+h || 0) % 360) + 360) % 360;
  const sn = clamp(+s || 0, 0, 100) / 100;
  const ln = clamp(+l || 0, 0, 100) / 100;
  if (sn <= 1e-6) {
    const v = clamp255(ln * 255);
    return [v, v, v];
  }
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [clamp255((r + m) * 255), clamp255((g + m) * 255), clamp255((b + m) * 255)];
}

/** Parse CSS hsl(h, s%, l%) / hsla(h, s%, l%, a) into [r, g, b, a], or null if not HSL. */
export function parseHslString(s) {
  const m = s.match(/^hsla?\(([^)]+)\)$/);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const num = (tok) => parseFloat(tok.replace(/%|deg$/i, ''));
  const h = num(parts[0]), sat = num(parts[1]), lit = num(parts[2]);
  if (![h, sat, lit].every(Number.isFinite)) return null;
  let a = 255;
  if (parts.length >= 4) {
    const raw = parts[3];
    const av = num(raw);
    if (!Number.isFinite(av)) return null;
    a = raw.endsWith('%') ? clamp255((av / 100) * 255) : clamp255(av * 255);
  }
  const [r, g, b] = hslToRgb(h, sat, lit);
  return [r, g, b, a];
}

export function rgbaToHex([r, g, b, a = 255]) {
  const hex2 = (v) => clamp255(v).toString(16).padStart(2, '0');
  const base = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return a < 255 ? base + hex2(a) : base;
}

export function formatHsl([r, g, b, a = 255]) {
  const [h, s, l] = rgbToHsl(r, g, b);
  return a < 255 ? `hsla(${Math.round(h)}, ${Math.round(s)}%, ${Math.round(l)}%, ${+(a / 255).toFixed(2)})` : `hsl(${Math.round(h)}, ${Math.round(s)}%, ${Math.round(l)}%)`;
}

/** Gamma-aware paint mix between two RGBA colors (ratio 0 = colorA, 1 = colorB). */
export function mixColors(c1, c2, ratio = 0.5) {
  const t = clamp(Number.isFinite(+ratio) ? +ratio : 0.5, 0, 1);
  const srgbToLin = (v) => (v / 255) ** 2.2;
  const linToSrgb = (v) => clamp255(Math.max(0, v) ** (1 / 2.2) * 255);
  return [
    linToSrgb(srgbToLin(c1[0]) * (1 - t) + srgbToLin(c2[0]) * t),
    linToSrgb(srgbToLin(c1[1]) * (1 - t) + srgbToLin(c2[1]) * t),
    linToSrgb(srgbToLin(c1[2]) * (1 - t) + srgbToLin(c2[2]) * t),
    clamp255((c1[3] ?? 255) * (1 - t) + (c2[3] ?? 255) * t),
  ];
}

export const HARMONY_SCHEMES = ['complementary', 'analogous', 'triadic', 'split_complementary', 'tetradic', 'monochromatic', 'shading'];

/** Generate a painter's color harmony ramp from a base RGBA color. */
export function colorHarmony(rgba, scheme = 'shading') {
  if (!HARMONY_SCHEMES.includes(scheme)) {
    throw new Error(`Unknown harmony scheme "${scheme}". Choose one of: ${HARMONY_SCHEMES.join(', ')}`);
  }
  const [h, s, l] = rgbToHsl(rgba[0], rgba[1], rgba[2]);
  const a = rgba[3] ?? 255;
  const make = (role, hh, ss, ll) => {
    const [r, g, b] = hslToRgb(hh, clamp(ss, 0, 100), clamp(ll, 0, 100));
    const col = [r, g, b, a];
    return { role, rgba: col, hex: rgbaToHex(col), hsl: formatHsl(col) };
  };
  if (scheme === 'complementary') {
    return [make('base', h, s, l), make('complement', h + 180, s, l), make('complement_soft', h + 180, s * 0.65, clamp(l + 14, 10, 92))];
  }
  if (scheme === 'analogous') {
    return [make('analog_left', h - 30, s, l), make('base', h, s, l), make('analog_right', h + 30, s, l), make('analog_accent', h + 15, clamp(s + 10, 0, 100), clamp(l + 10, 5, 95))];
  }
  if (scheme === 'triadic') {
    return [make('base', h, s, l), make('triad_1', h + 120, s, l), make('triad_2', h + 240, s, l)];
  }
  if (scheme === 'split_complementary') {
    return [make('base', h, s, l), make('split_1', h + 150, s, l), make('split_2', h + 210, s, l)];
  }
  if (scheme === 'tetradic') {
    return [make('base', h, s, l), make('tetrad_1', h + 90, s, l), make('tetrad_2', h + 180, s, l), make('tetrad_3', h + 270, s, l)];
  }
  if (scheme === 'monochromatic') {
    return [
      make('darkest', h, clamp(s + 8, 0, 100), clamp(l - 32, 6, 94)),
      make('dark', h, clamp(s + 4, 0, 100), clamp(l - 16, 10, 94)),
      make('base', h, s, l),
      make('light', h, clamp(s - 6, 0, 100), clamp(l + 16, 10, 94)),
      make('lightest', h, clamp(s - 14, 0, 100), clamp(l + 30, 14, 97)),
    ];
  }
  // 'shading': illustrator hue-shifting (shift shadows slightly toward cool blue/purple 240°, highlights toward warm yellow 50°).
  const shiftToward = (deg, target, amt) => {
    const diff = (((target - deg) % 360) + 540) % 360 - 180;
    return deg + diff * amt;
  };
  return [
    make('deep_shadow', shiftToward(h, 245, 0.28), clamp(s + 12, 0, 100), clamp(l - 30, 5, 92)),
    make('shadow', shiftToward(h, 245, 0.14), clamp(s + 6, 0, 100), clamp(l - 15, 8, 94)),
    make('base', h, s, l),
    make('light', shiftToward(h, 50, 0.14), clamp(s - 4, 0, 100), clamp(l + 14, 10, 95)),
    make('highlight', shiftToward(h, 50, 0.28), clamp(s - 14, 0, 100), clamp(l + 28, 15, 98)),
  ];
}

// Compute 3 box radii whose repeated convolution matches a Gaussian with standard deviation sigma.
function boxesForGauss(sigma, n = 3) {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  return Array.from({ length: n }, (_, i) => Math.max(0, Math.floor(((i < m ? wl : wu) - 1) / 2)));
}

/** Fast O(W*H) 3-pass separable premultiplied RGBA Gaussian blur. */
export function gaussianBlurRGBA(src, W, H, sigma) {
  const sig = Math.max(0, +sigma || 0);
  if (sig < 0.25) return src.slice();
  const N = W * H;
  let a = new Float32Array(N * 4);
  let b = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const o = i * 4, al = src[o + 3] / 255;
    a[o] = src[o] * al;
    a[o + 1] = src[o + 1] * al;
    a[o + 2] = src[o + 2] * al;
    a[o + 3] = al;
  }
  const radii = boxesForGauss(sig, 3);
  for (const r of radii) {
    if (r <= 0) continue;
    const win = 2 * r + 1;
    // Horizontal pass: a -> b
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      for (let k = -r; k <= r; k++) {
        const o = (row + clamp(k, 0, W - 1)) * 4;
        s0 += a[o]; s1 += a[o + 1]; s2 += a[o + 2]; s3 += a[o + 3];
      }
      for (let x = 0; x < W; x++) {
        const o = (row + x) * 4;
        b[o] = s0 / win; b[o + 1] = s1 / win; b[o + 2] = s2 / win; b[o + 3] = s3 / win;
        const sub = (row + clamp(x - r, 0, W - 1)) * 4;
        const add = (row + clamp(x + r + 1, 0, W - 1)) * 4;
        s0 += a[add] - a[sub]; s1 += a[add + 1] - a[sub + 1];
        s2 += a[add + 2] - a[sub + 2]; s3 += a[add + 3] - a[sub + 3];
      }
    }
    // Vertical pass: b -> a
    for (let x = 0; x < W; x++) {
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      for (let k = -r; k <= r; k++) {
        const o = (clamp(k, 0, H - 1) * W + x) * 4;
        s0 += b[o]; s1 += b[o + 1]; s2 += b[o + 2]; s3 += b[o + 3];
      }
      for (let y = 0; y < H; y++) {
        const o = (y * W + x) * 4;
        a[o] = s0 / win; a[o + 1] = s1 / win; a[o + 2] = s2 / win; a[o + 3] = s3 / win;
        const sub = (clamp(y - r, 0, H - 1) * W + x) * 4;
        const add = (clamp(y + r + 1, 0, H - 1) * W + x) * 4;
        s0 += b[add] - b[sub]; s1 += b[add + 1] - b[sub + 1];
        s2 += b[add + 2] - b[sub + 2]; s3 += b[add + 3] - b[sub + 3];
      }
    }
  }
  const out = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const o = i * 4, al = clamp(a[o + 3], 0, 1);
    if (al <= 1e-4) continue;
    out[o] = clamp255(a[o] / al);
    out[o + 1] = clamp255(a[o + 1] / al);
    out[o + 2] = clamp255(a[o + 2] / al);
    out[o + 3] = clamp255(al * 255);
  }
  return out;
}

function noiseHash(x, y, c) {
  let h = (x * 374761393 + y * 668265263 + c * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967296) * 2 - 1;
}

/**
 * Apply Procreate-style adjustments (blur, hue/sat/light, brightness/contrast, temperature, grayscale, invert, posterize, noise)
 * to an RGBA pixel buffer. Honors optional selection mask (Float32Array 0..1 per pixel) and alphaLock.
 */
export function adjustPixels(src, W, H, opts = {}, selection = null, alphaLock = false) {
  const {
    blur = 0, hue = 0, saturation = 0, lightness = 0,
    brightness = 0, contrast = 0, temperature = 0,
    grayscale = false, invert = false, posterize = 0, noise = 0, colorNoise = false,
  } = opts;

  let work = blur > 0 ? gaussianBlurRGBA(src, W, H, blur) : src.slice();
  const hasHsl = hue !== 0 || saturation !== 0 || lightness !== 0;
  const hasColorOp = hasHsl || brightness !== 0 || contrast !== 0 || temperature !== 0 || grayscale || invert || posterize >= 2 || noise > 0;

  if (hasColorOp) {
    const cFactor = contrast !== 0 ? ((259 * (clamp(contrast, -100, 100) * 2.55 + 255)) / (255 * (259 - clamp(contrast, -100, 100) * 2.55))) : 1;
    const bOff = clamp(brightness, -100, 100) * 2.55;
    const tempR = clamp(temperature, -100, 100) * 0.6;
    const tempB = -tempR;
    const postLevels = posterize >= 2 ? Math.max(2, Math.min(32, Math.round(posterize))) : 0;
    const noiseAmp = clamp(noise, 0, 100) * 1.4;

    for (let y = 0, p = 0; y < H; y++) {
      for (let x = 0; x < W; x++, p++) {
        const o = p * 4;
        if (work[o + 3] === 0) continue;
        let r = work[o], g = work[o + 1], b = work[o + 2];

        if (hasHsl) {
          const [h0, s0, l0] = rgbToHsl(r, g, b);
          const nh = h0 + (+hue || 0);
          const ns = clamp(s0 + (+saturation || 0), 0, 100);
          const nl = clamp(l0 + (+lightness || 0), 0, 100);
          [r, g, b] = hslToRgb(nh, ns, nl);
        }
        if (temperature !== 0) {
          r = clamp(r + tempR, 0, 255);
          b = clamp(b + tempB, 0, 255);
        }
        if (brightness !== 0) {
          r = clamp(r + bOff, 0, 255);
          g = clamp(g + bOff, 0, 255);
          b = clamp(b + bOff, 0, 255);
        }
        if (contrast !== 0) {
          r = clamp(cFactor * (r - 128) + 128, 0, 255);
          g = clamp(cFactor * (g - 128) + 128, 0, 255);
          b = clamp(cFactor * (b - 128) + 128, 0, 255);
        }
        if (grayscale) {
          const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
          r = g = b = lum;
        }
        if (invert) {
          r = 255 - r; g = 255 - g; b = 255 - b;
        }
        if (postLevels >= 2) {
          const step = 255 / (postLevels - 1);
          r = Math.round(r / step) * step;
          g = Math.round(g / step) * step;
          b = Math.round(b / step) * step;
        }
        if (noiseAmp > 0) {
          if (colorNoise) {
            r = clamp(r + noiseHash(x, y, 1) * noiseAmp, 0, 255);
            g = clamp(g + noiseHash(x, y, 2) * noiseAmp, 0, 255);
            b = clamp(b + noiseHash(x, y, 3) * noiseAmp, 0, 255);
          } else {
            const dn = noiseHash(x, y, 1) * noiseAmp;
            r = clamp(r + dn, 0, 255);
            g = clamp(g + dn, 0, 255);
            b = clamp(b + dn, 0, 255);
          }
        }
        work[o] = clamp255(r);
        work[o + 1] = clamp255(g);
        work[o + 2] = clamp255(b);
      }
    }
  }

  if (alphaLock || selection) {
    const out = src.slice();
    for (let p = 0, N = W * H; p < N; p++) {
      const m = selection ? selection[p] : 1;
      if (m <= 0) continue;
      const o = p * 4;
      if (alphaLock && src[o + 3] === 0) continue;
      if (m >= 1 && !alphaLock) {
        out[o] = work[o]; out[o + 1] = work[o + 1]; out[o + 2] = work[o + 2]; out[o + 3] = work[o + 3];
      } else {
        out[o] = clamp255(src[o] * (1 - m) + work[o] * m);
        out[o + 1] = clamp255(src[o + 1] * (1 - m) + work[o + 1] * m);
        out[o + 2] = clamp255(src[o + 2] * (1 - m) + work[o + 2] * m);
        if (!alphaLock) out[o + 3] = clamp255(src[o + 3] * (1 - m) + work[o + 3] * m);
      }
    }
    return out;
  }
  return work;
}
