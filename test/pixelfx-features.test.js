import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';
import { decodeGIF } from './gifdecode.js';
import { COLOR_RAMPS, rgbToHsl } from '../src/color.js';

const ok = (r) => {
  assert.ok(!r.isError, r.content?.[0]?.text);
  return r.content[0].text;
};
const makeTmp = () => mkdtempSync(join(tmpdir(), 'dm-pxfx-'));
const at = (data, w, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

function decodeAPNG(buf) {
  let off = 8, width = 0, height = 0, actl = null;
  const frames = [];
  let cur = null;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const d = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); }
    else if (type === 'acTL') actl = { frames: d.readUInt32BE(0), plays: d.readUInt32BE(4) };
    else if (type === 'fcTL') {
      const num = d.readUInt16BE(20), den = d.readUInt16BE(22);
      cur = {
        width: d.readUInt32BE(4), height: d.readUInt32BE(8),
        delayNum: num, delayDen: den, delayMs: Math.round((num / den) * 1000), parts: [],
      };
      frames.push(cur);
    } else if (type === 'IDAT') cur.parts.push(d);
    else if (type === 'fdAT') cur.parts.push(d.subarray(4));
  }
  for (const f of frames) {
    const raw = inflateSync(Buffer.concat(f.parts)), stride = f.width * 4;
    f.data = new Uint8Array(f.width * f.height * 4);
    for (let y = 0; y < f.height; y++) {
      f.data.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
    }
  }
  return { width, height, actl, frames };
}

test('save_spritesheet: exports integer nearest-neighbor PNG sheet and Aseprite JSON atlas with frame coords and durations', async () => {
  const dir = makeTmp();
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    ok(await c.call('new_animation', { width: 4, height: 4, frames: 4, fps: 10 }));
    const frameColors = [
      [255, 40, 20, 255],
      [40, 220, 80, 255],
      [50, 130, 255, 255],
      [255, 220, 50, 255],
    ];
    const customDurations = [80, 240, 120, null]; // frame 4 uses default 1000/10 = 100ms
    for (let i = 0; i < 4; i++) {
      const durArg = customDurations[i] != null ? { durationMs: customDurations[i] } : {};
      ok(await c.call('select_frame', { frame: i + 1, ...durArg }));
      ok(await c.call('stroke', { points: [[i + 0.5, i + 0.5]], brush: 'pixel', size: 1, color: frameColors[i] }));
    }

    const sheetPng = join(dir, 'slash-fx.png');
    const resText = ok(await c.call('save_spritesheet', {
      path: sheetPng,
      columns: 2,
      padding: 2,
      scale: 3,
      pivot: [2, 4],
      frameTags: [
        { name: 'windup_hit', from: 0, to: 1, direction: 'forward' },
        { name: 'recover', from: 2, to: 3, direction: 'forward' },
      ],
    }));
    assert.match(resText, /26x26 sprite sheet \(4 frames, 2x2 grid, 3x nearest\)/);

    const sheetJson = join(dir, 'slash-fx.json');
    assert.ok(existsSync(sheetPng), 'spritesheet PNG written');
    assert.ok(existsSync(sheetJson), 'Aseprite JSON written');

    const png = decodePNG(readFileSync(sheetPng));
    // cell = 4*3 = 12, 2 cols + 2px padding => 12 + 2 + 12 = 26
    assert.equal(png.width, 26);
    assert.equal(png.height, 26);

    const json = JSON.parse(readFileSync(sheetJson, 'utf8'));
    assert.equal(json.meta.image, 'slash-fx.png');
    assert.deepEqual(json.meta.size, { w: 26, h: 26 });
    assert.equal(json.meta.scale, '3');
    assert.equal(json.meta.fps, 10);
    assert.equal(json.meta.columns, 2);
    assert.deepEqual(json.meta.pivot, [6, 12]);
    assert.equal(json.frames.length, 4);
    assert.deepEqual(json.frames.map((f) => f.duration), [80, 240, 120, 100]);
    assert.deepEqual(json.frames[0].frame, { x: 0, y: 0, w: 12, h: 12 });
    assert.deepEqual(json.frames[1].frame, { x: 14, y: 0, w: 12, h: 12 });
    assert.deepEqual(json.frames[2].frame, { x: 0, y: 14, w: 12, h: 12 });
    assert.deepEqual(json.frames[3].frame, { x: 14, y: 14, w: 12, h: 12 });
    assert.equal(json.meta.frameTags.length, 2);
    assert.equal(json.meta.frameTags[0].name, 'windup_hit');

    // Verify exact 3x3 nearest-neighbor pixel block with zero anti-aliasing blur on each cell
    for (let i = 0; i < 4; i++) {
      const { x: ox, y: oy } = json.frames[i].frame;
      const bx = ox + i * 3, by = oy + i * 3;
      for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          assert.deepEqual(at(png.data, png.width, bx + dx, by + dy), frameColors[i], `frame ${i + 1} 3x3 block crisp`);
        }
      }
      // Neighboring cell pixel outside the 3x3 block stays completely transparent
      const emptyX = i === 0 ? bx + 3 : ox;
      assert.deepEqual(at(png.data, png.width, emptyX, by), [0, 0, 0, 0], `frame ${i + 1} neighbor stays transparent`);
    }
    // Padding gutter stays transparent
    assert.deepEqual(at(png.data, png.width, 12, 5), [0, 0, 0, 0], 'padding gutter transparent');
  } finally {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dither and palette: Bayer ordered dithering on draw_gradient and remapPalette/quantizePalette across layers and allFrames', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    // 1) Ordered Bayer 4x4 dithering on draw_gradient: strictly uses endpoint colors with spatial dither pattern
    ok(await c.call('new_canvas', { width: 16, height: 16 }));
    ok(await c.call('draw_gradient', {
      type: 'linear',
      x0: 0, y0: 0, x1: 16, y1: 0,
      from: '#000000',
      to: '#ffffff',
      dither: 'bayer4',
    }));
    const seenGrad = new Set();
    let midBlack = 0, midWhite = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const px = await c.pixel(x, y);
        seenGrad.add(px.join(','));
        if (x >= 6 && x <= 9) {
          if (px[0] === 0) midBlack++;
          if (px[0] === 255) midWhite++;
        }
      }
    }
    assert.deepEqual([...seenGrad].sort(), ['0,0,0,255', '255,255,255,255'], 'Bayer gradient uses strictly stop colors without muddy grays');
    assert.ok(midBlack > 0 && midWhite > 0, `mid-gradient mixes dithered black (${midBlack}) and white (${midWhite}) pixels`);

    // 2) Stepped Bayer gradient (steps: 4, dither: 'bayer2') produces <= 4 discrete colors
    ok(await c.call('new_canvas', { width: 24, height: 8 }));
    ok(await c.call('draw_gradient', {
      type: 'linear', x0: 0, y0: 0, x1: 24, y1: 0,
      from: '#102040', to: '#dceeff', steps: 4, dither: 'bayer2',
    }));
    const steppedColors = new Set();
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 24; x++) steppedColors.add((await c.pixel(x, y)).join(','));
    }
    assert.ok(steppedColors.size >= 3 && steppedColors.size <= 4, `expected 3..4 discrete colors, got ${steppedColors.size}`);

    // 3) adjust_layer quantizePalette with Bayer dithering on a smooth gradient
    ok(await c.call('new_canvas', { width: 12, height: 8 }));
    ok(await c.call('draw_gradient', { type: 'linear', x0: 0, y0: 0, x1: 12, y1: 0, from: '#000000', to: '#ffffff' }));
    const customPal = ['#111122', '#5566aa', '#eef5ff'];
    ok(await c.call('adjust_layer', { quantizePalette: customPal, dither: 'bayer4' }));
    const allowedQuant = new Set(['17,17,34,255', '85,102,170,255', '238,245,255,255']);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 12; x++) {
        const key = (await c.pixel(x, y)).join(',');
        assert.ok(allowedQuant.has(key), `pixel (${x},${y})=${key} snapped to quantizePalette`);
      }
    }

    // 4) adjust_layer remapPalette across allFrames (recoloring a fire animation into 'ice' ramp with Bayer dithering)
    ok(await c.call('new_animation', { width: 8, height: 8, frames: 3, fps: 12 }));
    for (let f = 1; f <= 3; f++) {
      ok(await c.call('select_frame', { frame: f }));
      ok(await c.call('draw_gradient', {
        type: 'radial', cx: 4, cy: 4, r: 4,
        from: '#fff8d6', to: '#1f0b10',
      }));
    }
    ok(await c.call('adjust_layer', { remapPalette: 'ice', dither: 'bayer4', allFrames: true }));

    const iceSet = new Set(COLOR_RAMPS.ice.map((h) => {
      const s = h.slice(1);
      return `${parseInt(s.slice(0, 2), 16)},${parseInt(s.slice(2, 4), 16)},${parseInt(s.slice(4, 6), 16)},255`;
    }));
    for (let f = 1; f <= 3; f++) {
      ok(await c.call('select_frame', { frame: f }));
      const center = await c.pixel(4, 4);
      const corner = await c.pixel(0, 0);
      assert.ok(iceSet.has(center.join(',')), `frame ${f} center mapped to ice ramp (${center})`);
      assert.ok(iceSet.has(corner.join(',')), `frame ${f} corner mapped to ice ramp (${corner})`);
      assert.ok(center[2] > corner[2], `frame ${f} bright core stays brighter blue than dark edge`);
    }
  } finally {
    c.close();
  }
});

test('hue-shifted ramps: manage_palette lists built-in pixel ramps, generates hue-shifted ramps from base color, and saves swatches', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    // 1) List all built-in pixel art ramps
    const allRamps = JSON.parse(ok(await c.call('manage_palette', { action: 'ramps' })));
    assert.ok(allRamps.count >= 20, `expected >= 20 built-in ramps, got ${allRamps.count}`);
    for (const key of ['fire', 'ice', 'water', 'electric', 'poison', 'holy', 'arcane', 'shadow', 'gold', 'gameboy']) {
      assert.ok(Array.isArray(allRamps.ramps[key]) && allRamps.ramps[key].length >= 4, `missing preset ramp ${key}`);
    }

    // 2) Load and resample a preset ramp ('fire' resampled to 6 steps) and register swatches
    const fireRamp = JSON.parse(ok(await c.call('manage_palette', {
      action: 'ramp', ramp: 'fire', steps: 6, savePrefix: 'flame',
    })));
    assert.equal(fireRamp.ramp, 'fire');
    assert.equal(fireRamp.steps, 6);
    assert.equal(fireRamp.colors.length, 6);
    assert.equal(fireRamp.hexes[0], COLOR_RAMPS.fire[0]);
    assert.equal(fireRamp.hexes[5], COLOR_RAMPS.fire.at(-1));
    assert.deepEqual(fireRamp.savedSwatches, ['flame_1', 'flame_2', 'flame_3', 'flame_4', 'flame_5', 'flame_6']);

    // 3) Generate a 7-step hue-shifted ramp from a mid-green base color and register swatches
    const gen = JSON.parse(ok(await c.call('manage_palette', {
      action: 'ramp', base: '#35a845', steps: 7, savePrefix: 'moss',
    })));
    assert.equal(gen.ramp, 'hue_shifted');
    assert.equal(gen.steps, 7);
    assert.equal(gen.savedSwatches.length, 7);

    // Lightness increases monotonically from darkest to brightest, and shadows/highlights shift hue toward cool/warm
    const hsls = gen.colors.map((item) => rgbToHsl(item.rgba[0], item.rgba[1], item.rgba[2]));
    for (let i = 1; i < hsls.length; i++) {
      assert.ok(hsls[i][2] > hsls[i - 1][2], `ramp lightness must increase: step ${i} (${hsls[i - 1][2]} -> ${hsls[i][2]})`);
    }
    const baseHue = hsls[3][0]; // ~128 deg green
    const shadowHue = hsls[0][0]; // shifted toward cool blue ~245 deg (> baseHue)
    const highHue = hsls[6][0]; // shifted toward warm yellow ~52 deg (< baseHue)
    assert.ok(shadowHue > baseHue + 10, `shadow hue (${shadowHue}) shifts cooler toward blue from base (${baseHue})`);
    assert.ok(highHue < baseHue - 10, `highlight hue (${highHue}) shifts warmer toward yellow from base (${baseHue})`);

    // 4) Paint on canvas directly using registered ramp swatch names ('moss_1', 'flame_6')
    ok(await c.call('new_canvas', { width: 8, height: 8 }));
    ok(await c.call('stroke', { points: [[1, 1]], brush: 'pixel', size: 1, color: 'moss_1' }));
    ok(await c.call('stroke', { points: [[6, 6]], brush: 'pixel', size: 1, color: 'flame_6' }));
    assert.deepEqual(await c.pixel(1, 1), gen.colors[0].rgba);
    assert.deepEqual(await c.pixel(6, 6), fireRamp.colors[5].rgba);
  } finally {
    c.close();
  }
});

test('pixel workflow: crisp pixel outline, nearest integer resize, and per-frame durationMs across GIF, APNG, and spritesheet', async () => {
  const dir = makeTmp();
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    // 1) Crisp 1px pixel-art outline (4-way vs 8-way) with zero anti-aliasing blur
    ok(await c.call('new_canvas', { width: 8, height: 8 }));
    ok(await c.call('stroke', { points: [[3.5, 3.5]], brush: 'pixel', size: 1, color: '#ff3344' }));
    ok(await c.call('layer_effect', { effect: 'outline', crisp: true, connectivity: 4, color: '#111118' }));

    assert.deepEqual(await c.pixel(3, 3), [255, 51, 68, 255], 'center sprite pixel untouched');
    for (const [nx, ny] of [[3, 2], [3, 4], [2, 3], [4, 3]]) {
      assert.deepEqual(await c.pixel(nx, ny), [17, 17, 24, 255], `cardinal neighbor (${nx},${ny}) has solid 255 alpha crisp outline`);
    }
    for (const [dx, dy] of [[2, 2], [4, 2], [2, 4], [4, 4]]) {
      assert.deepEqual(await c.pixel(dx, dy), [0, 0, 0, 0], `diagonal (${dx},${dy}) stays 0 alpha under 4-connectivity`);
    }

    // 2) Nearest-neighbor integer canvas resize (8x8 -> 16x16) scales pixel art into exact 2x2 blocks without blur or vector re-stroke artifacts
    ok(await c.call('transform_canvas', { resize: { width: 16, height: 16, interpolation: 'nearest' } }));
    // Original (3,3) is now the 2x2 block (6..7, 6..7)
    for (const [px, py] of [[6, 6], [7, 6], [6, 7], [7, 7]]) {
      assert.deepEqual(await c.pixel(px, py), [255, 51, 68, 255], `scaled center block (${px},${py}) crisp`);
    }
    // Original outline (3,2) is now the 2x2 block (6..7, 4..5), and diagonal (2,2) -> (4..5, 4..5) is still transparent
    assert.deepEqual(await c.pixel(6, 5), [17, 17, 24, 255]);
    assert.deepEqual(await c.pixel(5, 5), [0, 0, 0, 0], 'scaled corner stays razor-sharp transparent');

    // 3) Per-frame durationMs (hit-stop timing) reflected in GIF, APNG, and spritesheet JSON
    ok(await c.call('new_animation', { width: 16, height: 16, frames: 3, fps: 20, background: '#101018' }));
    // Frame 1: wind-up (60ms)
    ok(await c.call('select_frame', { frame: 1, durationMs: 60 }));
    ok(await c.call('stroke', { points: [[2, 8]], brush: 'pixel', size: 2, color: '#58b4ec' }));
    // Frame 2: hit-stop impact flash (280ms) via next_frame
    ok(await c.call('next_frame', { clearLayers: ['Background'], durationMs: 280 }));
    ok(await c.call('stroke', { points: [[8, 8]], brush: 'pixel', size: 4, color: '#ffffff' }));
    // Frame 3: recovery (default 1000/20 = 50ms)
    ok(await c.call('next_frame', { clearLayers: ['Background'] }));
    ok(await c.call('stroke', { points: [[13, 8]], brush: 'pixel', size: 2, color: '#2f7fcc' }));

    const gifPath = join(dir, 'hitstop.gif');
    const apngPath = join(dir, 'hitstop.png');
    const sheetPath = join(dir, 'hitstop-sheet.png');
    ok(await c.call('save_animation', { path: gifPath }));
    ok(await c.call('save_animation', { path: apngPath }));
    ok(await c.call('save_spritesheet', { path: sheetPath }));

    const gif = decodeGIF(readFileSync(gifPath));
    assert.equal(gif.frames.length, 3);
    assert.deepEqual(gif.frames.map((f) => f.delay), [60, 280, 50], 'GIF GCE delays match per-frame durationMs');

    const apng = decodeAPNG(readFileSync(apngPath));
    assert.equal(apng.frames.length, 3);
    assert.deepEqual(apng.frames.map((f) => f.delayMs), [60, 280, 50], 'APNG fcTL delays match per-frame durationMs');

    const sheetMeta = JSON.parse(readFileSync(join(dir, 'hitstop-sheet.json'), 'utf8'));
    assert.deepEqual(sheetMeta.frames.map((f) => f.duration), [60, 280, 50], 'Spritesheet JSON durations match per-frame durationMs');
  } finally {
    c.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('README embeds pixel art VFX GIFs, sprite sheet + Aseprite JSON, and Bayer dither/ramp showcase', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const a = md.indexOf('<!-- pixel:start -->'), b = md.indexOf('<!-- pixel:end -->');
  assert.ok(a > 0 && b > a, 'README contains pixel showcase block');
  const block = md.slice(a, b);

  for (const rel of [
    'examples/pixel/slash-fire.gif',
    'examples/pixel/slash-ice.gif',
    'examples/pixel/slash-arcane.gif',
    'examples/pixel/slash-fire-sheet.png',
    'examples/pixel/slash-fire-sheet.json',
    'examples/pixel/dither-ramps.png',
  ]) {
    assert.ok(block.includes(rel) && existsSync(join(ROOT, rel)), `README references existing ${rel}`);
  }

  const fireGif = decodeGIF(readFileSync(join(ROOT, 'examples/pixel/slash-fire.gif')));
  const iceGif = decodeGIF(readFileSync(join(ROOT, 'examples/pixel/slash-ice.gif')));
  const arcGif = decodeGIF(readFileSync(join(ROOT, 'examples/pixel/slash-arcane.gif')));
  assert.equal(fireGif.frames.length, 8);
  assert.equal(iceGif.frames.length, 8);
  assert.equal(arcGif.frames.length, 8);
  assert.ok(new Set(fireGif.frames.map((f) => f.delay)).size >= 3, 'fire VFX GIF preserves per-frame hit-stop durationMs');

  const avgBrightRGB = (g) => {
    let r = 0, gr = 0, b = 0, n = 0;
    for (const f of g.frames) {
      for (let i = 0; i < f.rgb.length; i += 3) {
        if (f.rgb[i] + f.rgb[i + 1] + f.rgb[i + 2] > 90) {
          r += f.rgb[i]; gr += f.rgb[i + 1]; b += f.rgb[i + 2]; n++;
        }
      }
    }
    return [r / n, gr / n, b / n];
  };
  const [fr, , fb] = avgBrightRGB(fireGif);
  const [ir, , ib] = avgBrightRGB(iceGif);
  const [, ag, ab] = avgBrightRGB(arcGif);
  assert.ok(fr > fb + 40, 'fire GIF is predominantly warm red/gold');
  assert.ok(ib > ir + 40, 'ice GIF is predominantly cool blue/cyan');
  assert.ok(ab > ag + 30, 'arcane GIF is predominantly violet/magenta');

  const sheetPng = decodePNG(readFileSync(join(ROOT, 'examples/pixel/slash-fire-sheet.png')));
  const sheetJson = JSON.parse(readFileSync(join(ROOT, 'examples/pixel/slash-fire-sheet.json'), 'utf8'));
  assert.equal(sheetPng.width, sheetJson.meta.size.w);
  assert.equal(sheetPng.height, sheetJson.meta.size.h);
  assert.equal(sheetJson.frames.length, 8);
  assert.ok(sheetJson.meta.frameTags.length >= 3);

  const ditherCard = decodePNG(readFileSync(join(ROOT, 'examples/pixel/dither-ramps.png')));
  assert.ok(ditherCard.width >= 512 && ditherCard.height >= 300);
});
