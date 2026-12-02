import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DrawingBoard } from '../src/tools.js';
import { decodePNG } from '../src/png.js';
import { connect } from './client.js';

const getImages = (r) => r.content.filter((i) => i.type === 'image');
const getText = (r) => r.content.findLast((i) => i.type === 'text')?.text ?? '';
const decodeFirstImage = (r) => {
  const img = getImages(r)[0];
  assert.ok(img, `expected PNG image in response: ${JSON.stringify(r)}`);
  return decodePNG(Buffer.from(img.data, 'base64'));
};
const pxAt = (decoded, x, y) => {
  const i = (y * decoded.width + x) * 4;
  return [decoded.data[i], decoded.data[i + 1], decoded.data[i + 2], decoded.data[i + 3]];
};

test('zoom in and reset returns magnified PNG and restores full canvas', async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 400, height: 300, background: '#ffffff' });
  await b.call('draw_gradient', {
    shape: 'rectangle', x: 208, y: 142, width: 8, height: 8, color: '#ff2244',
  });

  // 1) Box zoom
  const zBox = await b.call('set_zoom', { x: 180, y: 120, width: 80, height: 60, scale: 4 });
  assert.equal(zBox.isError, undefined);
  const imgBox = decodeFirstImage(zBox);
  assert.equal(imgBox.width, 320);
  assert.equal(imgBox.height, 240);
  assert.match(getText(zBox), /Zoomed into \(180, 120\) 80x60/);
  assert.match(getText(zBox), /shown at 4x/);
  // Red square (210, 145) maps to ((210 - 180) * 4 + 1, (145 - 120) * 4 + 1) in zoomed image
  assert.deepEqual(pxAt(imgBox, (210 - 180) * 4 + 1, (145 - 120) * 4 + 1), [255, 34, 68, 255]);
  assert.deepEqual(pxAt(imgBox, 4, 4), [255, 255, 255, 255]);

  const palZoomed = JSON.parse(getText(await b.call('get_palette', {})));
  assert.deepEqual(palZoomed.current.zoom, { x: 180, y: 120, width: 80, height: 60, factor: 5, scale: 4 });

  // 2) Center + factor zoom
  const zCenter = await b.call('set_zoom', { center: [210, 145], factor: 4 });
  assert.equal(zCenter.isError, undefined);
  const imgCenter = decodeFirstImage(zCenter);
  // 400/4 = 100, 300/4 = 75, autoZoomScale upscales 4x -> 400x300
  assert.equal(imgCenter.width, 400);
  assert.equal(imgCenter.height, 300);
  assert.match(getText(zCenter), /Zoomed into \(160, 108\) 100x75 \(4x\)/);
  assert.deepEqual(pxAt(imgCenter, (210 - 160) * 4 + 1, (145 - 108) * 4 + 1), [255, 34, 68, 255]);

  // 3) Reset with reset: true and factor: 1
  const zReset = await b.call('set_zoom', { reset: true });
  assert.equal(zReset.isError, undefined);
  const imgReset = decodeFirstImage(zReset);
  assert.equal(imgReset.width, 400);
  assert.equal(imgReset.height, 300);
  assert.match(getText(zReset), /Zoom reset to full canvas \(400x300\)/);
  assert.equal(JSON.parse(getText(await b.call('get_palette', {}))).current.zoom, null);

  await b.call('set_zoom', { factor: 2 });
  assert.ok(b.zoom);
  const zFactor1 = await b.call('set_zoom', { factor: 1 });
  assert.equal(b.zoom, null);
  assert.match(getText(zFactor1), /Zoom reset to full canvas/);
});

test('view_canvas respects active zoom, full=true and one-off crop', async () => {
  const b = new DrawingBoard({ autoView: 0 });
  await b.call('new_canvas', { width: 320, height: 240, background: '#ffffff' });
  await b.call('draw_gradient', { shape: 'rectangle', x: 48, y: 48, width: 8, height: 8, color: '#0055ff' });
  await b.call('draw_gradient', { shape: 'rectangle', x: 258, y: 178, width: 8, height: 8, color: '#00aa44' });

  await b.call('set_zoom', { x: 240, y: 160, width: 40, height: 40, scale: 5 });

  // Plain view_canvas uses active zoom automatically without passing crop
  const vZoom = await b.call('view_canvas', {});
  const imgZoom = decodeFirstImage(vZoom);
  assert.equal(imgZoom.width, 200);
  assert.equal(imgZoom.height, 200);
  assert.match(getText(vZoom), /zoom \(240,160 40x40 6x\)/);
  assert.deepEqual(pxAt(imgZoom, (260 - 240) * 5 + 1, (180 - 160) * 5 + 1), [0, 170, 68, 255]);

  // full: true shows the whole canvas while keeping active zoom intact
  const vFull = await b.call('view_canvas', { full: true });
  const imgFull = decodeFirstImage(vFull);
  assert.equal(imgFull.width, 320);
  assert.equal(imgFull.height, 240);
  assert.match(getText(vFull), /full canvas \(zoom kept\)/);
  assert.deepEqual(pxAt(imgFull, 50, 50), [0, 85, 255, 255]);
  assert.deepEqual(pxAt(imgFull, 260, 180), [0, 170, 68, 255]);

  // Active zoom is still preserved on the next view_canvas()
  const vZoomAgain = await b.call('view_canvas', {});
  assert.equal(decodeFirstImage(vZoomAgain).width, 200);

  // One-off crop overrides for a single call without overwriting active zoom
  const vCrop = await b.call('view_canvas', { crop: { x: 40, y: 40, width: 30, height: 30 }, scale: 2 });
  const imgCrop = decodeFirstImage(vCrop);
  assert.equal(imgCrop.width, 60);
  assert.equal(imgCrop.height, 60);
  assert.deepEqual(pxAt(imgCrop, (50 - 40) * 2 + 1, (50 - 40) * 2 + 1), [0, 85, 255, 255]);
  assert.deepEqual(b.zoom, { x: 240, y: 160, width: 40, height: 40, factor: 6, scale: 5 });
});

test('draw and inspect while zoomed updates canvas, view_canvas and auto-view', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-zoom-'));
  try {
    const b = new DrawingBoard({ autoView: 3 });
    await b.call('new_canvas', { width: 400, height: 400, background: '#ffffff' });

    // Zoom 4x into detail region (150, 100) 100x100 -> shown at 4x (400x400)
    const z = await b.call('set_zoom', { center: [200, 150], factor: 4 });
    assert.equal(decodeFirstImage(z).width, 400);

    // Paint step 1: closed outline around (180..220, 130..170)
    const s1 = await b.call('stroke', {
      brush: 'pen', size: 4, color: '#221e1c', closed: true,
      points: [[180, 130], [220, 130], [220, 170], [180, 170]],
    });
    assert.equal(getImages(s1).length, 0);

    // Paint step 2: fill inside the box at (200, 150)
    const s2 = await b.call('fill', { x: 200, y: 150, color: '#3388ff' });
    assert.equal(getImages(s2).length, 0);

    // Paint step 3: erase specular highlight dot at (206, 144) -> triggers zoomed auto-view!
    const s3 = await b.call('erase', {
      eraser: 'eraser', hardness: 1, size: 8, points: [[206, 144], [206, 144]],
    });
    assert.equal(s3.isError, undefined);
    assert.equal(getImages(s3).length, 1, '3rd paint step while zoomed attaches zoomed auto-view');
    assert.match(getText(s3), /Auto zoom view after 3 painting step\(s\)/);
    const autoImg = decodeFirstImage(s3);
    assert.equal(autoImg.width, 400);
    assert.equal(autoImg.height, 400);
    // (200, 150) is blue iris fill; (206, 144) is erased back to white paper
    assert.deepEqual(pxAt(autoImg, (200 - 150) * 4 + 1, (150 - 100) * 4 + 1), [51, 136, 255, 255]);
    assert.deepEqual(pxAt(autoImg, (206 - 150) * 4 + 1, (144 - 100) * 4 + 1), [255, 255, 255, 255]);

    // Re-inspecting with view_canvas() shows the same zoomed region cleanly
    const vAfter = decodeFirstImage(await b.call('view_canvas', {}));
    assert.deepEqual(pxAt(vAfter, (200 - 150) * 4 + 1, (150 - 100) * 4 + 1), [51, 136, 255, 255]);
    assert.deepEqual(pxAt(vAfter, (206 - 150) * 4 + 1, (144 - 100) * 4 + 1), [255, 255, 255, 255]);

    // Exporting with save_canvas still performs full-canvas safety check and saves full 400x400 artwork
    const outPath = join(dir, 'zoomed-detail.png');
    const saved = await b.call('save_canvas', { path: outPath });
    assert.equal(getImages(saved).length, 1, 'export attaches full canvas check when unseen full');
    assert.match(getText(saved), /Final check before export/);
    const filePng = decodePNG(readFileSync(outPath));
    assert.equal(filePng.width, 400);
    assert.equal(filePng.height, 400);
    assert.deepEqual(pxAt(filePng, 200, 150), [51, 136, 255, 255]);
    assert.deepEqual(pxAt(filePng, 206, 144), [255, 255, 255, 255]);
    assert.deepEqual(pxAt(filePng, 10, 10), [255, 255, 255, 255]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pan, clamping, reset and protocol expose set_zoom cleanly', async () => {
  const c = await connect({ env: { DRAWING_MCP_PREVIEW: '0', DRAWING_MCP_AUTO_VIEW: '0' } });
  try {
    const { tools } = (await c.rpc('tools/list', {})).result;
    const zoomTool = tools.find((t) => t.name === 'set_zoom');
    assert.ok(zoomTool, 'tools/list must include set_zoom');
    assert.equal(zoomTool.inputSchema.type, 'object');
    const drawPrompt = (await c.rpc('prompts/get', { name: 'draw', arguments: {} })).result;
    assert.match(drawPrompt.messages[0].content.text, /set_zoom/);

    // Calling set_zoom before new_canvas fails gracefully
    const noCanvas = await c.call('set_zoom', { factor: 2 });
    assert.equal(noCanvas.isError, true);

    await c.call('new_canvas', { width: 300, height: 200, background: '#ffffff' });

    // Panning without active zoom fails gracefully
    const noZoomPan = await c.call('set_zoom', { dx: 20, dy: 10 });
    assert.equal(noZoomPan.isError, true);

    // Invalid factor < 1 fails gracefully
    const badFactor = await c.call('set_zoom', { factor: 0.5 });
    assert.equal(badFactor.isError, true);

    // Zoom in 3x around center -> 100x67 at (100, 67)
    const z1 = await c.call('set_zoom', { center: [150, 100], factor: 3 });
    assert.equal(z1.isError, undefined);
    assert.match(getText(z1), /Zoomed into \(100, 67\) 100x67/);

    // Pan beyond right and top edges -> clamped to (200, 0) while preserving 100x67 window
    const zPan = await c.call('set_zoom', { dx: 500, dy: -500 });
    assert.equal(zPan.isError, undefined);
    assert.match(getText(zPan), /Zoomed into \(200, 0\) 100x67/);

    // Negative origin and near-edge box -> clamped inside 300x200
    const zClamp = await c.call('set_zoom', { x: -40, y: 160, width: 120, height: 80 });
    assert.equal(zClamp.isError, undefined);
    assert.match(getText(zClamp), /Zoomed into \(0, 120\) 120x80/);

    // transform_canvas clears zoom
    await c.call('transform_canvas', { flip: 'horizontal' });
    const afterFlip = JSON.parse(getText(await c.call('get_palette', {})));
    assert.equal(afterFlip.current.zoom, null);

    // Re-zoom, then new_canvas clears zoom
    await c.call('set_zoom', { factor: 2 });
    assert.ok(JSON.parse(getText(await c.call('get_palette', {}))).current.zoom);
    await c.call('new_canvas', { width: 256, height: 256 });
    assert.equal(JSON.parse(getText(await c.call('get_palette', {}))).current.zoom, null);
  } finally {
    c.close();
  }
});
