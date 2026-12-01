import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from './client.js';
import { decodePNG } from '../src/png.js';
import { decodeGIF } from './gifdecode.js';

function getText(res) {
  return res.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

function pixelAt(png, x, y) {
  const o = (y * png.width + x) * 4;
  return [png.data[o], png.data[o + 1], png.data[o + 2], png.data[o + 3]];
}

test('draw_light: pool, beam, ring, sparkle, and flare brighten layers cleanly with symmetry & selection', async () => {
  const { call, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    await call('new_canvas', { width: 128, height: 128, background: '#101428' });

    // 1. Radial light pool lifts dark blue sky smoothly toward warm gold/white core
    const rPool = await call('draw_light', { kind: 'pool', cx: 64, cy: 64, radius: 42, color: '#ff9a3c', intensity: 1.0, blend: 'add' });
    assert.ok(!rPool.isError, getText(rPool));
    const v1 = await call('view_canvas', { scale: 1 });
    const img1 = decodePNG(Buffer.from(v1.content[0].data, 'base64'));
    const center = pixelAt(img1, 64, 64);
    const mid = pixelAt(img1, 86, 64);
    const corner = pixelAt(img1, 4, 4);
    assert.ok(center[0] > 230 && center[1] > 200, `core is bright warm light: ${center}`);
    assert.ok(mid[0] > corner[0] + 15 && mid[0] < center[0], `smooth radial falloff: corner=${corner[0]} mid=${mid[0]} center=${center[0]}`);
    assert.deepEqual(corner, [16, 20, 40, 255], 'pixels outside light radius are untouched');

    // 2. Transparent lighting layer with beam, ring, sparkle, flare + vertical symmetry
    await call('add_layer', { name: 'Lights', blendMode: 'add' });
    await call('set_symmetry', { mode: 'vertical', cx: 64 });
    const rSparkle = await call('draw_light', { kind: 'sparkle', cx: 30, cy: 32, size: 18, color: '#88ddff', intensity: 0.9 });
    assert.match(getText(rSparkle), /vertical symmetry ×2/);
    await call('set_symmetry', { mode: 'off' });

    await call('draw_light', { kind: 'beam', x0: 12, y0: 100, x1: 116, y1: 100, radius: 12, color: '#66ccff', taper: 0.5 });
    await call('draw_light', { kind: 'ring', cx: 64, cy: 64, rx: 48, ry: 18, thickness: 8, startAngle: 0, endAngle: 180, color: '#ffd866' });
    await call('draw_light', { kind: 'flare', cx: 64, cy: 20, size: 28, color: '#fff0aa', streak: true });

    const vL = await call('view_canvas', { layer: 'Lights', scale: 1 });
    const imgL = decodePNG(Buffer.from(vL.content[0].data, 'base64'));
    assert.ok(pixelAt(imgL, 30, 32)[3] > 180 && pixelAt(imgL, 98, 32)[3] > 180, 'symmetrical sparkles painted on both sides');
    assert.ok(pixelAt(imgL, 64, 100)[3] > 180, 'glowing beam painted across y=100');
    assert.ok(pixelAt(imgL, 64, 82)[3] > 100, 'lower arc of elliptical ring painted');
    assert.ok(pixelAt(imgL, 64, 20)[3] > 200, 'flare core painted at (64, 20)');
  } finally {
    close();
  }
});

test('draw_texture: deterministic FBM clouds, tileable wrapping, and shape clipping', async () => {
  const { call, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    await call('new_canvas', { width: 96, height: 96, background: '#1e3554' });

    // Tileable clouds wrap cleanly from left edge to right edge
    await call('add_layer', { name: 'Clouds' });
    const rTex = await call('draw_texture', { kind: 'clouds', color: '#ffffff', scale: 24, seed: 42, tileable: true, opacity: 0.9, threshold: 0.3 });
    assert.ok(!rTex.isError, getText(rTex));
    const v1 = await call('view_canvas', { layer: 'Clouds', scale: 1 });
    const img1 = decodePNG(Buffer.from(v1.content[0].data, 'base64'));
    let edgeDiff = 0;
    let nonZero = 0;
    for (let y = 0; y < 96; y++) {
      const left = pixelAt(img1, 0, y)[3];
      const right = pixelAt(img1, 95, y)[3];
      edgeDiff += Math.abs(left - right);
      if (left > 10) nonZero++;
    }
    assert.ok(nonZero > 0, 'tileable clouds rendered visible alpha');
    assert.ok(edgeDiff / 96 < 25, `tileable left/right seam is smooth (avg diff ${(edgeDiff / 96).toFixed(1)})`);

    // Shape-clipped wood texture stays inside the ellipse
    await call('add_layer', { name: 'WoodDisc' });
    await call('draw_texture', {
      kind: 'wood', color: '#c88c52', secondaryColor: '#6e3f1d',
      scale: 20, seed: 7, opacity: 1, shape: 'ellipse', cx: 48, cy: 48, rx: 28, ry: 28,
    });
    const v2 = await call('view_canvas', { layer: 'WoodDisc', scale: 1 });
    const img2 = decodePNG(Buffer.from(v2.content[0].data, 'base64'));
    assert.equal(pixelAt(img2, 4, 4)[3], 0, 'pixels outside shape clip stay transparent');
    assert.equal(pixelAt(img2, 48, 48)[3], 255, 'pixels inside shape clip are textured');

    // Other texture kinds run cleanly without error
    for (const kind of ['watercolor', 'grain', 'marble', 'foliage', 'ripples']) {
      const r = await call('draw_texture', { kind, scale: 18, opacity: 0.4, seed: 3 });
      assert.ok(!r.isError, `${kind} texture failed: ${getText(r)}`);
    }
  } finally {
    close();
  }
});

test('draw_scatter: deterministic seeded particles (petals, stars, bokeh, rain, bubbles) and organic branching', async () => {
  const { call, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    await call('new_canvas', { width: 128, height: 128 });

    // Deterministic reproducibility: same seed produces identical pixels
    await call('add_layer', { name: 'A' });
    await call('draw_scatter', { kind: 'petals', count: 25, seed: 99, colors: ['#ffb8d0', '#ffe0eb'], size: [5, 11] });
    await call('add_layer', { name: 'B' });
    await call('draw_scatter', { kind: 'petals', count: 25, seed: 99, colors: ['#ffb8d0', '#ffe0eb'], size: [5, 11] });
    const vA = await call('view_canvas', { layer: 'A', scale: 1 });
    const vB = await call('view_canvas', { layer: 'B', scale: 1 });
    assert.equal(vA.content[0].data, vB.content[0].data, 'identical seed yields bit-identical scatter');

    // Organic branch / lightning with forks & glow
    await call('add_layer', { name: 'Bolt' });
    const rBranch = await call('draw_scatter', { kind: 'branch', from: [64, 8], to: [64, 120], forks: 4, jag: 0.22, size: 4, glow: 8, color: '#99ddff', seed: 5 });
    assert.match(getText(rBranch), /Scattered 5 branch/);
    const vBolt = await call('view_canvas', { layer: 'Bolt', scale: 1 });
    const imgBolt = decodePNG(Buffer.from(vBolt.content[0].data, 'base64'));
    let lit = 0;
    for (let i = 3; i < imgBolt.data.length; i += 4) if (imgBolt.data[i] > 100) lit++;
    assert.ok(lit > 200, `lightning branch rendered ${lit} solid/glowing pixels`);

    // Remaining scatter kinds run cleanly
    for (const kind of ['leaves', 'snow', 'rain', 'sparks', 'bubbles', 'stars', 'bokeh', 'dust']) {
      const r = await call('draw_scatter', { kind, count: 12, seed: 2 });
      assert.ok(!r.isError, `${kind} scatter failed: ${getText(r)}`);
    }
  } finally {
    close();
  }
});

test('set_pose_guide: returns 2D projected 3D IK joints, renders non-destructive guide overlay, and stamps draft layer', async () => {
  const { call, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    await call('new_canvas', { width: 256, height: 256, background: '#ffffff' });

    const rPose = await call('set_pose_guide', {
      preset: 'action_slash', proportion: 'anime', x: 128, y: 230, height: 190, yaw: 35,
      rightHand: [200, 110],
    });
    assert.ok(!rPose.isError, getText(rPose));
    const rawText = getText(rPose);
    const info = JSON.parse(rawText.slice(rawText.indexOf('\n{') + 1));
    assert.equal(info.preset, 'action_slash');
    assert.equal(info.proportion, 'anime');
    for (const j of ['head', 'neck', 'chest', 'pelvis', 'shoulderL', 'elbowL', 'handL', 'shoulderR', 'elbowR', 'handR', 'hipL', 'kneeL', 'footL', 'hipR', 'kneeR', 'footR']) {
      assert.ok(Array.isArray(info.joints[j]) && info.joints[j].length === 2, `missing joint ${j}`);
    }
    assert.ok(info.joints.head[1] < info.joints.chest[1] && info.joints.chest[1] < info.joints.pelvis[1], 'head above chest above pelvis');

    // Non-destructive overlay: canvas itself is still pure white, guides=true shows blueprint mannequin
    const plain = await call('view_canvas', { scale: 1 });
    const guided = await call('view_canvas', { scale: 1, guides: true });
    assert.notEqual(plain.content[0].data, guided.content[0].data, 'guides=true draws mannequin overlay without modifying canvas');
    const plainImg = decodePNG(Buffer.from(plain.content[0].data, 'base64'));
    assert.deepEqual(pixelAt(plainImg, Math.round(info.joints.head[0]), Math.round(info.joints.head[1])), [255, 255, 255, 255]);

    // Stamping onto a draft layer paints the mannequin onto that layer
    const rStamp = await call('set_pose_guide', { preset: 'wave', proportion: 'chibi', x: 128, y: 220, height: 160, stampLayer: 'Mannequin' });
    assert.match(getText(rStamp), /Stamped blueprint mannequin onto layer "Mannequin"/);
    const vLayer = await call('view_canvas', { layer: 'Mannequin', scale: 1 });
    const mImg = decodePNG(Buffer.from(vLayer.content[0].data, 'base64'));
    let painted = 0;
    for (let i = 3; i < mImg.data.length; i += 4) if (mImg.data[i] > 20) painted++;
    assert.ok(painted > 400, `stamped mannequin painted ${painted} pixels`);

    // Clearing the guide removes it from guides=true
    await call('set_pose_guide', { preset: 'off' });
    const afterOff = await call('view_canvas', { layer: 'Background', scale: 1, guides: true });
    assert.equal(afterOff.content[0].data, plain.content[0].data, 'preset="off" clears pose guide overlay');
  } finally {
    close();
  }
});

test('animation choreography & color grading: punchy easings, motion trails, shake, durationMs, gradientMap, and hue_shifted ramps', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-mcp-helpers-'));
  const { call, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    // Palette ramps & hue-shifted shading
    const rRamps = await call('manage_palette', { action: 'ramps' });
    const ramps = JSON.parse(getText(rRamps));
    const names = Object.keys(ramps.ramps);
    assert.ok(names.includes('sunset') && names.includes('sakura'), 'curated painterly ramps available');
    assert.ok(!names.includes('gameboy'), 'no retro pixel-art gameboy preset');

    // Animation with punchy ease_out_back, motion trail, camera shake, per-frame durationMs, and allFrames gradientMap
    await call('new_animation', { width: 96, height: 96, frames: 6, fps: 12, background: '#141824' });
    await call('add_layer', { name: 'Orb' });
    await call('draw_light', { kind: 'pool', cx: 20, cy: 48, radius: 14, color: '#ffbb55', intensity: 1.0 });

    const rTween = await call('tween_frames', {
      layer: 'Orb', startFrame: 1, endFrame: 6,
      from: { dx: 0, dy: 0 }, to: { dx: 56, dy: 0 },
      easing: 'ease_out_back',
      trail: { count: 3, opacity: 0.45, tint: '#66aaff' },
      shake: { amplitude: 3, seed: 7, decay: true },
    });
    assert.ok(!rTween.isError, getText(rTween));
    assert.match(getText(rTween), /easing=ease_out_back, trail=3, shake=3px/);

    // Frame 3 should have wide trailing ghost pixels behind the fast-moving orb (ease_out_back zooms forward early)
    const vF3 = await call('view_canvas', { frame: 3, layer: 'Orb', scale: 1 });
    const imgF3 = decodePNG(Buffer.from(vF3.content[0].data, 'base64'));
    let wideSpread = 0;
    for (let x = 10; x < 90; x++) if (pixelAt(imgF3, x, 48)[3] > 20) wideSpread++;
    assert.ok(wideSpread > 35, `motion trail spans ${wideSpread}px horizontally across frame 3`);

    // Frame 4 with ease_out_back overshoots past x=20+56=76
    const vF4 = await call('view_canvas', { frame: 4, layer: 'Orb', scale: 1 });
    const imgF4 = decodePNG(Buffer.from(vF4.content[0].data, 'base64'));
    let maxBrightX = 0;
    for (let x = 0; x < 96; x++) if (pixelAt(imgF4, x, 48)[3] > 180) maxBrightX = x;
    assert.ok(maxBrightX > 76, `ease_out_back overshoots target x=76 on frame 4 (reached x=${maxBrightX})`);

    // Hit-stop custom durationMs on frame 4 + smooth gradientMap across allFrames
    await call('select_frame', { frame: 4, durationMs: 240 });
    const rAdj = await call('adjust_layer', { layer: 'Orb', gradientMap: 'sunset', allFrames: true });
    assert.match(getText(rAdj), /Adjusted across 6 animation frame/);

    const gifPath = join(dir, 'motion.gif');
    const rGif = await call('save_animation', { path: gifPath });
    assert.ok(!rGif.isError, getText(rGif));
    const decoded = decodeGIF(readFileSync(gifPath));
    assert.equal(decoded.frames.length, 6);
    assert.ok(decoded.frames[3].delay >= 220 && decoded.frames[3].delay <= 260, `frame 4 hold delay honored: ${decoded.frames[3].delay}ms`);
  } finally {
    close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pixel-art-only save_spritesheet tool is removed', async () => {
  const { rpc, close } = await connect({ env: { DRAWING_MCP_PREVIEW: '0' } });
  try {
    const { result } = await rpc('tools/list', {});
    const names = new Set(result.tools.map((t) => t.name));
    assert.ok(!names.has('save_spritesheet'), 'save_spritesheet should not be exposed');
    assert.ok(names.has('draw_light') && names.has('draw_texture') && names.has('draw_scatter') && names.has('set_pose_guide'));
  } finally {
    close();
  }
});
