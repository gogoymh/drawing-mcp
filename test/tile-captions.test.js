import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_BG, QUERY_COLOR, captionLayout, wrapCaption, tileCaptions, readCaption } from '../src/tile-captions.js';

test('captions: bitmap font renders and decodes all 95 printable ASCII characters at 1x and 2x scale', () => {
  const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('').trim();
  for (const [width, expectedScale] of [[120, 1], [256, 2]]) {
    const { scale } = captionLayout(width);
    assert.equal(scale, expectedScale);
    const { height, strips } = tileCaptions([{ query: ascii }, { query: 'cafe\u0301 🎨' }], width);
    assert.ok(height > 0);
    const first = readCaption(strips[0], width, 0, 0, width, height, 4);
    assert.equal(first.filter(Boolean).join(''), ascii);
    const second = readCaption(strips[1], width, 0, 0, width, height, 4);
    assert.equal(second.filter(Boolean).join(' '), 'cafe? ?');
  }
});

test('captions: long queries wrap to the tile width without clipping, and overlong words split cleanly', () => {
  const query = 'a glass of water, a lemon and a copper kettle on a kitchen table in morning light';
  for (const width of [48, 256, 384]) {
    const { inset, columns } = captionLayout(width);
    const wrapped = wrapCaption(query, columns);
    assert.ok(wrapped.length >= 2, `wraps at width ${width}`);
    for (const line of wrapped) assert.ok(line.length <= columns, `"${line}" <= ${columns}`);
    assert.equal(wrapped.join(' '), query);

    const { height, strips: [strip] } = tileCaptions([{ query }], width);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x >= inset && x < width - inset && y >= inset && y < height - inset) continue;
        const p = (y * width + x) * 4;
        assert.deepEqual([...strip.subarray(p, p + 4)], CAPTION_BG, `margin stays clean at (${x}, ${y}) for width ${width}`);
      }
    }
    const decoded = readCaption(strip, width, 0, 0, width, height, 4);
    assert.deepEqual(decoded, wrapped);
  }

  const longWord = 'supercalifragilisticexpialidocious';
  const { columns } = captionLayout(64);
  const { height, strips: [strip] } = tileCaptions([{ query: longWord }], 64);
  const decoded = readCaption(strip, 64, 0, 0, 64, height, 4);
  assert.ok(decoded.length >= 3);
  for (const line of decoded) assert.ok(line.length <= columns);
  assert.equal(decoded.join(''), longWord);
});

test('captions: tiles share a query-only caption height without score lines, and uncaptioned clips add zero height', () => {
  assert.deepEqual(tileCaptions([{ width: 64, height: 64, frames: [] }], 256), { height: 0, strips: [null] });

  const width = 256;
  const { inset, lineHeight } = captionLayout(width);
  const clips = [
    { query: 'a bicycle', score: 9 },
    { query: 'a fox curled up asleep in fresh snow under a pine tree at dusk', score: 8 },
    { query: 'draft sketch' },
  ];
  const { height, strips } = tileCaptions(clips, width);
  const lines = strips.map((s) => readCaption(s, width, 0, 0, width, height, 4));

  // Short 1-line query pads trailing rows with blank background to match the multi-line query next to it, with no score row.
  assert.equal(lines[0][0], 'a bicycle');
  assert.ok(lines[0].slice(1).every((l) => l === ''), `padding rows stay blank: ${JSON.stringify(lines[0])}`);

  assert.ok(lines[1].length >= 3);
  assert.equal(lines[1].join(' '), clips[1].query);

  assert.equal(lines[2][0], 'draft sketch');
  assert.ok(lines[2].slice(1).every((l) => l === ''));
  for (const tileLines of lines) {
    assert.ok(!tileLines.some((l) => /\/\d+|Unscored/.test(l)), `no score rendered: ${JSON.stringify(tileLines)}`);
  }

  const rowColors = (strip, rowIndex) => {
    const y0 = inset + rowIndex * lineHeight, y1 = y0 + lineHeight, found = new Set();
    for (let y = y0; y < y1; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4, rgba = [...strip.subarray(p, p + 4)];
      if (rgba.some((v, i) => v !== CAPTION_BG[i])) found.add(rgba.join(','));
    }
    return [...found];
  };
  assert.deepEqual(rowColors(strips[0], 0), [QUERY_COLOR.join(',')]);
  assert.deepEqual(rowColors(strips[0], lines[0].length - 1), []);
});
