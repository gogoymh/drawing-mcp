import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';

const ok = (r) => { assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const txt = (r) => ok(r).content.at(-1).text;
const tmp = () => mkdtempSync(join(tmpdir(), 'dm-procreate-'));

test('save_svg exports scalable layered vector SVG (shapes, curves, pressure ribbons, gradients, text, masks, filters, blend modes) + preview /canvas.svg', async () => {
  const dir = tmp(), c = await connect();
  try {
    const initText = txt(await c.call('new_canvas', { width: 200, height: 160, subject: 'Vector Studio', background: '#101828' }));
    const url = initText.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    assert.ok(url, 'live preview URL returned');

    // Gradient sky clipped inside rounded_rectangle
    txt(await c.call('add_layer', { name: 'sky' }));
    txt(await c.call('draw_gradient', {
      type: 'linear', x0: 0, y0: 0, x1: 0, y1: 160,
      stops: [{ offset: 0, color: '#1d4ed8' }, { offset: 0.6, color: '#f97316' }, { offset: 1, color: '#fde047' }],
      shape: 'rounded_rectangle', x: 8, y: 8, width: 184, height: 144, radius: 16,
    }));

    // Base circle with alphaLock shading + clipped soft_light layer above it
    txt(await c.call('add_layer', { name: 'orb' }));
    txt(await c.call('stroke', { points: [[100, 80]], brush: 'pen', size: 72, color: '#ff6b6b' }));
    txt(await c.call('set_layer', { layer: 'orb', alphaLock: true }));
    txt(await c.call('draw_gradient', { type: 'radial', cx: 88, cy: 68, r: 42, from: '#fff5f5', to: '#8b0000' }));

    txt(await c.call('add_layer', { name: 'sheen', blendMode: 'soft_light', clipToBelow: true, opacity: 0.75 }));
    txt(await c.call('stroke', { points: [[80, 62], [100, 70]], brush: 'pen', size: 14, color: '#ffffff' }));

    // Expressive pressure-sensitive spline + neon cubic + sparkle + closed smooth brush stroke + text + erase + effect
    txt(await c.call('add_layer', { name: 'ink' }));
    txt(await c.call('stroke', {
      points: [[20, 120, 0.25], [60, 100, 0.95], [100, 130, 0.4]],
      smooth: true, brush: 'pen', size: 10, color: '#fef08a',
    }));
    txt(await c.call('stroke', {
      points: [[120, 40], [150, 20], [175, 50], [185, 90]],
      curve: 'cubic', brush: 'neon', size: 5, color: '#38bdf8',
    }));
    txt(await c.call('stroke', { points: [[30, 30], [70, 30]], brush: 'sparkle', size: 12, color: '#ffffff' }));
    txt(await c.call('stroke', { points: [[88, 92], [100, 100], [112, 92]], smooth: true, brush: 'pen', size: 3, color: '#2b1212' }));
    txt(await c.call('stroke', { points: [[20, 70], [35, 50], [50, 72], [35, 90]], smooth: true, closed: true, brush: 'ink', size: 5, color: '#34d399' }));
    txt(await c.call('erase', { shape: 'ellipse', cx: 35, cy: 70, rx: 4, ry: 4 }));
    txt(await c.call('layer_effect', { effect: 'shadow', layer: 'ink', dx: 2, dy: 3, size: 2, blur: 3 }));

    txt(await c.call('add_layer', { name: 'label' }));
    txt(await c.call('draw_text', { text: '안녕 SVG!', x: 100, y: 128, size: 16, align: 'center', color: '#ffffff', outlineColor: '#000000', outlineWidth: 2 }));

    // Hidden layer excluded by default, included when includeHidden=true
    txt(await c.call('add_layer', { name: 'notes' }));
    txt(await c.call('stroke', { points: [[4, 4], [12, 12]], brush: 'pen', size: 4, color: 'red' }));
    txt(await c.call('set_layer', { layer: 'notes', visible: false }));

    const svgPath = join(dir, 'studio.svg');
    const saveMsg = txt(await c.call('save_svg', { path: svgPath }));
    assert.match(saveMsg, /Saved 200x160 SVG/);
    assert.match(saveMsg, /0 raster/);

    const svg = readFileSync(svgPath, 'utf8');
    assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 200 160" width="200" height="160">/);
    assert.match(svg, /<title>Vector Studio<\/title>/);
    assert.match(svg, /<linearGradient /);
    assert.match(svg, /<radialGradient /);
    assert.match(svg, /mix-blend-mode:soft-light/);
    assert.match(svg, /<mask id="clip-/);
    assert.match(svg, /<mask id="alock-/);
    assert.match(svg, /<mask id="erase-mask-/);
    assert.match(svg, /<filter id="fx-/);
    assert.match(svg, /<text [^>]*paint-order="stroke"/);
    assert.match(svg, /안녕 SVG!/);
    assert.doesNotMatch(svg, /<image /, 'pure vector layers emit no raster images');
    assert.doesNotMatch(svg, /data-layer="notes"/, 'hidden layer omitted by default');

    // textAsPath=true & includeHidden=true
    const pathSvgPath = join(dir, 'studio-paths.svg');
    txt(await c.call('save_svg', { path: pathSvgPath, textAsPath: true, includeHidden: true }));
    const pathSvg = readFileSync(pathSvgPath, 'utf8');
    assert.doesNotMatch(pathSvg, /<text /, 'textAsPath emits vector paths instead of <text>');
    assert.match(pathSvg, /data-layer="notes" display="none"/);

    // save_canvas auto-detects .svg extension
    const autoSvgPath = join(dir, 'auto.svg');
    txt(await c.call('save_canvas', { path: autoSvgPath }));
    assert.match(readFileSync(autoSvgPath, 'utf8'), /<svg xmlns=/);

    // Live preview serves /canvas.svg
    const res = await fetch(url + 'canvas.svg');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
    assert.match(await res.text(), /<svg xmlns=/);

    // Rasterized layer: mode='auto' embeds PNG <image>, mode='vector' traces pure <path> with zero <image>
    txt(await c.call('add_layer', { name: 'filled' }));
    txt(await c.call('fill', { x: 10, y: 10, color: '#22c55e', opacity: 0.5 }));
    const autoHybridPath = join(dir, 'hybrid.svg');
    const pureVecPath = join(dir, 'pure-vec.svg');
    txt(await c.call('save_svg', { path: autoHybridPath, mode: 'auto' }));
    txt(await c.call('save_svg', { path: pureVecPath, mode: 'vector' }));
    assert.match(readFileSync(autoHybridPath, 'utf8'), /<image href="data:image\/png;base64,/);
    const pureVec = readFileSync(pureVecPath, 'utf8');
    assert.doesNotMatch(pureVec, /<image /, 'mode=vector produces zero <image> tags');
    assert.match(pureVec, /fill="#22c55e"/);
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('save_svg animated=true exports looping CSS-keyframe animated SVG', async () => {
  const dir = tmp(), c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_animation', { width: 64, height: 64, frames: 4, fps: 8, background: '#0f172a' }));
    txt(await c.call('add_layer', { name: 'dot' }));
    txt(await c.call('stroke', { points: [[16, 32]], brush: 'pen', size: 12, color: '#facc15' }));
    txt(await c.call('tween_frames', { layer: 'dot', startFrame: 1, endFrame: 4, to: { dx: 32, dy: 0 } }));

    const out = join(dir, 'anim.svg');
    const msg = txt(await c.call('save_svg', { path: out, animated: true, loops: 0 }));
    assert.match(msg, /4 frames @ 8 fps/);
    const svg = readFileSync(out, 'utf8');
    assert.match(svg, /@keyframes dm-play/);
    assert.match(svg, /class="dm-frame dm-f0"/);
    assert.match(svg, /class="dm-frame dm-f3"/);
    assert.match(svg, /id="f1-layer-/);
    assert.match(svg, /id="f4-layer-/);
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Apple Pencil pressure strokes, Drawing Assist symmetry, and non-destructive guides overlay', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 100, height: 100, subject: 'pressure-sym' }));

    // Variable pressure stroke: thin at left (0.2), thick at right (1.0)
    txt(await c.call('stroke', {
      points: [[10, 20, 0.2], [90, 20, 1.0]],
      brush: 'pen', size: 20, pressureOpacity: 1, color: '#ff0000',
    }));
    // At x=14 (low pressure ~0.24), y=20+6=26 should be transparent; at x=86 (high pressure ~0.96), y=26 should be painted!
    assert.equal((await c.pixel(14, 26))[3], 0, 'low-pressure start stays thin');
    assert.ok((await c.pixel(86, 26))[3] > 200, 'high-pressure end is wide and opaque');
    assert.ok((await c.pixel(12, 20))[3] < (await c.pixel(88, 20))[3], 'pressureOpacity makes light start more translucent');

    // Vertical symmetry around cx=50
    txt(await c.call('add_layer', { name: 'sym' }));
    txt(await c.call('set_symmetry', { mode: 'vertical', cx: 50 }));
    txt(await c.call('stroke', { points: [[25, 60]], brush: 'pen', size: 12, color: '#00aaff' }));
    assert.deepEqual(await c.pixel(25, 60, 'sym'), [0, 170, 255, 255]);
    assert.deepEqual(await c.pixel(75, 60, 'sym'), [0, 170, 255, 255], 'vertical symmetry mirrored stroke to x=75');

    // Bypass symmetry for one asymmetric detail
    txt(await c.call('stroke', { points: [[20, 85]], brush: 'pen', size: 8, color: '#ffcc00', symmetry: false }));
    assert.deepEqual(await c.pixel(20, 85, 'sym'), [255, 204, 0, 255]);
    assert.deepEqual(await c.pixel(80, 85, 'sym'), [0, 0, 0, 0], 'symmetry=false skipped mirror');

    // Symmetry erase mirrors erasure too
    txt(await c.call('erase', { shape: 'ellipse', cx: 25, cy: 60, rx: 3, ry: 3, layer: 'sym' }));
    assert.deepEqual(await c.pixel(25, 60, 'sym'), [0, 0, 0, 0]);
    assert.deepEqual(await c.pixel(75, 60, 'sym'), [0, 0, 0, 0], 'symmetry mirrored erasure');

    // Radial kaleidoscope symmetry (6 slices)
    txt(await c.call('add_layer', { name: 'mandala' }));
    txt(await c.call('set_symmetry', { mode: 'radial', cx: 50, cy: 50, slices: 6, mirror: true }));
    txt(await c.call('stroke', { points: [[50, 15], [56, 25]], brush: 'pen', size: 4, color: '#ff55aa' }));
    assert.ok((await c.pixel(50, 85, 'mandala'))[3] > 200, '180-deg radial copy painted at bottom');

    // Guides overlay does not mutate underlying pixels
    const beforeGuide = await c.pixel(50, 10);
    const v = ok(await c.call('view_canvas', { guides: true, scale: 1 }));
    assert.equal(decodePNG(Buffer.from(v.content[0].data, 'base64')).width, 100);
    assert.deepEqual(await c.pixel(50, 10), beforeGuide, 'guides overlay is non-destructive');
  } finally { c.close(); }
});

test('Procreate color studio: HSL colors, pick_color eyedropper, manage_palette swatches, harmonies and paint mixing', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 40, height: 40, subject: 'colors', background: 'hsl(210, 80%, 50%)' }));
    const bg = await c.pixel(5, 5);
    assert.ok(bg[2] > 200 && bg[0] < 50, `HSL blue rendered: ${bg}`);

    // Eyedropper picks color, selects it, and saves a swatch
    const picked = JSON.parse(txt(await c.call('pick_color', { x: 5, y: 5, radius: 2, saveAs: 'sky_bg' })));
    assert.deepEqual(picked.rgba, bg);
    assert.equal(picked.savedAs, 'sky_bg');
    assert.match(picked.hex, /^#[0-9a-f]{6}$/);
    assert.match(picked.hsl, /^hsl\(/);

    // Generate painter's shading harmony and save swatches automatically
    const harm = JSON.parse(txt(await c.call('manage_palette', {
      action: 'harmony', base: '#e07a5f', scheme: 'shading', savePrefix: 'clay',
    })));
    assert.equal(harm.colors.length, 5);
    assert.ok(harm.savedSwatches.includes('clay_shadow'));
    assert.ok(harm.savedSwatches.includes('clay_highlight'));

    // Mix two swatches and paint directly using the custom swatch names!
    const mixed = JSON.parse(txt(await c.call('manage_palette', {
      action: 'mix', colorA: 'clay_base', colorB: 'sky_bg', ratio: 0.5, name: 'muted_mid',
    })));
    assert.equal(mixed.savedAs, 'muted_mid');

    txt(await c.call('stroke', { points: [[15, 15]], brush: 'pixel', size: 16, color: 'muted_mid' }));
    assert.deepEqual(await c.pixel(15, 15), mixed.rgba);
  } finally { c.close(); }
});

test('layer stack mastery: move_layer, duplicate_layer, 17 blend modes, referenceLayer fill+expand, alphaLock transform fix', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 80, height: 80, subject: 'layers-pro', background: 'white' }));

    // Draw closed black brush loop on 'lineart'
    txt(await c.call('add_layer', { name: 'lineart' }));
    txt(await c.call('stroke', {
      points: [[40, 18], [62, 40], [40, 62], [18, 40]],
      smooth: true, closed: true, brush: 'pen', size: 4, color: 'black',
    }));

    // Add 'color' layer above lineart, then move it BELOW lineart using move_layer
    txt(await c.call('add_layer', { name: 'color' }));
    txt(await c.call('move_layer', { layer: 'color', below: 'lineart' }));
    const layers = JSON.parse(txt(await c.call('get_palette'))).current.layers.map((l) => l.name);
    assert.deepEqual(layers, ['Background', 'color', 'lineart']);

    // Reference-layer ColorDrop fill on 'color' layer using 'lineart' boundaries + expand=1!
    txt(await c.call('fill', { x: 40, y: 40, referenceLayer: 'lineart', expand: 1, color: '#ff8899', layer: 'color' }));
    assert.deepEqual(await c.pixel(40, 40, 'color'), [255, 136, 153, 255], 'center filled on color layer');
    assert.deepEqual(await c.pixel(5, 5, 'color'), [0, 0, 0, 0], 'did not bleed outside lineart boundary');
    assert.deepEqual(await c.pixel(40, 40, 'lineart'), [0, 0, 0, 0], 'lineart interior stayed untouched');

    // Duplicate 'lineart' layer on a single canvas
    txt(await c.call('duplicate_layer', { layer: 'lineart', name: 'lineart-dup' }));
    assert.equal(JSON.parse(txt(await c.call('get_palette'))).current.layers.length, 4);

    // Test new Procreate blend modes: color_dodge, difference, luminosity, color
    txt(await c.call('add_layer', { name: 'fx-diff', blendMode: 'difference' }));
    txt(await c.call('stroke', { points: [[5, 5]], brush: 'pixel', size: 10, color: '#ffffff' }));
    assert.deepEqual(await c.pixel(5, 5), [0, 0, 0, 255], 'white difference over white yields black');

    txt(await c.call('add_layer', { name: 'fx-color', blendMode: 'color' }));
    txt(await c.call('stroke', { points: [[67, 7]], brush: 'pixel', size: 15, color: '#ff0000' }));
    // Over pure white (lum=1), 'color' blend mode preserves lum=1 -> white; over mid-gray it colorizes!
    txt(await c.call('stroke', { points: [[67, 7]], brush: 'pixel', size: 15, color: '#808080', layer: 'Background' }));
    const colPx = await c.pixel(65, 5);
    assert.ok(colPx[0] > 180 && colPx[1] < 110 && colPx[2] < 110, `color blend mode tints gray red: ${colPx}`);

    // Regression fix: transforming a layer that had alphaLock shading must NOT wipe out its base strokes!
    txt(await c.call('add_layer', { name: 'shaded' }));
    txt(await c.call('stroke', { points: [[20, 60]], brush: 'pen', size: 20, color: '#3b82f6' }));
    txt(await c.call('set_layer', { layer: 'shaded', alphaLock: true }));
    txt(await c.call('stroke', { points: [[2, 55], [38, 55]], brush: 'pen', size: 10, color: '#93c5fd' }));
    txt(await c.call('transform_layer', { layer: 'shaded', dx: 20, dy: 0, flipX: true }));
    assert.equal((await c.pixel(40, 60, 'shaded'))[3], 255, 'transformed alphaLock layer preserved painted pixels');
    assert.equal((await c.pixel(2, 55, 'shaded'))[3], 0, 'alphaLock still prevented shading outside ellipse after transform');

    // Text bounds bug fix: get_layer reports real text width/height, not single anchor point
    txt(await c.call('add_layer', { name: 'title' }));
    txt(await c.call('draw_text', { text: 'PROCREATE', x: 10, y: 10, size: 12, color: 'black' }));
    const tb = JSON.parse(txt(await c.call('get_layer', { layer: 'title' }))).bounds;
    assert.ok(tb.x1 - tb.x0 > 30 && tb.y1 - tb.y0 >= 10, `text bounds cover full block: ${JSON.stringify(tb)}`);
  } finally { c.close(); }
});

test('set_selection, adjust_layer, undo/redo, and transform_canvas (flip, rotate, crop, resize)', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 60, height: 40, subject: 'adjust-and-canvas', background: '#4080c0' }));

    // Selection confines drawing & adjustments
    txt(await c.call('set_selection', { shape: 'rectangle', x: 0, y: 0, width: 30, height: 40 }));
    txt(await c.call('adjust_layer', { invert: true }));
    assert.deepEqual(await c.pixel(10, 10), [191, 127, 63, 255], 'inside selection inverted');
    assert.deepEqual(await c.pixel(45, 10), [64, 128, 192, 255], 'outside selection untouched');

    // Clear selection, apply grayscale + Gaussian blur + noise
    txt(await c.call('set_selection', { clear: true }));
    txt(await c.call('adjust_layer', { grayscale: true, blur: 2, noise: 10 }));
    const gPx = await c.pixel(45, 20);
    assert.ok(Math.abs(gPx[0] - gPx[1]) <= 2 && Math.abs(gPx[1] - gPx[2]) <= 2, `grayscale + mono noise stays gray: ${gPx}`);

    // Undo and Redo cycle!
    txt(await c.call('undo'));
    assert.deepEqual(await c.pixel(45, 10), [64, 128, 192, 255], 'undo reverted adjust_layer');
    txt(await c.call('redo'));
    const redone = await c.pixel(45, 20);
    assert.ok(Math.abs(redone[0] - redone[1]) <= 2, 'redo re-applied adjust_layer');

    // Canvas transforms: flip, rotate 90 (swaps 60x40 -> 40x60), crop, resize, and undo restores dimensions!
    txt(await c.call('add_layer', { name: 'mark' }));
    txt(await c.call('stroke', { points: [[6, 6]], brush: 'pixel', size: 8, color: '#ff0000' }));

    txt(await c.call('transform_canvas', { flip: 'horizontal' }));
    assert.deepEqual(await c.pixel(54, 5, 'mark'), [255, 0, 0, 255], 'horizontal canvas flip moved mark to right');

    txt(await c.call('transform_canvas', { rotate: 90 }));
    let cur = JSON.parse(txt(await c.call('get_palette'))).current;
    assert.deepEqual(cur.canvas, { width: 40, height: 60 }, 'rotate 90 swapped width and height');

    txt(await c.call('transform_canvas', { crop: { x: 0, y: 0, width: 20, height: 20 } }));
    cur = JSON.parse(txt(await c.call('get_palette'))).current;
    assert.deepEqual(cur.canvas, { width: 20, height: 20 }, 'crop updated canvas dimensions');

    txt(await c.call('transform_canvas', { resize: { width: 40, height: 40, mode: 'scale' } }));
    cur = JSON.parse(txt(await c.call('get_palette'))).current;
    assert.deepEqual(cur.canvas, { width: 40, height: 40 }, 'resize updated canvas dimensions');

    // Undo back through resize -> crop -> rotate!
    txt(await c.call('undo'));
    txt(await c.call('undo'));
    txt(await c.call('undo'));
    cur = JSON.parse(txt(await c.call('get_palette'))).current;
    assert.deepEqual(cur.canvas, { width: 60, height: 40 }, 'undo restored original 60x40 canvas size');
  } finally { c.close(); }
});

test('global multilingual draw_text: Latin diacritics, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek, Emoji + SVG + pure-JS vector fallback', async () => {
  const dir = tmp();
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 320, height: 240, subject: 'Global Typography', background: '#111827' }));
    const samples = [
      { name: 'latin', text: 'Café naïve Über Straße €99', font: 'serif', y: 12, color: '#f8fafc' },
      { name: 'cjk', text: '안녕하세요 · 日本語 · 你好世界', font: 'round', y: 44, color: '#fde047' },
      { name: 'arabic', text: 'مرحبا بالعالم', font: 'sans', y: 76, color: '#38bdf8' },
      { name: 'indic-thai', text: 'नमस्ते · สวัสดี', font: 'sans', y: 108, color: '#34d399' },
      { name: 'cyrillic-greek', text: 'Привет · Γειά σου', font: 'mono', y: 140, color: '#f472b6' },
      { name: 'styled', text: 'Global 🎨 Art!', font: 'bold', y: 176, angle: -4, outlineColor: '#000000', outlineWidth: 3, color: '#fb923c' },
    ];
    for (const s of samples) {
      txt(await c.call('add_layer', { name: s.name }));
      txt(await c.call('draw_text', {
        text: s.text, x: 160, y: s.y, size: 20, font: s.font, align: 'center',
        color: s.color, angle: s.angle, outlineColor: s.outlineColor, outlineWidth: s.outlineWidth,
      }));
      const png = decodePNG(Buffer.from(ok(await c.call('view_canvas', { layer: s.name, scale: 1 })).content[0].data, 'base64'));
      let painted = 0;
      for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 20) painted++;
      assert.ok(painted > 40, `script layer "${s.name}" rendered visible pixels (${painted})`);
    }
    const svgPath = join(dir, 'global-text.svg');
    txt(await c.call('save_svg', { path: svgPath }));
    const svg = readFileSync(svgPath, 'utf8');
    assert.match(svg, /direction="auto"/);
    assert.match(svg, /مرحبا بالعالم/);
    assert.match(svg, /日本語/);
    assert.match(svg, /नमस्ते/);
    assert.match(svg, /สวัสดี/);
    assert.match(svg, /Привет/);
    assert.match(svg, /Γειά σου/);
    assert.match(svg, /Café naïve/);
  } finally { c.close(); }

  // Also verify pure-JS vector fallback works deterministically when OS text rendering is disabled.
  const cVec = await connect({ env: { DRAWING_MCP_PREVIEW: '0', DRAWING_MCP_TEXT_ENGINE: 'vector' } });
  try {
    txt(await cVec.call('new_canvas', { width: 240, height: 120, subject: 'Vector Fallback' }));
    txt(await cVec.call('add_layer', { name: 'vec' }));
    txt(await cVec.call('draw_text', { text: 'Café Привет Γειά 안녕 €50', x: 10, y: 20, size: 16, font: 'sans', color: '#ffffff' }));
    const png = decodePNG(Buffer.from(ok(await cVec.call('view_canvas', { layer: 'vec', scale: 1 })).content[0].data, 'base64'));
    let painted = 0;
    for (let i = 3; i < png.data.length; i += 4) if (png.data[i] > 20) painted++;
    assert.ok(painted > 80, `pure-JS vector fallback rendered global glyphs (${painted} px)`);
  } finally { cVec.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('save_svg keeps what the raster shows: tapered 2-point strokes swell, a wide glow is not clipped, text hangs from its top in WebKit too', async () => {
  const dir = tmp(), c = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    txt(await c.call('new_canvas', { width: 240, height: 160, background: '#101828' }));
    txt(await c.call('add_layer', { name: 'star' }));
    txt(await c.call('stroke', { brush: 'ink', size: 12, taper: 1, color: '#ffffff', points: [[40, 80], [120, 80]] }));
    txt(await c.call('add_layer', { name: 'moon' }));
    txt(await c.call('draw_gradient', { shape: 'ellipse', cx: 190, cy: 40, rx: 8, ry: 8, color: '#ffe9a8' }));
    txt(await c.call('layer_effect', { effect: 'glow', layer: 'moon', color: '#ffe9a8', size: 10, blur: 18 }));
    txt(await c.call('add_layer', { name: 'words' }));
    txt(await c.call('draw_text', { text: 'Top\nSecond', x: 120, y: 100, align: 'center', size: 18, color: '#ffffff' }));
    const file = join(dir, 'fidelity.svg');
    txt(await c.call('save_svg', { path: file, mode: 'vector' }));
    const svg = readFileSync(file, 'utf8');

    // The 80px stroke is a ribbon sampled along its length: at its middle it is as wide as the brush, not a hairline.
    const ribbon = svg.match(/<g[^>]*id="[^"]*star[^"]*"[^>]*>.*?<path d="([^"]+)"/s)?.[1];
    assert.ok(ribbon, 'the tapered stroke is a filled ribbon');
    const ys = [...ribbon.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].filter((m) => Math.abs(+m[1] - 80) < 6).map((m) => +m[2]);
    assert.ok(ys.length >= 2 && Math.max(...ys) - Math.min(...ys) > 9, `ribbon is ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)}px wide at its middle`);

    // The glow reaches about 42px from a 16px disc: its filter region is the canvas plus that reach, not a box around the disc.
    const region = svg.match(/<filter id="[^"]+" filterUnits="userSpaceOnUse" x="(-?\d+)" y="(-?\d+)" width="(\d+)" height="(\d+)">/);
    assert.ok(region, 'effect filters use a canvas-sized region');
    const [x, y, w, h] = region.slice(1).map(Number);
    assert.ok(x <= -30 && y <= -30 && w >= 240 + 60 && h >= 160 + 60, `filter region ${x},${y} ${w}x${h}`);
    assert.doesNotMatch(svg, /<filter id="[^"]+" x="-25%"/);

    // Every line names its baseline: <text> alone is not enough where dominant-baseline is not inherited.
    const spans = [...svg.matchAll(/<tspan [^>]*>/g)].map((m) => m[0]);
    assert.equal(spans.length, 2);
    for (const s of spans) assert.match(s, /dominant-baseline="hanging"/);
  } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
});
