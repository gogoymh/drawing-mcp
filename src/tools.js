// MCP tool definitions and handlers for the drawing board.
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import * as canvasMod from './canvas.js';
import { Canvas, BRUSHES, BRUSH_GROUPS, BLEND_MODES, PALETTE, MAX_SIDE, parseColor, layerPixels, over, buildSpriteSheet } from './canvas.js';
import { HARMONY_SCHEMES, COLOR_RAMPS, DITHER_MODES, colorHarmony, formatHsl, getPresetRamp, generateHueShiftedRamp, mixColors, resolveDitherMode, rgbaToHex } from './color.js';
import { smoothPolyline, bezierPolyline, symmetryTransforms } from './curves.js';
import { decodePNG, encodeAPNG, encodePNG } from './png.js';
import { encodeGIF } from './gif.js';
import { Recorder, resize } from './recorder.js';
import { exportAnimationSVG, exportCanvasSVG } from './svg.js';
import { stampTinyText } from './text.js';
import { writeMP4 } from './video.js';
import { writeWebP } from './webp.js';

const point = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3, description: '[x, y] or [x, y, pressure (0.05..1)] in pixels, origin top-left' };
const point2d = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[x, y] in pixels, origin top-left' };
const points = { type: 'array', items: point };
const colorSchema = { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 4 }] };
const layerRef = { type: ['string', 'integer'], description: 'Layer name or index (0 = bottom)' };
const ERASERS = Object.keys(BRUSHES).filter((k) => BRUSHES[k].erase);
const SHAPES = ['rectangle', 'rounded_rectangle', 'ellipse', 'arc', 'polygon'];
const SYMMETRY_MODES = ['off', 'vertical', 'horizontal', 'quadrant', 'radial'];
const EASINGS = ['linear', 'ease_in', 'ease_out', 'ease_in_out', 'ping_pong', 'sine'];
const MAX_FRAMES = 120;
const MAX_FPS = 60;
const canvasProps = {
  width: { type: 'integer', minimum: 1, maximum: MAX_SIDE, description: 'Canvas width in pixels' },
  height: { type: 'integer', minimum: 1, maximum: MAX_SIDE, description: 'Canvas height in pixels' },
  subject: { type: 'string', description: 'What the user wants drawn' },
  background: { description: 'Background color (default transparent)', type: 'string' },
};
const frameIndex = { type: 'integer', minimum: 1, maximum: MAX_FRAMES };
const inlinePaintProps = {
  layer: { ...layerRef, description: 'Optional target layer for this call only (leaves active layer unchanged)' },
  brush: { type: 'string', enum: Object.keys(BRUSHES), description: 'Optional brush for this call only' },
  size: { type: 'number', minimum: 1, maximum: 512, description: 'Optional brush diameter in px for this call only' },
  opacity: { type: 'number', minimum: 0, maximum: 1, description: 'Optional opacity (0-1) for this call only' },
  hardness: { type: 'number', minimum: 0, maximum: 1, description: 'Optional brush edge hardness (0-1) for this call only' },
  taper: { type: 'number', minimum: 0, maximum: 1, description: 'Optional stroke end taper (0-1) for this call only' },
  pressureOpacity: { type: ['boolean', 'number'], description: 'Scale stroke opacity by point pressure (true or exponent 0-2)' },
  color: { ...colorSchema, description: 'Optional paint color for this call only (leaves selected color unchanged)' },
};
const shapeProps = {
  x: { type: 'number', description: 'rectangle/rounded_rectangle: left' }, y: { type: 'number', description: 'rectangle/rounded_rectangle: top' },
  width: { type: 'number' }, height: { type: 'number' },
  radius: { type: 'number', minimum: 0, description: 'rounded_rectangle: corner radius in px' },
  cx: { type: 'number', description: 'ellipse/arc: center x' }, cy: { type: 'number', description: 'ellipse/arc: center y' },
  rx: { type: 'number' }, ry: { type: 'number' },
  startAngle: { type: 'number', description: 'arc: start angle in degrees (0 = right, 90 = down)' },
  endAngle: { type: 'number', description: 'arc: end angle in degrees' },
  close: { type: ['string', 'boolean'], description: 'arc: "pie", "chord", or false (open curve)' },
  angle: { type: 'number', description: 'Shape rotation in degrees around its center' },
  smooth: { type: ['boolean', 'number'], description: 'polygon: smooth closed spline through vertices' },
};
/** "Lines: pencil (...) pen (...). Paint: ..." for the select_brush description. */
const brushMenu = () => Object.entries(BRUSH_GROUPS).map(([g, title]) =>
  `${title}: ${Object.entries(BRUSHES).filter(([, b]) => b.group === g).map(([k, b]) => `${k} (${b.description})`).join(' ')}`).join('\n');

export const TOOLS = [
  {
    name: 'new_canvas',
    description: 'Start a drawing: create an empty RGBA canvas (512x512 when width or height is left out). Never asks the user anything. Call this first.',
    inputSchema: { type: 'object', properties: canvasProps },
  },
  {
    name: 'new_animation',
    description: 'Start a frame-by-frame drawing with independent layered canvases. Starts on frame 1. Use the normal drawing tools, select_frame to move forward or revise earlier frames, and save_animation to export playback.',
    inputSchema: {
      type: 'object',
      properties: {
        ...canvasProps,
        frames: { type: 'integer', minimum: 1, maximum: MAX_FRAMES, default: 24, description: 'Number of frames to draw' },
        fps: { type: 'integer', minimum: 1, maximum: MAX_FPS, default: 24, description: 'Playback frames per second' },
      },
      required: ['width', 'height'],
    },
  },
  {
    name: 'select_frame',
    description: 'Switch the drawing tools and live preview to a numbered animation frame. With copyFrom, replace the target frame with a copy of that source frame and its layers. Optional clearLayers clears just the named layers on the frame so you only redraw what changed. Optional durationMs sets a custom display hold time in ms (e.g. hit-stop freeze frames).',
    inputSchema: {
      type: 'object',
      properties: {
        frame: frameIndex,
        copyFrom: { ...frameIndex, description: 'Optional source frame to copy over the target' },
        clearLayers: { type: 'array', items: layerRef, description: 'Optional layers to clear on the selected frame' },
        activeLayer: { ...layerRef, description: 'Optional layer to make active' },
        durationMs: { type: ['integer', 'null'], minimum: 10, maximum: 60000, description: 'Optional custom display duration for this frame in ms (null resets to 1000/fps)' },
      },
      required: ['frame'],
    },
  },
  {
    name: 'next_frame',
    description: 'Advance to the next animation frame (or target frame), carrying every layer and its held brush strokes from the current frame (or copyFrom) so unchanged layers stay intact and you only modify the layers that move. Pass clearLayers to clear just the layers you want to redraw with brushes; the reply summarizes their previous strokes so redrawing a nearby pose is easy.',
    inputSchema: {
      type: 'object',
      properties: {
        frame: { ...frameIndex, description: 'Target frame (default: current frame + 1)' },
        copyFrom: { ...frameIndex, description: 'Source frame whose layers are carried over (default: current frame)' },
        clearLayers: { type: 'array', items: layerRef, description: 'Layers to clear on the new frame so you can redraw just them' },
        activeLayer: { ...layerRef, description: 'Layer to make active (default: first cleared layer, else unchanged)' },
        durationMs: { type: ['integer', 'null'], minimum: 10, maximum: 60000, description: 'Optional custom display duration for the target frame in ms' },
      },
    },
  },
  {
    name: 'save_frames',
    description: 'Save the animation as numbered RGBA PNGs in playback order, including blank frames.',
    inputSchema: {
      type: 'object',
      properties: { directory: { type: 'string', description: 'New or empty output directory' } },
      required: ['directory'],
    },
  },
  {
    name: 'save_spritesheet',
    description: 'Save animation frames (or a single canvas) as a packed RGBA PNG sprite sheet plus an Aseprite-compatible JSON atlas (frame rects, sourceSize, per-frame duration, fps, columns, pivot, frameTags) for Godot, Unity, Phaser, GameMaker and PixiJS. Uses nearest-neighbor integer scaling so pixel art stays crisp.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output sprite sheet PNG file path, e.g. slash-sheet.png' },
        jsonPath: { type: 'string', description: 'Optional output JSON atlas file path (default: same path with .json extension)' },
        columns: { type: 'integer', minimum: 1, maximum: MAX_FRAMES, description: 'Frames per row (default: balanced grid)' },
        padding: { type: 'integer', minimum: 0, maximum: 64, default: 0, description: 'Transparent spacing in px between cells' },
        scale: { type: 'integer', minimum: 1, maximum: 16, default: 1, description: 'Integer nearest-neighbor upscale factor (e.g. 2 or 4 for pixel art)' },
        background: { ...colorSchema, description: 'Optional solid background color under frames (default: transparent)' },
        name: { type: 'string', description: 'Base animation name in JSON metadata (default: file basename)' },
        loop: { type: 'boolean', default: true, description: 'Whether the animation loops in metadata' },
        pivot: { ...point2d, description: 'Optional [x, y] anchor/pivot in unscaled frame pixels' },
        startFrame: { ...frameIndex, description: 'First animation frame to export (default: 1)' },
        endFrame: { ...frameIndex, description: 'Last animation frame to export (default: last frame)' },
        frameTags: {
          type: 'array',
          description: 'Optional Aseprite frameTags [{ name, from, to, direction }] (0-based exported indices)',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              from: { type: 'integer', minimum: 0 },
              to: { type: 'integer', minimum: 0 },
              direction: { type: 'string', enum: ['forward', 'reverse', 'pingpong'], default: 'forward' },
            },
            required: ['name', 'from', 'to'],
          },
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'save_animation',
    description: 'Save all drawn animation frames at the configured FPS: .webp writes a transparent animated WebP (needs img2webp), .png writes a looping transparent APNG, and .gif writes a looping animated GIF (pure JS, optional width resize and frame stride).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output file path, e.g. animation.png, sticker.webp, or preview.gif' },
        loops: { type: 'integer', minimum: 0, maximum: 20, default: 0, description: 'Loop count: 0 loops forever, 1-20 plays that many times' },
        quality: { type: 'integer', minimum: 1, maximum: 100, default: 85, description: 'WebP compression quality 1-100 (100 is lossless; ignored for APNG/GIF)' },
        width: { type: 'integer', minimum: 16, maximum: MAX_SIDE, description: 'Optional output width in px for .gif export (preserves aspect ratio)' },
        stride: { type: 'integer', minimum: 1, maximum: 10, default: 1, description: 'Optional frame step for .gif export (e.g. 2 keeps every 2nd frame at half fps)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'save_video',
    description: 'Save the animation as an H.264 MP4 at the set fps, ready for Reels, Shorts and TikTok (a 1080x1920 or 1440x2560 animation is a vertical phone video). Transparent pixels are flattened onto background. Optional audio muxes an audio file (AAC) into the MP4. Needs ffmpeg installed.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output file path, e.g. reel.mp4' },
        background: { type: 'string', description: 'Color under transparent pixels (default: the canvas background, else white)' },
        loops: { type: 'integer', minimum: 1, maximum: 20, default: 1, description: 'Play the frames this many times in a row' },
        scale: { type: 'integer', minimum: 1, maximum: 8, default: 1, description: 'Enlarge every frame by this whole number' },
        audio: { type: 'string', description: 'Optional audio file path (.wav, .mp3, .m4a, .aac) to mux into the MP4' },
        audioVolume: { type: 'number', minimum: 0, maximum: 4, default: 1, description: 'Audio volume multiplier (1 = original)' },
        trimAudio: { type: 'boolean', default: true, description: 'Trim audio to match video duration (-shortest)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'batch',
    description: 'Run several drawing, layer or animation steps in order in a single tool call to avoid round-trips. Each item in steps is { "tool": "<tool_name>", ...arguments }. Stops at the first error and refreshes the live preview once at the end.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 250,
          description: 'Ordered list of tool calls, each { tool, ...args }',
          items: { type: 'object', properties: { tool: { type: 'string' } }, required: ['tool'], additionalProperties: true },
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'get_palette',
    description: 'List the brushes and palette colors of the paint app, plus the current canvas, brush and color.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'select_brush',
    description: `Pick a brush from the paint app.\n${brushMenu()}\nOptional size (diameter px), opacity (0-1), hardness (0-1), angle, taper and pressureOpacity override its defaults. You can also pass brush/size/color/layer inline directly to stroke.`,
    inputSchema: {
      type: 'object',
      properties: {
        brush: { type: 'string', enum: Object.keys(BRUSHES) },
        size: { type: 'number', minimum: 1, maximum: 512 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        hardness: { type: 'number', minimum: 0, maximum: 1 },
        angle: { type: 'number', description: 'Nib angle in degrees for flat tips (calligraphy, highlighter)' },
        taper: { type: 'number', minimum: 0, maximum: 1, description: 'Thin both ends of each stroke (0 = none, 1 = long points)' },
        pressureOpacity: { type: ['boolean', 'number'], description: 'Scale opacity by Apple Pencil-style point pressure (true or exponent 0-2)' },
      },
      required: ['brush'],
    },
  },
  {
    name: 'select_color',
    description: `Pick the paint color: a palette or custom swatch name (${Object.keys(PALETTE).join(', ')}), #rrggbb, #rrggbbaa, rgba(r,g,b,a), hsl(h,s%,l%) / hsla(h,s%,l%,a), or [r,g,b,a].`,
    inputSchema: {
      type: 'object',
      properties: { color: colorSchema },
      required: ['color'],
    },
  },
  {
    name: 'pick_color',
    description: 'Eyedropper (Procreate color picker): sample the RGBA color at (x, y) — optionally averaged over a radius — from the composited picture or a single layer. Selects it as the active color by default and can save it as a named swatch.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Sample x in canvas pixels' },
        y: { type: 'number', description: 'Sample y in canvas pixels' },
        radius: { type: 'integer', minimum: 0, maximum: 32, default: 0, description: 'Optional averaging radius in px (0 = single pixel)' },
        layer: { ...layerRef, description: 'Optional single layer to sample (default: visible composite)' },
        select: { type: 'boolean', default: true, description: 'Make the picked color the active paint color' },
        saveAs: { type: 'string', description: 'Optional custom swatch name to save the sampled color under' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'manage_palette',
    description: 'Procreate & pixel-art palette studio: save named custom swatches, mix two colors, generate painter color harmonies ("shading", "hue_shifted", "complementary", "analogous", "triadic", "split_complementary", "tetradic", "monochromatic"), or inspect/load curated dark-to-bright pixel art color ramps ("ramps" lists presets like fire, ice, water, electric, poison, holy, arcane, shadow, gold, metal, neon, cyber, gameboy; "ramp" loads a preset or generates a hue-shifted ramp from a base color).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'set', 'delete', 'clear', 'harmony', 'mix', 'ramp', 'ramps'], default: 'list' },
        name: { type: 'string', description: 'set/delete: swatch name (e.g. "skin_base", "line_ink")' },
        color: { ...colorSchema, description: 'set: color for name' },
        swatches: { type: 'object', additionalProperties: colorSchema, description: 'set: map of { swatchName: color } to save multiple swatches at once' },
        base: { ...colorSchema, description: 'harmony/ramp: base color (default: current selected color)' },
        scheme: { type: 'string', enum: HARMONY_SCHEMES, default: 'shading', description: 'harmony: palette scheme' },
        ramp: { type: 'string', enum: Object.keys(COLOR_RAMPS), description: 'ramp: built-in pixel art ramp preset name (e.g. "fire", "ice", "arcane", "gold", "gameboy")' },
        steps: { type: 'integer', minimum: 2, maximum: 16, description: 'ramp/harmony(hue_shifted): number of dark-to-bright color steps' },
        shadowShift: { type: 'number', minimum: 0, maximum: 1, description: 'ramp/hue_shifted: cool hue-shift strength toward deep shadow (0..1, default 0.36)' },
        highlightShift: { type: 'number', minimum: 0, maximum: 1, description: 'ramp/hue_shifted: warm hue-shift strength toward sunlit highlight (0..1, default 0.36)' },
        save: { type: 'boolean', default: false, description: 'ramp: register ramp stops as custom swatches (<prefix>_1 .. <prefix>_N)' },
        savePrefix: { type: 'string', description: 'harmony/mix/ramp: save generated colors as custom swatches (e.g. "fire" -> fire_1..fire_8 or leaf_shadow..)' },
        colorA: { ...colorSchema, description: 'mix: first paint color' },
        colorB: { ...colorSchema, description: 'mix: second paint color' },
        ratio: { type: 'number', minimum: 0, maximum: 1, default: 0.5, description: 'mix: 0 = colorA, 0.5 = 50/50 mix, 1 = colorB' },
        select: { type: 'boolean', default: false, description: 'mix: also set the mixed color as active' },
      },
    },
  },
  {
    name: 'set_symmetry',
    description: 'Procreate Drawing Assist symmetry guide: automatically mirrors or rotates subsequent stroke and erase calls across vertical, horizontal, quadrant, or N-fold radial (kaleidoscope) axes. Pass mode="off" to disable, or symmetry=false on an individual draw call to paint one asymmetric detail.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: SYMMETRY_MODES, default: 'off', description: 'Symmetry guide mode' },
        cx: { type: 'number', description: 'Symmetry axis center x (default: canvas width / 2)' },
        cy: { type: 'number', description: 'Symmetry axis center y (default: canvas height / 2)' },
        angle: { type: 'number', default: 0, description: 'Axis tilt angle in degrees' },
        slices: { type: 'integer', minimum: 2, maximum: 24, default: 6, description: 'radial: number of rotational slices' },
        mirror: { type: 'boolean', default: false, description: 'radial: enable mirror reflection inside each slice (kaleidoscope)' },
      },
    },
  },
  {
    name: 'stroke',
    description: 'Paint by dragging a brush through points. Points can be [x, y] or Apple Pencil-style [x, y, pressure] (pressure 0.05-1 modulates width and optional pressureOpacity). Pass smooth=true for a smooth Catmull-Rom spline, curve="quadratic"|"cubic" for Bezier control points, and closed=true to loop a stroke back to its start (ideal before ColorDrop fill). Honors active symmetry guide unless symmetry=false. Optional inline brush, size, opacity, hardness, angle, taper, color and layer apply to this call only.',
    inputSchema: {
      type: 'object',
      properties: {
        points: { ...points, description: 'Points of one stroke: [[x, y], ...] or [[x, y, pressure], ...]' },
        strokes: { type: 'array', items: points, description: 'Several strokes drawn in order' },
        smooth: { type: ['boolean', 'number'], description: 'Smooth spline through points (true or tension 0-1)' },
        closed: { type: 'boolean', default: false, description: 'Close the stroke path smoothly back to its first point' },
        curve: { type: 'string', enum: ['catmull', 'quadratic', 'cubic'], description: 'Curve interpolation mode (quadratic: [p0,cp,p1,...], cubic: [p0,cp1,cp2,p1,...])' },
        symmetry: { type: 'boolean', description: 'Set false to temporarily bypass active symmetry guide for this stroke' },
        ...inlinePaintProps,
        angle: { type: 'number', description: 'Optional nib angle in degrees for flat brushes' },
      },
    },
  },
  {
    name: 'draw_gradient',
    description: 'Paint a smooth linear or radial gradient across the canvas or clipped inside a shape (rectangle, rounded_rectangle, ellipse, arc, polygon). Pass from + to for a 2-color gradient, or stops=[{ offset: 0..1, color }, ...] for multi-stop skies, lighting and shading.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['linear', 'radial'], default: 'linear' },
        from: { ...colorSchema, description: 'Start color (offset 0) when stops is omitted' },
        to: { ...colorSchema, description: 'End color (offset 1) when stops is omitted' },
        stops: {
          type: 'array',
          minItems: 2,
          description: 'Color stops [{ offset: 0..1, color }, ...]',
          items: { type: 'object', properties: { offset: { type: 'number', minimum: 0, maximum: 1 }, color: colorSchema }, required: ['offset', 'color'] },
        },
        x0: { type: 'number', description: 'linear: start x' },
        y0: { type: 'number', description: 'linear: start y' },
        x1: { type: 'number', description: 'linear: end x' },
        y1: { type: 'number', description: 'linear: end y' },
        r: { type: 'number', description: 'radial: outer radius in px' },
        r0: { type: 'number', minimum: 0, description: 'radial: inner radius in px (default 0)' },
        opacity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        dither: { type: ['string', 'boolean'], description: 'Ordered Bayer dithering for pixel art ("none", "bayer2", "bayer4", "bayer8", or true for "bayer4")' },
        steps: { type: 'integer', minimum: 2, maximum: 256, description: 'Optional discrete color band count (combine with dither for retro pixel-art gradients)' },
        layer: layerRef,
        shape: { type: 'string', enum: SHAPES, description: 'Optional shape to clip the gradient inside' },
        ...shapeProps,
        points: { ...points, description: 'polygon vertices when shape="polygon"' },
      },
    },
  },
  {
    name: 'draw_text',
    description: 'Render crisp Unicode text in any language or script (Latin, European diacritics, CJK, Arabic/RTL, Indic, Thai, Cyrillic, Greek, Emoji, etc.) onto a layer, with font style ("sans", "round", "bold", "serif", "mono", "pixel"), optional custom fontFamily, size, alignment, word-wrap (maxWidth), rotation (angle), and sticker outline (outlineColor, outlineWidth).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text in any Unicode language/script (supports \\n for multiple lines)' },
        x: { type: 'number', default: 0, description: 'Anchor x in px (left, center or right according to align)' },
        y: { type: 'number', default: 0, description: 'Top y in px' },
        size: { type: 'number', minimum: 5, maximum: 512, default: 24, description: 'Font height in px' },
        font: { type: 'string', enum: ['sans', 'round', 'bold', 'serif', 'mono', 'pixel'], default: 'sans' },
        fontFamily: { type: 'string', description: 'Optional system font family name (e.g. "Georgia", "Helvetica Neue", "Noto Sans")' },
        align: { type: 'string', enum: ['left', 'center', 'right'], default: 'left' },
        maxWidth: { type: 'number', minimum: 0, description: 'Optional max line width in px for automatic wrapping' },
        lineHeight: { type: 'number', minimum: 0.8, maximum: 3, default: 1.28 },
        letterSpacing: { type: 'number', description: 'Extra spacing between characters in px' },
        angle: { type: 'number', default: 0, description: 'Rotation in degrees around (x, y)' },
        color: colorSchema,
        outlineColor: { ...colorSchema, description: 'Optional outline/halo color around glyphs (e.g. "white" for stickers)' },
        outlineWidth: { type: 'number', minimum: 0, maximum: 64, description: 'Outline thickness in px' },
        opacity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        layer: layerRef,
      },
      required: ['text'],
    },
  },
  {
    name: 'load_image',
    description: 'Load an external PNG file onto a layer (with optional x, y, width, height scaling) or pass asCanvas=true to start a new canvas from the image.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a PNG file' },
        asCanvas: { type: 'boolean', default: false, description: 'Create a new canvas sized to this image (auto-enabled when no canvas exists yet)' },
        layer: { type: 'string', description: 'Layer name to place the image on (creates a new layer unless it already exists)' },
        x: { type: 'number', default: 0 },
        y: { type: 'number', default: 0 },
        width: { type: 'number', minimum: 1, maximum: MAX_SIDE },
        height: { type: 'number', minimum: 1, maximum: MAX_SIDE },
        opacity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        filter: { type: 'string', enum: ['bilinear', 'nearest'], default: 'bilinear' },
      },
      required: ['path'],
    },
  },
  {
    name: 'fill',
    description: 'Paint bucket (Procreate ColorDrop): fill the connected area around (x, y) within tolerance (0-255). Pass referenceLayer (e.g. "lineart") or sampleAll=true to color cleanly on a layer underneath lineart without touching the ink, and expand (1-8 px) to tuck paint under anti-aliased edges.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' }, y: { type: 'number' },
        tolerance: { type: 'number', minimum: 0, maximum: 255, default: 0 },
        sampleAll: { type: 'boolean', default: false, description: 'Detect boundaries across all visible layers while painting only on the target layer' },
        referenceLayer: { ...layerRef, description: 'Optional Reference layer (e.g. lineart) whose boundaries guide the fill on the target layer' },
        expand: { type: 'integer', minimum: 0, maximum: 8, default: 0, description: 'Expand filled region by N pixels to avoid anti-aliased halo gaps under lineart' },
        color: colorSchema,
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        layer: layerRef,
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'erase',
    description: 'Erase in one call, keeping your selected brush and color: along a path (points or strokes, with optional smooth/curve/pressure), inside a shape, or a whole layer (all=true). Honors active symmetry guide unless symmetry=false. Erased pixels become transparent and show layers below (or paper color on a solid background layer).',
    inputSchema: {
      type: 'object',
      properties: {
        points: { ...points, description: 'Path to erase along' },
        strokes: { type: 'array', items: points, description: 'Several paths' },
        smooth: { type: ['boolean', 'number'], description: 'Smooth spline through points' },
        curve: { type: 'string', enum: ['catmull', 'quadratic', 'cubic'], description: 'Curve interpolation mode' },
        symmetry: { type: 'boolean', description: 'Set false to temporarily bypass active symmetry guide' },
        shape: { type: 'string', enum: SHAPES, description: 'Erase everything inside this shape' },
        ...shapeProps,
        polygon: { ...points, description: 'polygon vertices (shape=polygon)' },
        all: { type: 'boolean', default: false, description: 'Erase the whole layer' },
        eraser: { type: 'string', enum: ERASERS, default: 'eraser', description: ERASERS.map((k) => `${k}: ${BRUSHES[k].description}`).join(' ') },
        size: { type: 'number', minimum: 1, maximum: 512 },
        opacity: { type: 'number', minimum: 0, maximum: 1, description: 'How much to remove (1 = all)' },
        hardness: { type: 'number', minimum: 0, maximum: 1 },
        layer: layerRef,
      },
    },
  },
  {
    name: 'set_selection',
    description: 'Procreate Selection mask: confine subsequent strokes, shapes, gradients, fills, erasures and adjustments to a shape, a layer alpha silhouette (fromLayer), or a Magic Wand region (magicWand). Supports feathering, add/subtract/intersect combining, invert=true, and clear=true.',
    inputSchema: {
      type: 'object',
      properties: {
        shape: { type: 'string', enum: ['rectangle', 'rounded_rectangle', 'ellipse', 'polygon'], description: 'Select inside this shape' },
        ...shapeProps,
        points: { ...points, description: 'polygon vertices' },
        fromLayer: { ...layerRef, description: 'Create selection from the painted alpha silhouette of a layer' },
        magicWand: {
          type: 'object',
          description: 'Select contiguous pixels matching (x, y) within tolerance',
          properties: {
            x: { type: 'number' }, y: { type: 'number' },
            tolerance: { type: 'number', minimum: 0, maximum: 255, default: 16 },
            sampleAll: { type: 'boolean', default: false },
            layer: layerRef,
          },
          required: ['x', 'y'],
        },
        feather: { type: 'number', minimum: 0, maximum: 64, default: 0, description: 'Soften selection boundary by N pixels' },
        op: { type: 'string', enum: ['replace', 'add', 'subtract', 'intersect'], default: 'replace' },
        invert: { type: 'boolean', default: false, description: 'Invert the resulting (or current) selection' },
        clear: { type: 'boolean', default: false, description: 'Clear active selection back to the whole canvas' },
      },
    },
  },
  {
    name: 'adjust_layer',
    description: 'Procreate & pixel-art Adjustments: adjust hue (-180..180), saturation (-100..100), lightness (-100..100), brightness (-100..100), contrast (-100..100), temperature (-100..100), Gaussian blur (0..64 px), noise (0..100), grayscale, invert, posterize (2..32), remapPalette (recolor luminance along a preset ramp like "fire"/"ice" or custom color list), or quantizePalette (snap pixels to a palette), with optional ordered Bayer dither and allFrames=true. Honors active selection and alphaLock.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: layerRef,
        hue: { type: 'number', minimum: -180, maximum: 180, default: 0 },
        saturation: { type: 'number', minimum: -100, maximum: 100, default: 0 },
        lightness: { type: 'number', minimum: -100, maximum: 100, default: 0 },
        brightness: { type: 'number', minimum: -100, maximum: 100, default: 0 },
        contrast: { type: 'number', minimum: -100, maximum: 100, default: 0 },
        temperature: { type: 'number', minimum: -100, maximum: 100, default: 0, description: 'Positive = warmer, negative = cooler' },
        blur: { type: 'number', minimum: 0, maximum: 64, default: 0, description: 'Gaussian blur radius in px' },
        noise: { type: 'number', minimum: 0, maximum: 100, default: 0, description: 'Paper/film grain intensity (0-100)' },
        colorNoise: { type: 'boolean', default: false, description: 'RGB noise instead of monochrome grain' },
        grayscale: { type: 'boolean', default: false },
        invert: { type: 'boolean', default: false },
        posterize: { type: 'integer', minimum: 2, maximum: 32, description: 'Quantize each channel to N levels' },
        remapPalette: { anyOf: [{ type: 'string' }, { type: 'array', items: colorSchema, minItems: 2 }], description: 'Map pixel luminance onto a dark-to-bright color ramp (preset name like "fire", "ice", "arcane", "gold", "gameboy", or array of colors)' },
        quantizePalette: { anyOf: [{ type: 'string' }, { type: 'array', items: colorSchema, minItems: 1 }], description: 'Snap pixels to the nearest color in a preset ramp or custom color array' },
        dither: { type: ['string', 'boolean'], description: 'Ordered Bayer dithering ("none", "bayer2", "bayer4", "bayer8", or true for "bayer4")' },
        smoothRamp: { type: 'boolean', default: false, description: 'Interpolate smoothly along remapPalette instead of discrete pixel steps when dither="none"' },
        allFrames: { type: 'boolean', default: false, description: 'In animation mode, apply this adjustment across every frame (1..N) in one call' },
      },
    },
  },
  {
    name: 'layer_effect',
    description: 'Add a clean Euclidean sticker outline ("outline"), razor-sharp aliased pixel-art outline (crisp=true), drop shadow ("shadow") or outer halo ("glow") behind a layer (or behind all visible layers with layer="all", optionally writing onto targetLayer). Pass allFrames=true in animation mode to apply across every frame in one call.',
    inputSchema: {
      type: 'object',
      properties: {
        effect: { type: 'string', enum: ['outline', 'shadow', 'glow'], default: 'outline' },
        layer: { type: ['string', 'integer'], description: 'Source layer name/index, or "all" for all visible layers (default: active layer)' },
        targetLayer: { ...layerRef, description: 'Optional destination layer to paint the effect onto (e.g. a bottom "sticker" layer)' },
        size: { type: 'number', minimum: 0, maximum: 256, description: 'Outline thickness or spread radius in px (default 1 when crisp=true, else 6)' },
        blur: { type: 'number', minimum: 0, maximum: 128, description: 'Blur radius in px (default 0 for outline/crisp, 4+ for shadow/glow)' },
        dx: { type: 'number', default: 0, description: 'Horizontal offset in px (for drop shadows)' },
        dy: { type: 'number', description: 'Vertical offset in px (default 4 for shadow, else 0)' },
        color: { ...colorSchema, description: 'Effect color (default "white" for outline/glow, semi-transparent black for shadow)' },
        opacity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        crisp: { type: 'boolean', default: false, description: 'Aliased pixel-perfect outline with zero anti-alias blur' },
        connectivity: { type: 'integer', enum: [4, 8], default: 4, description: 'For crisp=true outlines: 4 (cardinal neighbors) or 8 (includes diagonal corners)' },
        allFrames: { type: 'boolean', default: false, description: 'In animation mode, apply this effect to every frame (1..N) in one call' },
      },
    },
  },
  {
    name: 'get_pixel',
    description: 'Read the RGBA value of one pixel of the picture as shown (all visible layers), or of one layer.',
    inputSchema: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, layer: layerRef }, required: ['x', 'y'] },
  },
  {
    name: 'add_layer',
    description: `Add an empty transparent layer above the active one and make it active. Supports 17 Procreate blendMode options (${BLEND_MODES.join(', ')}), alphaLock (paint stays inside existing pixels) and clipToBelow (clip mask to the layer below).`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique name, e.g. "sketch" or "shading"' },
        opacity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        blendMode: { type: 'string', enum: BLEND_MODES, default: 'normal' },
        alphaLock: { type: 'boolean', default: false, description: 'Lock pixel alpha so shading never bleeds outside painted shapes' },
        clipToBelow: { type: 'boolean', default: false, description: 'Clip this layer to the alpha of the base layer below it' },
      },
    },
  },
  {
    name: 'select_layer',
    description: 'Make a layer active. stroke, fill and the eraser change the active layer unless an inline layer is passed.',
    inputSchema: { type: 'object', properties: { layer: layerRef }, required: ['layer'] },
  },
  {
    name: 'set_layer',
    description: 'Hide or show a layer, change its opacity, rename it, or set blendMode, alphaLock or clipToBelow. Default: the active layer.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: layerRef,
        visible: { type: 'boolean' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        name: { type: 'string' },
        blendMode: { type: 'string', enum: BLEND_MODES },
        alphaLock: { type: 'boolean' },
        clipToBelow: { type: 'boolean' },
      },
    },
  },
  {
    name: 'move_layer',
    description: 'Reorder a layer in the stack: pass to (target index 0=bottom, or "up", "down", "top", "bottom"), or above/below another layer.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: { ...layerRef, description: 'Layer to move (default: active layer)' },
        to: { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'string', enum: ['up', 'down', 'top', 'bottom'] }], description: 'Destination index or relative position' },
        above: { ...layerRef, description: 'Place immediately above this layer' },
        below: { ...layerRef, description: 'Place immediately below this layer' },
      },
    },
  },
  {
    name: 'duplicate_layer',
    description: 'Duplicate a layer (pixels, held vector strokes, opacity, blend mode and masks) right above the source and make the copy active. Works on both single canvases and animation frames.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: { ...layerRef, description: 'Source layer to duplicate (default: active layer)' },
        name: { type: 'string', description: 'Optional name for the duplicated layer' },
      },
    },
  },
  {
    name: 'merge_layers',
    description: 'Merge a layer down into the layer below it (default: the active layer). all=true flattens every visible layer into one and drops hidden ones.',
    inputSchema: { type: 'object', properties: { layer: layerRef, all: { type: 'boolean', default: false } } },
  },
  {
    name: 'delete_layer',
    description: 'Delete a layer (default: the active layer). The last remaining layer cannot be deleted.',
    inputSchema: { type: 'object', properties: { layer: layerRef } },
  },
  {
    name: 'list_layers',
    description: 'List the layers bottom to top with visibility, opacity and which one is active.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_layer',
    description: 'Inspect the brush strokes and shapes held on a layer (brushes, colors, bounding box and coordinates) on the current canvas or on any animation frame (e.g. frame=1 to align the end of a loop with the start).',
    inputSchema: {
      type: 'object',
      properties: {
        layer: layerRef,
        frame: { ...frameIndex, description: 'Animation frame to inspect (default: current frame)' },
      },
    },
  },
  {
    name: 'copy_layer',
    description: 'Copy one or more brush-painted layers (pixels and held brush strokes) from another animation frame onto the current frame, replacing same-named layers in place or adding new ones without touching other layers.',
    inputSchema: {
      type: 'object',
      properties: {
        fromFrame: { ...frameIndex, description: 'Source animation frame' },
        layer: layerRef,
        layers: { type: 'array', items: layerRef, description: 'Several layers to copy in order' },
        toLayer: { type: 'string', description: 'Optional target layer name when copying a single layer' },
      },
      required: ['fromFrame'],
    },
  },
  {
    name: 'transform_layer',
    description: 'Modify one or more layers on the current frame without touching other layers: re-renders held brush strokes shifted (dx, dy), scaled (scaleX, scaleY), flipped (flipX, flipY) or rotated (rotate degrees around anchor) with crisp original brushes, or wraps layer pixels across canvas edges (wrap=true). Pass fromFrame to transform relative to that frame without drift. Pass updates to modify several layers in one call.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: layerRef,
        fromFrame: { ...frameIndex, description: 'Transform the layer as held on this frame instead of accumulating on the current frame' },
        fromLayer: layerRef,
        dx: { type: 'number', default: 0, description: 'Horizontal shift in px' },
        dy: { type: 'number', default: 0, description: 'Vertical shift in px' },
        scaleX: { type: 'number', default: 1 },
        scaleY: { type: 'number', default: 1 },
        flipX: { type: 'boolean', default: false, description: 'Mirror horizontally around anchor' },
        flipY: { type: 'boolean', default: false, description: 'Mirror vertically around anchor' },
        rotate: { type: 'number', default: 0, description: 'Rotation in degrees' },
        anchor: { ...point2d, description: '[x, y] pivot for scale/flip/rotate (default: center of the layer)' },
        wrap: { type: 'boolean', default: false, description: 'Wrap pixels across canvas edges (seamless loops for particles/clouds)' },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        updates: {
          type: 'array',
          description: 'Batch several layer updates on the current frame in one call',
          items: {
            type: 'object',
            properties: {
              layer: layerRef,
              fromFrame: frameIndex,
              fromLayer: layerRef,
              dx: { type: 'number' },
              dy: { type: 'number' },
              scaleX: { type: 'number' },
              scaleY: { type: 'number' },
              flipX: { type: 'boolean' },
              flipY: { type: 'boolean' },
              rotate: { type: 'number' },
              anchor: point2d,
              wrap: { type: 'boolean' },
              opacity: { type: 'number', minimum: 0, maximum: 1 },
            },
            required: ['layer'],
          },
        },
      },
    },
  },
  {
    name: 'transform_canvas',
    description: 'Procreate Canvas Actions: flip the whole canvas horizontally/vertically (great for checking proportions!), rotate 90/180/270 degrees, crop to a sub-rectangle, or resize (mode="scale" resizes art cleanly; mode="canvas" expands/shrinks canvas edges around anchor). Undoable in one step.',
    inputSchema: {
      type: 'object',
      properties: {
        flip: { type: 'string', enum: ['horizontal', 'vertical'], description: 'Flip entire canvas and all layers' },
        rotate: { type: 'integer', enum: [-90, 90, 180, 270], description: 'Rotate entire canvas clockwise in degrees' },
        crop: {
          type: 'object',
          description: 'Crop canvas to a sub-rectangle',
          properties: {
            x: { type: 'integer', default: 0 }, y: { type: 'integer', default: 0 },
            width: { type: 'integer', minimum: 1, maximum: MAX_SIDE },
            height: { type: 'integer', minimum: 1, maximum: MAX_SIDE },
          },
          required: ['width', 'height'],
        },
        resize: {
          type: 'object',
          description: 'Resize canvas dimensions',
          properties: {
            width: { type: 'integer', minimum: 1, maximum: MAX_SIDE },
            height: { type: 'integer', minimum: 1, maximum: MAX_SIDE },
            mode: { type: 'string', enum: ['scale', 'canvas'], default: 'scale', description: '"scale" resizes artwork; "canvas" expands/crops canvas bounds without stretching' },
            anchor: { type: 'string', enum: ['center', 'top-left', 'top', 'top-right', 'left', 'right', 'bottom-left', 'bottom', 'bottom-right'], default: 'center' },
            filter: { type: 'string', enum: ['bilinear', 'nearest'], default: 'bilinear' },
            interpolation: { type: 'string', enum: ['bilinear', 'nearest'], description: 'Alias for filter ("nearest" scales pixel art cleanly by exact pixel blocks)' },
          },
          required: ['width', 'height'],
        },
      },
    },
  },
  {
    name: 'tween_frames',
    description: 'Interpolate a layer across an animation frame range (startFrame..endFrame) in a single call, carrying untouched frames from baseFrame (default: startFrame) and applying eased dx, dy, scaleX, scaleY, rotate, opacity or wrap transforms relative to sourceFrame (default: startFrame). Use easing="ping_pong" or "sine" with seamless=true for effortless seamless loops.',
    inputSchema: {
      type: 'object',
      properties: {
        layer: layerRef,
        startFrame: { ...frameIndex, default: 1 },
        endFrame: { ...frameIndex, description: 'Last frame of the tween (default: last animation frame)' },
        baseFrame: { ...frameIndex, description: 'Frame copied into uninitialized frames in the range (default: startFrame)' },
        sourceFrame: { ...frameIndex, description: 'Frame whose layer pose is transformed (default: startFrame)' },
        from: {
          type: 'object',
          properties: { dx: { type: 'number' }, dy: { type: 'number' }, scaleX: { type: 'number' }, scaleY: { type: 'number' }, rotate: { type: 'number' }, opacity: { type: 'number', minimum: 0, maximum: 1 } },
        },
        to: {
          type: 'object',
          properties: { dx: { type: 'number' }, dy: { type: 'number' }, scaleX: { type: 'number' }, scaleY: { type: 'number' }, rotate: { type: 'number' }, opacity: { type: 'number', minimum: 0, maximum: 1 } },
        },
        anchor: { ...point2d, description: '[x, y] pivot for scale/rotate' },
        wrap: { type: 'boolean', default: false, description: 'Wrap pixels across canvas edges (e.g. rising snow/bubbles over a loop)' },
        easing: { type: 'string', enum: EASINGS, default: 'linear' },
        seamless: { type: 'boolean', default: false, description: 'Step by 1/N instead of 1/(N-1) so endFrame flows back into startFrame without repeating it' },
      },
      required: ['layer', 'to'],
    },
  },
  {
    name: 'undo',
    description: 'Undo the last drawing, layer, or canvas action (up to 30 steps).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'redo',
    description: 'Redo the last undone action (three-finger tap in Procreate).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'view_canvas',
    description: 'Look at the canvas (all visible layers) as a PNG image, or at one layer alone. Supports crop ({x,y,width,height} zoom into high-res details), grid (coordinate rulers), guides (overlay active symmetry axes & selection outline), frame, onionSkin (previous/next frames in rose/cyan), and sheet (grid of all animation frames).',
    inputSchema: {
      type: 'object',
      properties: {
        scale: { type: 'integer', minimum: 1, maximum: 16 },
        layer: layerRef,
        frame: { ...frameIndex, description: 'Animation frame to inspect without switching the active frame' },
        crop: {
          type: 'object',
          description: 'Sub-region in canvas pixels to zoom into',
          properties: { x: { type: 'integer', minimum: 0 }, y: { type: 'integer', minimum: 0 }, width: { type: 'integer', minimum: 1 }, height: { type: 'integer', minimum: 1 } },
          required: ['x', 'y', 'width', 'height'],
        },
        grid: { type: ['boolean', 'integer'], description: 'Overlay coordinate grid lines and pixel numbers (true = auto step, or integer px step)' },
        guides: { type: 'boolean', default: false, description: 'Overlay active symmetry guide lines and selection boundary (non-destructive)' },
        onionSkin: { type: ['boolean', 'integer'], description: 'In animation mode, ghost 1-3 previous (rose) and next (cyan) frames underneath' },
        sheet: { type: 'boolean', default: false, description: 'In animation mode, view all frames side by side on a numbered contact sheet' },
      },
    },
  },
  {
    name: 'save_canvas',
    description: 'Save the picture as a PNG file (or native SVG if path ends with .svg) and return its absolute path.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Output file path, e.g. drawing.png or drawing.svg' } }, required: ['path'] },
  },
  {
    name: 'save_svg',
    description: 'Save the layered drawing (or animation when animated=true) as a clean, scalable SVG file preserving layers, blend modes, clipping masks, alphaLock, Bezier curves, variable-width/pressure strokes, gradients, text and SVG filters. mode="auto" (default) keeps vector layers native and embeds PNG only for raster-only layers; mode="vector" outputs 100% pure vector paths with no raster <image> tags; mode="raster" embeds lossless PNG layers.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output SVG file path, e.g. illustration.svg' },
        mode: { type: 'string', enum: ['auto', 'vector', 'raster'], default: 'auto', description: 'SVG export strategy' },
        textAsPath: { type: 'boolean', default: false, description: 'Convert text into vector stroke paths instead of editable <text> elements' },
        precision: { type: 'integer', minimum: 0, maximum: 4, default: 2, description: 'Decimal places for coordinates' },
        includeHidden: { type: 'boolean', default: false, description: 'Include hidden layers with display="none"' },
        frame: { ...frameIndex, description: 'In animation mode, export a specific frame (default: current frame)' },
        animated: { type: 'boolean', default: false, description: 'In animation mode, export all frames as a CSS-keyframe animated SVG' },
        loops: { type: 'integer', minimum: 0, maximum: 20, default: 0, description: 'For animated SVG: 0 = loop forever, 1-20 = repeat count' },
      },
      required: ['path'],
    },
  },
  {
    name: 'save_timelapse',
    description: 'Save the whole drawing process, from the blank canvas to the last stroke, as an animated GIF and return its absolute path.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Output file path, e.g. timelapse.gif' },
        duration: { type: 'number', minimum: 1, maximum: 60, description: 'Playback seconds before the finished picture holds (default 8)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'get_feedback',
    description: 'Read the comments the user left on the live preview page. Each has an id, a point {x, y} or a box {x, y, width, height} in canvas pixels, and the comment. Returns the open (unresolved) ones plus the canvas with each spot outlined, and marks them read. A comment the user reopened lists every earlier round: your reply and the user\'s reason for reopening it, so do not repeat a fix they rejected. Fix what they point at, then call resolve_feedback.',
    inputSchema: { type: 'object', properties: { all: { type: 'boolean', default: false, description: 'Also list resolved comments' }, image: { type: 'boolean', default: true, description: 'Include the canvas with the comment spots outlined' } } },
  },
  {
    name: 'resolve_feedback',
    description: 'Mark preview comments as handled. They leave get_feedback and show as resolved on the preview page, with a before/after crop of each spot so the user can see the change and reopen it with a one-line reason if needed. An optional reply is shown to the user under each one.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' }, minItems: 1 }, reply: { type: 'string', description: 'Short note for the user, e.g. "Moved the sun left"' } }, required: ['ids'] },
  },
];

const MAX_COMMENT = 500;
const MAX_FEEDBACK = 200;
const MAX_REASON = 200;
/** Reopen rounds kept per comment (with their crops); older ones are dropped. */
const MAX_ROUNDS = 10;
/** Outline color per comment number on the marked view (cycles). */
const MARKS = [[255, 59, 48], [0, 122, 255], [255, 149, 0], [175, 82, 222], [52, 199, 89]];

/** Tools that change the picture: the live preview refreshes after each. */
const MUTATING = new Set([
  'new_canvas', 'new_animation', 'select_frame', 'next_frame', 'copy_layer', 'transform_layer', 'transform_canvas', 'tween_frames',
  'batch', 'stroke', 'draw_gradient', 'draw_text', 'load_image', 'layer_effect', 'adjust_layer',
  'fill', 'erase', 'undo', 'redo', 'add_layer', 'select_layer', 'set_layer', 'move_layer', 'duplicate_layer',
  'merge_layers', 'delete_layer', 'select_brush', 'select_color', 'pick_color', 'set_symmetry', 'set_selection',
]);
/** Tools that can change how the picture looks: the recorder captures a frame after each (stroke and batch record per step). */
const DRAWS = new Set([
  'new_canvas', 'new_animation', 'select_frame', 'next_frame', 'copy_layer', 'transform_layer', 'transform_canvas', 'tween_frames',
  'draw_gradient', 'draw_text', 'load_image', 'layer_effect', 'adjust_layer', 'fill',
  'undo', 'redo', 'set_layer', 'move_layer', 'duplicate_layer', 'merge_layers', 'delete_layer',
]);

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });
/** A comment as the agent and the page see it. */
const feedbackView = (f) => ({ id: f.id, ...(f.width ? { box: { x: f.x, y: f.y, width: f.width, height: f.height } } : { point: { x: f.x, y: f.y } }),
  comment: f.comment, rev: f.rev, ...(f.frame != null && { frame: f.frame }), read: f.read, resolved: f.resolved, ...(f.reply && { reply: f.reply }), created: f.created,
  ...(f.crop && { crop: { ...f.crop, before: !!f.before, after: !!f.after } }), ...(f.resolvedAt && { resolvedAt: f.resolvedAt }),
  ...(f.reopened && { reopened: f.reopened }),
  ...(f.history?.length && { history: f.history.map(({ round, reply, reason, resolvedAt, reopenedAt }) => ({ round, ...(reply && { reply }), reason, resolvedAt, reopenedAt })) }) });

/** Area shown in a comment's before/after crop: the box with a margin, or a window around the point; clipped to the canvas. */
export function cropArea(f, W, H) {
  let x0, y0, x1, y1;
  if (f.width) {
    const pad = Math.max(2, Math.round(Math.max(f.width, f.height) * 0.15));
    x0 = f.x - pad; y0 = f.y - pad; x1 = f.x + f.width + pad; y1 = f.y + f.height + pad;
  } else {
    const half = Math.max(8, Math.round(Math.max(W, H) * 0.08));
    x0 = f.x - half; y0 = f.y - half; x1 = f.x + half + 1; y1 = f.y + half + 1;
  }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** PNG of one area of the composited canvas. */
function cropPNG(c, a) {
  const src = c.composite(), out = new Uint8Array(a.width * a.height * 4);
  for (let y = 0; y < a.height; y++) out.set(src.subarray(((a.y + y) * c.width + a.x) * 4, ((a.y + y) * c.width + a.x + a.width) * 4), y * a.width * 4);
  return encodePNG(a.width, a.height, out);
}

/** One drawing session: a canvas plus the paint app's current brush and color. */
export class DrawingBoard {
  /**
   * @param {{ log?: (msg: string) => void,
   *   preview?: () => Promise<string | null>, onChange?: (rev: number) => void }} opts
   *   preview starts the live preview page on demand and returns its URL; onChange fires after every change to the picture.
   */
  constructor({ log, preview, onChange, onFeedback, recorder } = {}) {
    this.onFeedback = onFeedback;
    this.feedback = [];
    this.feedbackId = 0;
    this.log = log || (() => {});
    this.preview = preview;
    this.onChange = onChange;
    this.recorder = recorder || new Recorder({ log: this.log });
    this.previewUrl = null;
    this.rev = 0;
    this.canvas = null;
    this.animation = null;
    this.subject = '';
    this.customPalette = {};
    this.symmetry = { mode: 'off' };
    this.selectBrush({ brush: 'pen' });
    this.color = [...PALETTE.black];
  }

  parseColor(input) {
    return parseColor(input, this.customPalette);
  }

  selectBrush({ brush, size, opacity, hardness, angle, taper, pressureOpacity }) {
    this.brush = makeBrush(brush, { size, opacity, hardness, angle, taper, pressureOpacity });
    this.brushName = brush;
    return this.brush;
  }

  requireCanvas() {
    if (!this.canvas) throw new Error('No canvas yet. Call new_canvas first.');
    return this.canvas;
  }

  status() {
    const c = this.canvas;
    const frame = this.animation ? ` · frame ${this.animation.frame}/${this.animation.frames.length} at ${this.animation.fps} fps` : '';
    const layer = c && c.layers.length > 1 ? ` · layer: ${c.layers[c.active].name} (${c.active + 1}/${c.layers.length})` : '';
    const sym = this.symmetry?.mode && this.symmetry.mode !== 'off' ? ` · symmetry: ${this.symmetry.mode}` : '';
    const sel = c?.selection ? ' · selection: active' : '';
    return `${c ? `Canvas ${c.width}x${c.height}` : 'No canvas'}${frame}${layer}${this.subject ? ` · subject: "${this.subject}"` : ''} · brush: ${this.brushName} (size ${this.brush.size}, opacity ${this.brush.opacity}) · color: rgba(${this.color.join(', ')})${sym}${sel}`;
  }

  async call(name, args = {}) {
    const started = Date.now();
    try {
      const result = await this.dispatch(name, args || {});
      if (DRAWS.has(name) && !result.isError) this.recorder.frame(this.canvas);
      if (MUTATING.has(name) && !result.isError) this.changed();
      const unread = this.unread();
      if (unread && name !== 'get_feedback' && name !== 'new_canvas' && !result.isError && result.content?.at(-1)?.type === 'text') {
        result.content.at(-1).text += `\n\nThe user left ${unread} new comment(s) on the preview. Call get_feedback to read them.`;
      }
      this.log(`tool ${name} ok in ${Date.now() - started}ms${MUTATING.has(name) ? ` (rev ${this.rev})` : ''}`);
      this.recorder.call(name, args, !result.isError, Date.now() - started, result.isError ? result.content[0].text : undefined);
      return result;
    } catch (err) {
      this.log(`tool ${name} failed: ${err.message}`);
      this.recorder.call(name, args, false, Date.now() - started, err.message);
      return fail(err.message);
    }
  }

  changed() {
    this.rev++;
    try { this.onChange?.(this.rev); } catch (err) { this.log(`preview notify failed: ${err.message}`); }
  }

  currentFeedback() { return this.feedback.filter((f) => f.frame === this.animation?.frame); }

  unread() { return this.currentFeedback().reduce((n, f) => n + (!f.read && !f.resolved), 0); }

  feedbackChanged() {
    try { this.onFeedback?.(); } catch (err) { this.log(`feedback notify failed: ${err.message}`); }
  }

  /** A comment from the preview page. Point: {x, y}; box: {x, y, width, height}; all in canvas pixels. */
  addFeedback({ x, y, width, height, comment, frame } = {}) {
    const c = this.requireCanvas();
    if (frame !== undefined && (frame ?? undefined) !== this.animation?.frame) throw new Error('The selected frame changed. Select the spot again.');
    comment = String(comment ?? '').trim();
    if (!comment) throw new Error('Write a comment');
    if (comment.length > MAX_COMMENT) throw new Error(`Comment is longer than ${MAX_COMMENT} characters`);
    if (this.feedback.filter((f) => !f.resolved).length >= MAX_FEEDBACK) throw new Error(`Too many open comments (${MAX_FEEDBACK})`);
    const num = (v) => (v == null ? NaN : Math.round(+v));
    x = num(x); y = num(y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= c.width || y >= c.height) throw new Error(`Spot must be inside the ${c.width}x${c.height} canvas`);
    let box = null;
    if (width != null || height != null) {
      const w = num(width), h = num(height);
      if (!(w >= 1 && h >= 1)) throw new Error('Box needs width and height of at least 1');
      box = { width: Math.min(w, c.width - x), height: Math.min(h, c.height - y) };
    }
    const f = { id: ++this.feedbackId, x, y, ...box, comment, frame: this.animation?.frame, rev: this.rev, read: false, resolved: false, created: new Date().toISOString() };
    f.crop = cropArea(f, c.width, c.height);
    f.before = cropPNG(c, f.crop); // the spot as the user saw it, before the agent works on it
    this.feedback.push(f);
    this.log(`feedback #${f.id} added at ${x},${y}${box ? ` ${box.width}x${box.height}` : ''} (${comment.length} chars, ${this.unread()} unread)`);
    this.feedbackChanged();
    return feedbackView(f);
  }

  feedbackList() { return this.currentFeedback().map(feedbackView); }

  getFeedback({ all = false, image = true }) {
    const c = this.requireCanvas();
    const list = this.currentFeedback().filter((f) => all || !f.resolved);
    const fresh = list.filter((f) => !f.read).length;
    for (const f of list) f.read = true;
    if (fresh) this.feedbackChanged();
    this.log(`get_feedback: ${list.length} listed, ${fresh} newly read`);
    if (!list.length) return text(this.previewUrl ? `No open comments. The user can click or drag on ${this.previewUrl} to leave one.` : 'No open comments.');
    const lines = list.map((f, i) => {
      const where = f.width ? `box x=${f.x} y=${f.y} ${f.width}x${f.height}` : `point x=${f.x} y=${f.y}`;
      const again = f.reopened ? ` (reopened ${f.reopened}x)` : '';
      const rounds = (f.history || []).map((h) => `\n   round ${h.round}: you replied ${h.reply ? `"${h.reply}"` : '(no reply)'}, the user reopened it: "${h.reason}"`).join('');
      return `#${f.id} [${where}]${f.resolved ? ' (resolved)' : ''}${again}${image ? ` outline ${['red', 'blue', 'orange', 'purple', 'green'][i % MARKS.length]}` : ''}: ${f.comment}${rounds}`;
    });
    const body = `${list.length} comment(s) from the user (canvas pixels, origin top-left):\n${lines.join('\n')}\n\nFix them, then call resolve_feedback with their ids.\nJSON: ${JSON.stringify(list.map(feedbackView))}`;
    if (!image) return text(body);
    const scale = Math.max(1, Math.min(16, Math.ceil(256 / Math.max(c.width, c.height))));
    const W = c.width * scale, H = c.height * scale;
    const px = scale === 1 ? c.composite().slice() : c.scaled(scale);
    const put = (x, y, col) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4; px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255; };
    const rect = (x0, y0, x1, y1, col) => {
      for (let t = 0; t < 2; t++) {
        for (let x = x0 - t; x <= x1 + t; x++) { put(x, y0 - t, col); put(x, y1 + t, col); }
        for (let y = y0 - t; y <= y1 + t; y++) { put(x0 - t, y, col); put(x1 + t, y, col); }
      }
    };
    list.forEach((f, i) => {
      const col = MARKS[i % MARKS.length];
      if (f.width) rect(f.x * scale, f.y * scale, (f.x + f.width) * scale - 1, (f.y + f.height) * scale - 1, col);
      else {
        const cx = Math.round((f.x + 0.5) * scale), cy = Math.round((f.y + 0.5) * scale), r = Math.max(4, scale * 2);
        rect(cx - r, cy - r, cx + r, cy + r, col);
      }
    });
    return { content: [{ type: 'image', data: encodePNG(W, H, px).toString('base64'), mimeType: 'image/png' }, { type: 'text', text: body }] };
  }

  resolveFeedback({ ids, reply }) {
    if (!Array.isArray(ids) || !ids.length) throw new Error('Pass ids of the comments to resolve');
    const feedback = this.currentFeedback();
    const missing = ids.filter((id) => !feedback.some((f) => f.id === +id));
    if (missing.length) throw new Error(`No comment with id ${missing.join(', ')}. Call get_feedback to see the ids.`);
    const note = reply == null ? '' : String(reply).trim().slice(0, MAX_COMMENT);
    const c = this.canvas;
    for (const f of feedback) {
      if (!ids.some((id) => +id === f.id)) continue;
      Object.assign(f, { resolved: true, read: true, resolvedAt: new Date().toISOString() }, note && { reply: note });
      if (c && f.crop) { f.after = cropPNG(c, f.crop); f.afterRev = this.rev; }
    }
    const open = feedback.filter((f) => !f.resolved).length;
    this.log(`resolve_feedback: ${ids.length} resolved with before/after crops, ${open} open`);
    this.feedbackChanged();
    return text(`Resolved ${ids.map((id) => `#${id}`).join(', ')}. ${open ? `${open} comment(s) still open.` : 'No open comments left.'}`);
  }

  /** Before/after crop PNG of one comment (or of one earlier round of it), or null. */
  feedbackCrop(id, which, round) {
    const f = this.feedback.find((f) => f.id === +id);
    if (!f || (which !== 'before' && which !== 'after')) return null;
    const src = round == null ? f : f.history?.find((h) => h.round === +round);
    return src?.[which] || null;
  }

  /** The canvas a comment was left on (its own frame in animation mode). */
  feedbackCanvas(f) {
    const a = this.animation;
    return a ? (a.frames[(f.frame ?? 1) - 1] ?? a.blank) : this.canvas;
  }

  /** The user was not happy with a fix: the round and the user's reason go to the history, and the comment opens again, unread, for the agent. */
  reopenFeedback(id, reason) {
    const f = this.feedback.find((f) => f.id === +id);
    if (!f) throw new Error(`No comment with id ${id}`);
    if (!f.resolved) throw new Error(`Comment #${f.id} is already open`);
    reason = String(reason ?? '').replace(/\s+/g, ' ').trim();
    if (!reason) throw new Error('Write why it is not right yet');
    if (reason.length > MAX_REASON) throw new Error(`Reason is longer than ${MAX_REASON} characters`);
    const round = (f.reopened || 0) + 1;
    (f.history ||= []).push({ round, before: f.before, after: f.after, reply: f.reply || '', resolvedAt: f.resolvedAt, reason, reopenedAt: new Date().toISOString() });
    if (f.history.length > MAX_ROUNDS) f.history.splice(0, f.history.length - MAX_ROUNDS);
    // The next round starts from the picture as it is now; reuse the after crop when nothing changed since the resolve.
    const c = this.feedbackCanvas(f);
    f.before = f.after && f.afterRev === this.rev ? f.after : c && f.crop ? cropPNG(c, f.crop) : f.after;
    Object.assign(f, { resolved: false, read: false, reopened: round });
    delete f.reply; delete f.after; delete f.afterRev; delete f.resolvedAt;
    this.log(`feedback #${f.id} reopened (${f.reopened}x, reason ${reason.length} chars, ${f.history.length} rounds kept, ${this.unread()} unread)`);
    this.feedbackChanged();
    return feedbackView(f);
  }

  layersText() {
    const c = this.requireCanvas();
    return c.layerInfo().map((l) => {
      const flags = [l.blendMode, l.alphaLock && 'alpha-lock', l.clipToBelow && 'clipped'].filter(Boolean);
      return `${l.active ? '▶' : ' '} ${l.index}: ${l.name}${l.visible ? '' : ' (hidden)'}${l.opacity < 1 ? ` ${Math.round(l.opacity * 100)}%` : ''}${flags.length ? ` [${flags.join(', ')}]` : ''}${l.ops ? ` (${l.ops} op${l.ops === 1 ? '' : 's'})` : ''}`;
    }).reverse().join('\n');
  }

  /** Resolve temporary brush and color for a single call without mutating the selected brush/color. */
  resolveStyle(a, allowBrushAngle = true) {
    const angle = allowBrushAngle ? a.angle : undefined;
    const brushName = a.brush ?? this.brushName;
    const brush = a.brush != null
      ? makeBrush(a.brush, { size: a.size, opacity: a.opacity, hardness: a.hardness, angle, taper: a.taper, pressureOpacity: a.pressureOpacity })
      : (a.size != null || a.opacity != null || a.hardness != null || angle != null || a.taper != null || a.pressureOpacity != null)
        ? { ...this.brush, ...(a.size != null && { size: +a.size }), ...(a.opacity != null && { opacity: +a.opacity }),
          ...(a.hardness != null && { hardness: +a.hardness }), ...(angle != null && { angle: +angle }),
          ...(a.taper != null && { taper: +a.taper }), ...(a.pressureOpacity != null && { pressureOpacity: a.pressureOpacity }) }
        : this.brush;
    const color = a.color != null ? this.parseColor(a.color) : this.color;
    return { brushName, brush, color };
  }

  /** Export the current canvas as an SVG string (used by save_svg and the live preview /canvas.svg endpoint). */
  canvasSVG(opts = {}) {
    const c = opts.frame != null ? this.frameCanvas(opts.frame) : this.requireCanvas();
    return exportCanvasSVG(c, { subject: this.subject, ...opts });
  }

  async dispatch(name, a) {
    switch (name) {
      case 'new_canvas': return this.newCanvas(a);
      case 'new_animation': return this.newAnimation(a);
      case 'select_frame': return this.selectFrame(a);
      case 'next_frame': return this.nextFrame(a);
      case 'save_frames': return this.saveFrames(a.directory);
      case 'save_spritesheet': return this.saveSpritesheetTool(a);
      case 'save_animation': return this.saveAnimation(a);
      case 'save_video': return this.saveVideo(a);
      case 'save_svg': return this.saveSvgTool(a);
      case 'batch': return this.runBatch(a);
      case 'get_palette':
        return text(JSON.stringify({
          brushes: Object.fromEntries(Object.entries(BRUSHES).map(([k, b]) => [k, { group: b.group, size: b.size, opacity: b.opacity, hardness: b.hardness, ...(b.tip && { tip: b.tip }), description: b.description }])),
          colors: PALETTE,
          customColors: this.customPalette,
          blendModes: BLEND_MODES,
          current: { canvas: this.canvas && { width: this.canvas.width, height: this.canvas.height }, subject: this.subject, brush: this.brushName, ...this.brush, color: this.color,
            symmetry: this.symmetry, selection: !!this.canvas?.selection,
            canUndo: (this.canvas?.history?.length ?? 0) > 0, canRedo: (this.canvas?.redoHistory?.length ?? 0) > 0,
            layers: this.canvas?.layerInfo() ?? [], preview: this.previewUrl, ...(this.animation && { animation: this.animationInfo() }) },
        }, null, 1));
      case 'select_brush': this.selectBrush(a); return text(`Selected ${this.status()}`);
      case 'select_color': this.color = this.parseColor(a.color); return text(`Selected color rgba(${this.color.join(', ')}) (${rgbaToHex(this.color)})`);
      case 'pick_color': return this.pickColorTool(a);
      case 'manage_palette': return this.managePaletteTool(a);
      case 'set_symmetry': return this.setSymmetryTool(a);
      case 'stroke': return this.strokeTool(a);
      case 'draw_gradient': return this.drawGradientTool(a);
      case 'draw_text': return this.drawTextTool(a);
      case 'load_image': return this.loadImageTool(a);
      case 'layer_effect': return this.layerEffectTool(a);
      case 'adjust_layer': return this.adjustLayerTool(a);
      case 'set_selection': return this.setSelectionTool(a);
      case 'fill': {
        const c = this.requireCanvas();
        const color = a.color != null ? this.parseColor(a.color) : this.color;
        const opacity = a.opacity != null ? +a.opacity : 1;
        const erase = a.color == null && !!this.brush.erase;
        const li = a.layer == null ? c.active : c.layerIndex(a.layer);
        const expand = a.expand != null ? Math.max(0, Math.min(8, Math.round(+a.expand))) : 0;
        let sampleData = null;
        if (a.referenceLayer != null) sampleData = layerPixels(c.layers[c.layerIndex(a.referenceLayer)]);
        else if (a.sampleAll) sampleData = c.composite();
        let n = 0;
        const run = () => {
          n = c.floodFill(a.x, a.y, erase ? c.eraseColor() : color, a.tolerance ?? 0, opacity, { sampleData, expand });
          pushLayerOp(c, { type: 'fill', x: Math.floor(a.x), y: Math.floor(a.y), tolerance: a.tolerance ?? 0, opacity, expand, color: [...color], erase }, li);
        };
        if (a.layer == null) { c.snapshot(); run(); } else c.onLayer(li, run);
        const refNote = a.referenceLayer != null ? ` using reference layer "${c.layers[c.layerIndex(a.referenceLayer)].name}"` : a.sampleAll ? ' sampling all visible layers' : '';
        return text(`Filled ${n} pixel(s)${refNote}.`);
      }
      case 'erase': return this.erase(a);
      case 'get_pixel': {
        const c = this.requireCanvas();
        return text(JSON.stringify(c.getPixel(a.x, a.y, a.layer == null ? c.composite() : layerPixels(c.layers[c.layerIndex(a.layer)]))));
      }
      case 'add_layer': {
        const c = this.requireCanvas();
        c.addLayer(a.name, a.opacity ?? 1, { blendMode: a.blendMode, alphaLock: a.alphaLock, clipToBelow: a.clipToBelow });
        return text(`Added layer "${c.layers[c.active].name}" and made it active. Layers (top first):\n${this.layersText()}`);
      }
      case 'select_layer': {
        const c = this.requireCanvas();
        c.selectLayer(a.layer);
        return text(`Active layer: "${c.layers[c.active].name}". Layers (top first):\n${this.layersText()}`);
      }
      case 'set_layer': {
        const c = this.requireCanvas();
        if (a.visible == null && a.opacity == null && a.name == null && a.blendMode == null && a.alphaLock == null && a.clipToBelow == null) {
          throw new Error('Pass visible, opacity, name, blendMode, alphaLock or clipToBelow');
        }
        const i = c.setLayer(a.layer, a);
        return text(`Updated layer "${c.layers[i].name}". Layers (top first):\n${this.layersText()}`);
      }
      case 'move_layer': {
        const c = this.requireCanvas();
        const target = a.above != null ? { above: a.above } : a.below != null ? { below: a.below } : a.to;
        const idx = c.moveLayer(a.layer, target);
        return text(`Moved layer "${c.layers[idx].name}" to index ${idx}. Layers (top first):\n${this.layersText()}`);
      }
      case 'duplicate_layer': {
        const c = this.requireCanvas();
        const idx = c.duplicateLayer(a.layer, a.name);
        return text(`Duplicated layer as "${c.layers[idx].name}" (active). Layers (top first):\n${this.layersText()}`);
      }
      case 'merge_layers': {
        const c = this.requireCanvas();
        if (a.all) c.flatten();
        else c.mergeDown(a.layer);
        return text(`${a.all ? 'Flattened all visible layers' : 'Merged down'}. Layers (top first):\n${this.layersText()}`);
      }
      case 'delete_layer': {
        const c = this.requireCanvas();
        const name = c.layers[c.layerIndex(a.layer)].name;
        c.deleteLayer(a.layer);
        return text(`Deleted layer "${name}". Layers (top first):\n${this.layersText()}`);
      }
      case 'list_layers': return text(`Layers (top first):\n${this.layersText()}`);
      case 'get_layer': return this.getLayer(a);
      case 'copy_layer': return this.copyLayer(a);
      case 'transform_layer': return this.transformLayerTool(a);
      case 'transform_canvas': return this.transformCanvasTool(a);
      case 'tween_frames': return this.tweenFramesTool(a);
      case 'undo': return text(this.requireCanvas().undo() ? 'Undid the last action.' : 'Nothing to undo.');
      case 'redo': return text(this.requireCanvas().redo() ? 'Redid the last undone action.' : 'Nothing to redo.');
      case 'view_canvas': return this.viewCanvasTool(a);
      case 'save_canvas': {
        const c = this.requireCanvas();
        if (!a.path) throw new Error('path is required');
        if (/\.svg$/i.test(String(a.path))) return this.saveSvgTool({ path: a.path });
        const out = resolve(String(a.path));
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, encodePNG(c.width, c.height, c.composite()));
        return text(`Saved ${c.width}x${c.height} PNG to ${out}`);
      }
      case 'save_timelapse': {
        if (!a.path) throw new Error('path is required');
        const out = resolve(String(a.path));
        const gif = this.recorder.gif({ duration: (a.duration ?? 8) * 1000 });
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, gif);
        return text(`Saved a ${this.recorder.frames.length}-step timelapse GIF (${Math.round(gif.length / 1024)} KB) to ${out}`);
      }
      case 'get_feedback': return this.getFeedback(a);
      case 'resolve_feedback': return this.resolveFeedback(a);
      default: throw new Error(`Unknown tool "${name}"`);
    }
  }

  async newCanvas(a) {
    const { subject, background } = a;
    // Drawing never stops to ask: a missing size falls back to a square 512 canvas the agent can resize with transform_canvas.
    const width = a.width ?? a.height ?? 512, height = a.height ?? a.width ?? 512;
    if (a.width == null || a.height == null) this.log(`new_canvas: size not given, using ${width}x${height}`);
    const canvas = new Canvas(Math.round(+width), Math.round(+height), background != null ? this.parseColor(background) : 'transparent');
    const live = await this.startDrawing(canvas, subject);
    return text(`Created a ${width}x${height} RGBA canvas${this.subject ? ` to draw "${this.subject}"` : ''}. Pick a brush (select_brush) and a color (select_color), then paint with stroke, draw_gradient and fill. Put details on their own layer (add_layer) so mistakes stay easy to fix. Check your work with view_canvas.${bigHint(width, height)}${live}`);
  }

  async startDrawing(canvas, subject, animation = null) {
    this.canvas = canvas;
    this.animation = animation;
    this.subject = subject ? String(subject) : '';
    this.symmetry = { mode: 'off' };
    this.recorder.reset();
    if (this.feedback.length) { this.feedback = []; this.feedbackChanged(); }
    if (this.preview && !this.previewUrl) {
      try { this.previewUrl = await this.preview(); } catch (err) { this.log(`preview unavailable: ${err.message}`); }
    }
    return this.previewUrl ? ` Live preview for the user: ${this.previewUrl} (share this link; it updates as you paint).` : '';
  }

  async newAnimation({ width, height, subject, background, frames = 24, fps = 24 }) {
    if (!Number.isInteger(frames) || frames < 1 || frames > MAX_FRAMES) throw new Error(`frames must be a whole number from 1 to ${MAX_FRAMES}`);
    if (!Number.isInteger(fps) || fps < 1 || fps > MAX_FPS) throw new Error(`fps must be a whole number from 1 to ${MAX_FPS}`);
    const blank = new Canvas(width, height, background != null ? this.parseColor(background) : 'transparent');
    const first = blank.fork();
    const timeline = Array(frames).fill(null);
    timeline[0] = first;
    const durations = Array(frames).fill(null);
    const live = await this.startDrawing(first, subject, { frames: timeline, durations, blank, fps, frame: 1 });
    return text(`Created a ${width}x${height} animation with ${frames} frames at ${fps} fps. Draw on frame 1 with the usual tools. Use select_frame to draw the other frames and save_animation for playback.${bigHint(width, height)}${live}`);
  }

  requireAnimation() {
    if (!this.animation) throw new Error('No animation yet. Call new_animation first.');
    return this.animation;
  }

  animationInfo() {
    const { frames, durations, fps, frame } = this.requireAnimation();
    const hasCustom = Array.isArray(durations) && durations.some((d) => d != null);
    return { frame, frameCount: frames.length, fps, ...(hasCustom && { frameDurations: durations }) };
  }

  selectFrame({ frame, copyFrom, clearLayers, activeLayer, durationMs }) {
    const animation = this.requireAnimation();
    const { frames, blank } = animation;
    const valid = (n) => Number.isInteger(n) && n >= 1 && n <= frames.length;
    if (!valid(frame)) throw new Error(`frame must be a whole number from 1 to ${frames.length}`);
    if (copyFrom !== undefined && (!valid(copyFrom) || copyFrom === frame)) {
      throw new Error(`copyFrom must be a different frame number from 1 to ${frames.length}`);
    }
    if (durationMs !== undefined && durationMs !== null) {
      if (!Number.isFinite(+durationMs) || +durationMs < 10 || +durationMs > 60000) {
        throw new Error('durationMs must be between 10 and 60000 (or null to reset)');
      }
    }
    const index = frame - 1;
    animation.durations ||= Array(frames.length).fill(null);
    if (durationMs !== undefined) {
      animation.durations[index] = durationMs === null ? null : Math.round(+durationMs);
    }
    const prev = this.canvas;
    if (copyFrom !== undefined) frames[index] = (frames[copyFrom - 1] ?? blank).fork();
    frames[index] ??= blank.fork();
    this.canvas = frames[index];
    this.canvas.unpack();
    const notes = [];
    if (Array.isArray(clearLayers) && clearLayers.length) {
      if (copyFrom === undefined) this.canvas.snapshot(false);
      for (const ref of clearLayers) {
        const li = this.canvas.layerIndex(ref), l = this.canvas.layers[li];
        notes.push(summarizeLayerOps(l, copyFrom ?? frame));
        const fresh = new Uint8ClampedArray(this.canvas.width * this.canvas.height * 4);
        if (l.paper && l.paper[3] > 0) for (let i = 0; i < fresh.length; i += 4) fresh.set(l.paper, i);
        this.canvas.layers[li] = { ...l, data: fresh, ops: [] };
      }
    }
    if (activeLayer !== undefined) this.canvas.selectLayer(activeLayer);
    else if (Array.isArray(clearLayers) && clearLayers.length) this.canvas.selectLayer(clearLayers[0]);
    // Only the selected frame keeps raw pixels: a 2K frame is 15 MB a layer, packed it is usually well under 1 MB.
    if (prev !== this.canvas && frames.includes(prev)) {
      const t = Date.now(), bytes = prev.pack();
      if (bytes) this.log(`packed frame ${frames.indexOf(prev) + 1} to ${Math.round(bytes / 1024)} KB in ${Date.now() - t}ms`);
    }
    const switched = animation.frame !== frame;
    animation.frame = frame;
    if (switched) this.feedbackChanged();
    const durNote = animation.durations[index] != null ? ` (${animation.durations[index]}ms)` : '';
    const extra = notes.length ? `\nCleared for redraw:\n${notes.join('\n')}` : '';
    return text(`Selected ${this.status()}${durNote}${extra}`);
  }

  nextFrame({ frame, copyFrom, clearLayers, activeLayer, durationMs } = {}) {
    const animation = this.requireAnimation();
    const src = copyFrom ?? animation.frame;
    const dst = frame ?? animation.frame + 1;
    if (dst > animation.frames.length) throw new Error(`Already at frame ${animation.frame}/${animation.frames.length}`);
    return this.selectFrame({ frame: dst, ...(dst !== src && { copyFrom: src }), clearLayers, activeLayer, ...(durationMs !== undefined && { durationMs }) });
  }

  frameCanvas(frame) {
    if (frame == null) return this.requireCanvas();
    const animation = this.requireAnimation();
    if (!Number.isInteger(frame) || frame < 1 || frame > animation.frames.length) {
      throw new Error(`frame must be a whole number from 1 to ${animation.frames.length}`);
    }
    return animation.frames[frame - 1] ?? animation.blank;
  }

  getLayer({ layer, frame } = {}) {
    const c = this.frameCanvas(frame);
    const li = layer == null && c === this.canvas ? c.active : c.layerIndex(layer ?? 0);
    const l = c.layers[li], bounds = getLayerBounds(c, li, l), ops = (l.ops || []).map(compactOp);
    return text(JSON.stringify({
      ...(this.animation && { frame: frame ?? this.animation.frame }),
      index: li, name: l.name, visible: l.visible, opacity: l.opacity, bounds, opCount: ops.length, ops,
    }, null, 1));
  }

  copyLayer({ fromFrame, layer, layers, toLayer } = {}) {
    const animation = this.requireAnimation();
    if (fromFrame === animation.frame) throw new Error('fromFrame must be a different frame than the active frame');
    const srcCanvas = this.frameCanvas(fromFrame), dstCanvas = this.requireCanvas();
    const refs = Array.isArray(layers) && layers.length ? layers : layer != null ? [layer] : null;
    if (!refs) throw new Error('Pass layer or layers to copy');
    if (toLayer && refs.length > 1) throw new Error('toLayer only applies when copying a single layer');
    dstCanvas.snapshot(false);
    const copied = [];
    for (const ref of refs) {
      const si = srcCanvas.layerIndex(ref), sl = srcCanvas.layers[si];
      const name = toLayer ? String(toLayer).trim() : sl.name;
      const data = sl.data ? sl.data : layerPixels(sl); // copy-on-write: snapshot slices before drawing
      const { z: _z, ...rest } = sl;
      const entry = { ...rest, name, data, ops: [...(sl.ops || [])] };
      const existing = dstCanvas.layers.findIndex((o) => o.name.toLowerCase() === name.toLowerCase());
      if (existing >= 0) {
        if (existing === 0 && dstCanvas.layers[0].paper) entry.paper = dstCanvas.layers[0].paper;
        else delete entry.paper;
        dstCanvas.layers[existing] = entry;
        dstCanvas.active = existing;
      } else {
        if (dstCanvas.layers.length >= 32) throw new Error('At most 32 layers');
        delete entry.paper;
        const at = dstCanvas.active + 1;
        dstCanvas.layers.splice(at, 0, entry);
        dstCanvas.active = at;
      }
      copied.push(name);
    }
    return text(`Copied layer(s) ${copied.map((n) => `"${n}"`).join(', ')} from frame ${fromFrame} onto frame ${animation.frame}. Layers (top first):\n${this.layersText()}`);
  }

  transformLayerTool(a = {}) {
    const c = this.requireCanvas();
    const list = Array.isArray(a.updates) && a.updates.length ? a.updates : [a];
    c.snapshot(false);
    const names = [];
    for (const u of list) {
      const li = c.layerIndex(u.layer);
      let srcLayer = c.layers[li];
      if (u.fromFrame != null) {
        const sc = this.frameCanvas(u.fromFrame);
        const si = sc.layerIndex(u.fromLayer ?? u.layer ?? c.layers[li].name);
        srcLayer = sc.layers[si];
      }
      const mode = runTransformLayer(c, li, u, srcLayer);
      this.log(`transform_layer "${c.layers[li].name}": ${mode === 'ops' ? 're-stroked held ops' : mode === 'wrap' ? 'wrapped pixels' : 'warped pixels'}`);
      names.push(c.layers[li].name);
    }
    return text(`Transformed layer(s) ${names.map((n) => `"${n}"`).join(', ')}. ${this.status()}`);
  }

  animationPNG(maxSide = 0, loops = 0) {
    const { frames, durations, blank, fps } = this.requireAnimation();
    const w = blank.width, h = blank.height;
    const k = maxSide > 0 && Math.max(w, h) > maxSide ? maxSide / Math.max(w, h) : 1;
    const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    const customDurations = Array.isArray(durations) && durations.some((d) => d != null) ? durations : null;
    return encodeAPNG(W, H, frames.map((frame) => () => {
      const px = (frame ?? blank).composite();
      return k < 1 ? resize(px, w, h, W, H) : px;
    }), fps, loops, customDurations);
  }

  saveSpritesheetTool(a = {}) {
    if (!a.path) throw new Error('path is required');
    const outPng = resolve(String(a.path));
    const outJson = a.jsonPath ? resolve(String(a.jsonPath)) : outPng.replace(/\.png$/i, '') + '.json';
    const scale = a.scale ?? 1;
    if (!Number.isInteger(scale) || scale < 1 || scale > 16) throw new Error('scale must be a whole number from 1 to 16');
    const padding = a.padding ?? 0;
    if (!Number.isInteger(padding) || padding < 0 || padding > 64) throw new Error('padding must be a whole number from 0 to 64');
    const background = a.background != null ? this.parseColor(a.background) : null;
    const baseName = a.name ? String(a.name).trim() : basename(outPng).replace(/\.[^.]+$/, '');

    let width, height, fps = 24, frameGetters, durationsMs;
    if (this.animation) {
      const { frames, durations, blank, fps: animFps } = this.animation;
      fps = animFps;
      width = blank.width;
      height = blank.height;
      const sFrame = a.startFrame ?? 1;
      const eFrame = a.endFrame ?? frames.length;
      if (!Number.isInteger(sFrame) || !Number.isInteger(eFrame) || sFrame < 1 || eFrame > frames.length || sFrame > eFrame) {
        throw new Error(`startFrame (${sFrame}) and endFrame (${eFrame}) must satisfy 1 <= startFrame <= endFrame <= ${frames.length}`);
      }
      const slice = frames.slice(sFrame - 1, eFrame);
      const defaultMs = Math.max(1, Math.round(1000 / fps));
      frameGetters = slice.map((f) => () => (f ?? blank).composite());
      durationsMs = slice.map((_, idx) => durations?.[sFrame - 1 + idx] ?? defaultMs);
    } else {
      const c = this.requireCanvas();
      width = c.width;
      height = c.height;
      frameGetters = [() => c.composite()];
      durationsMs = [Math.round(1000 / fps)];
    }

    const sheet = buildSpriteSheet({
      width, height, frames: frameGetters, durationsMs, fps,
      columns: a.columns, padding, scale, background,
      imageName: basename(outPng), name: baseName,
      loop: a.loop !== false, pivot: a.pivot, frameTags: a.frameTags,
    });
    mkdirSync(dirname(outPng), { recursive: true });
    mkdirSync(dirname(outJson), { recursive: true });
    const pngBuf = encodePNG(sheet.width, sheet.height, sheet.data);
    writeFileSync(outPng, pngBuf);
    writeFileSync(outJson, JSON.stringify(sheet.json, null, 2) + '\n', 'utf8');
    return text(`Saved ${sheet.width}x${sheet.height} sprite sheet (${ frameGetters.length } frames, ${sheet.columns}x${sheet.rows} grid, ${sheet.scale}x nearest) to ${outPng} and Aseprite JSON to ${outJson}`);
  }

  async saveAnimation(a) {
    const { frames, durations, blank, fps } = this.requireAnimation();
    if (!a.path) throw new Error('path is required');
    const out = resolve(String(a.path));
    const loops = a.loops ?? 0, quality = a.quality ?? 85;
    if (!Number.isInteger(loops) || loops < 0 || loops > 20) throw new Error('loops must be a whole number from 0 to 20');
    if (!Number.isInteger(quality) || quality < 1 || quality > 100) throw new Error('quality must be a whole number from 1 to 100');
    const hasCustomDurations = Array.isArray(durations) && durations.some((d) => d != null);
    mkdirSync(dirname(out), { recursive: true });
    if (/\.webp$/i.test(out)) {
      const w = await writeWebP(out, { width: blank.width, height: blank.height, fps, loops, quality, log: this.log,
        durationsMs: hasCustomDurations ? durations : null,
        frames: frames.map((f) => () => (f ?? blank).composite()) });
      return text(`Saved a ${w.width}x${w.height} animated WebP with ${w.frames} frames at ${fps} fps (${+w.seconds.toFixed(2)} s, ${(w.bytes / 1024).toFixed(1)} KB, loops=${w.loops}) to ${out}`);
    }
    if (/\.gif$/i.test(out)) {
      const stride = Math.max(1, Math.min(10, Math.round(a.stride ?? 1)));
      const outW = a.width != null ? Math.max(16, Math.round(+a.width)) : blank.width;
      const outH = Math.max(16, Math.round((blank.height * outW) / blank.width));
      const pickedIndices = [];
      for (let i = 0; i < frames.length; i += stride) pickedIndices.push(i);
      const defaultSingle = Math.max(10, Math.round(1000 / fps));
      const delay = hasCustomDurations
        ? pickedIndices.map((startIdx) => {
          let sum = 0;
          for (let s = 0; s < stride && startIdx + s < frames.length; s++) {
            sum += durations[startIdx + s] ?? defaultSingle;
          }
          return Math.max(20, Math.round(sum));
        })
        : Math.max(20, Math.round((1000 * stride) / fps));
      const bg = blank.layers[0].paper ? blank.layers[0].paper.slice(0, 3) : [255, 255, 255];
      const gif = encodeGIF(outW, outH, pickedIndices.map((fi) => () => {
        const px = (frames[fi] ?? blank).composite();
        return outW !== blank.width || outH !== blank.height ? resize(px, blank.width, blank.height, outW, outH) : px;
      }), { delay, loop: loops, background: bg });
      writeFileSync(out, gif);
      return text(`Saved a ${outW}x${outH} looping GIF with ${pickedIndices.length} frames (${(gif.length / 1024).toFixed(1)} KB) to ${out}`);
    }
    const png = this.animationPNG(0, loops);
    writeFileSync(out, png);
    return text(`Saved a looping APNG with ${frames.length} frames at ${fps} fps to ${out}`);
  }

  async saveVideo(a) {
    const { frames, blank, fps } = this.requireAnimation();
    if (!a.path) throw new Error('path is required');
    const out = resolve(String(a.path));
    const loops = a.loops ?? 1, scale = a.scale ?? 1;
    if (!Number.isInteger(loops) || loops < 1 || loops > 20) throw new Error('loops must be a whole number from 1 to 20');
    if (!Number.isInteger(scale) || scale < 1 || scale > 8) throw new Error('scale must be a whole number from 1 to 8');
    if (Math.max(blank.width, blank.height) * scale > 8192) throw new Error(`Video would be ${blank.width * scale}x${blank.height * scale}; keep the longest side at 8192 or less`);
    const background = a.background != null ? this.parseColor(a.background) : blank.layers[0].paper ?? [255, 255, 255, 255];
    mkdirSync(dirname(out), { recursive: true });
    const v = await writeMP4(out, {
      width: blank.width, height: blank.height, fps, loops, scale, background,
      audio: a.audio, audioVolume: a.audioVolume, trimAudio: a.trimAudio, log: this.log,
      frames: frames.map((f) => () => (f ?? blank).composite()),
    });
    return text(`Saved a ${v.width}x${v.height} H.264 MP4${a.audio ? ' with audio' : ''} with ${v.frames} frames at ${fps} fps (${+v.seconds.toFixed(2)} s, ${(v.bytes / 1048576).toFixed(1)} MB) to ${out}`);
  }

  saveSvgTool(a = {}) {
    if (!a.path) throw new Error('path is required');
    const out = resolve(String(a.path));
    mkdirSync(dirname(out), { recursive: true });
    if (a.animated) {
      const { frames, blank, fps } = this.requireAnimation();
      const loops = a.loops ?? 0;
      if (!Number.isInteger(loops) || loops < 0 || loops > 20) throw new Error('loops must be a whole number from 0 to 20');
      const { svg, stats } = exportAnimationSVG(frames, blank, fps, {
        subject: this.subject, mode: a.mode, textAsPath: a.textAsPath, precision: a.precision, includeHidden: a.includeHidden, loops,
      });
      writeFileSync(out, svg, 'utf8');
      return text(`Saved ${stats.width}x${stats.height} animated SVG (${stats.frames} frames @ ${stats.fps} fps, ${stats.elements} elements, ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB, mode=${stats.mode}) to ${out}`);
    }
    const { svg, stats } = this.canvasSVG({
      frame: a.frame, mode: a.mode, textAsPath: a.textAsPath, precision: a.precision, includeHidden: a.includeHidden,
    });
    writeFileSync(out, svg, 'utf8');
    return text(`Saved ${stats.width}x${stats.height} SVG (${stats.layers} layer(s): ${stats.vectorLayers} vector, ${stats.rasterLayers} raster, ${stats.elements} elements, ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB, mode=${stats.mode}) to ${out}`);
  }

  setSymmetryTool(a = {}) {
    const mode = a.mode ?? 'off';
    if (!SYMMETRY_MODES.includes(mode)) throw new Error(`Unknown symmetry mode "${mode}". Choose one of: ${SYMMETRY_MODES.join(', ')}`);
    if (mode === 'off') {
      this.symmetry = { mode: 'off' };
      return text('Symmetry guide turned off.');
    }
    const c = this.canvas;
    const cx = a.cx != null ? +a.cx : c ? c.width / 2 : 0;
    const cy = a.cy != null ? +a.cy : c ? c.height / 2 : 0;
    const angle = +(a.angle ?? 0);
    const slices = mode === 'radial' ? Math.max(2, Math.min(24, Math.round(+(a.slices ?? 6)))) : undefined;
    const mirror = mode === 'radial' ? !!a.mirror : undefined;
    this.symmetry = { mode, cx, cy, ...(angle && { angle }), ...(slices != null && { slices }), ...(mirror && { mirror }) };
    const extra = mode === 'radial' ? ` (${slices} slices${mirror ? ', kaleidoscope mirror' : ''})` : '';
    return text(`Symmetry guide enabled: ${mode}${extra} centered at (${cx}, ${cy})${angle ? ` tilted ${angle}°` : ''}. Subsequent stroke and erase calls will mirror automatically.`);
  }

  pickColorTool(a = {}) {
    const c = this.requireCanvas();
    const x = Math.floor(+a.x), y = Math.floor(+a.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= c.width || y >= c.height) {
      throw new Error(`Point (${a.x}, ${a.y}) is outside the ${c.width}x${c.height} canvas`);
    }
    const radius = Math.max(0, Math.min(32, Math.round(+(a.radius ?? 0))));
    const src = a.layer == null ? c.composite() : layerPixels(c.layers[c.layerIndex(a.layer)]);
    let rgba;
    if (radius === 0) {
      rgba = c.getPixel(x, y, src);
    } else {
      let r = 0, g = 0, b = 0, aSum = 0, count = 0;
      const x0 = Math.max(0, x - radius), x1 = Math.min(c.width - 1, x + radius);
      const y0 = Math.max(0, y - radius), y1 = Math.min(c.height - 1, y + radius);
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          if ((px - x) ** 2 + (py - y) ** 2 > radius * radius) continue;
          const o = (py * c.width + px) * 4, al = src[o + 3];
          r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; aSum += al; count++;
        }
      }
      rgba = aSum > 0
        ? [Math.round(r / aSum), Math.round(g / aSum), Math.round(b / aSum), Math.round(aSum / Math.max(1, count))]
        : [0, 0, 0, 0];
    }
    const select = a.select !== false;
    if (select) this.color = [...rgba];
    let saved = null;
    if (a.saveAs) {
      const key = String(a.saveAs).trim().toLowerCase();
      if (!key) throw new Error('saveAs swatch name must not be empty');
      this.customPalette[key] = [...rgba];
      saved = key;
    }
    return text(JSON.stringify({
      x, y, radius, rgba, hex: rgbaToHex(rgba), hsl: formatHsl(rgba), selected: select, ...(saved && { savedAs: saved }),
    }, null, 1));
  }

  managePaletteTool(a = {}) {
    const action = a.action ?? 'list';
    if (action === 'list') {
      const custom = Object.fromEntries(Object.entries(this.customPalette).map(([k, v]) => [k, { rgba: v, hex: rgbaToHex(v), hsl: formatHsl(v) }]));
      return text(JSON.stringify({ custom, builtIn: Object.keys(PALETTE), ramps: Object.keys(COLOR_RAMPS), selected: { rgba: this.color, hex: rgbaToHex(this.color), hsl: formatHsl(this.color) } }, null, 1));
    }
    if (action === 'ramps') {
      return text(JSON.stringify({ count: Object.keys(COLOR_RAMPS).length, ramps: COLOR_RAMPS }, null, 1));
    }
    if (action === 'ramp') {
      const colors = a.ramp != null
        ? getPresetRamp(a.ramp, a.steps)
        : generateHueShiftedRamp(a.base != null ? this.parseColor(a.base) : this.color, {
          steps: a.steps ?? 7, shadowShift: a.shadowShift, highlightShift: a.highlightShift,
        });
      const saved = [];
      if (a.savePrefix || a.save) {
        const pfx = String(a.savePrefix || a.ramp || 'ramp').trim().toLowerCase();
        colors.forEach((item, idx) => {
          const key = `${pfx}_${idx + 1}`;
          this.customPalette[key] = [...item.rgba];
          item.swatch = key;
          saved.push(key);
        });
      }
      const baseHex = a.ramp == null ? rgbaToHex(a.base != null ? this.parseColor(a.base) : this.color) : undefined;
      return text(JSON.stringify({
        ramp: a.ramp ? String(a.ramp).toLowerCase() : 'hue_shifted',
        ...(baseHex && { base: baseHex }),
        steps: colors.length,
        hexes: colors.map((c) => c.hex),
        colors,
        ...(saved.length && { savedSwatches: saved }),
      }, null, 1));
    }
    if (action === 'set') {
      const added = {};
      const put = (k, col) => {
        const key = String(k ?? '').trim().toLowerCase();
        if (!key) throw new Error('Swatch name must not be empty');
        const rgba = this.parseColor(col);
        this.customPalette[key] = rgba;
        added[key] = { rgba, hex: rgbaToHex(rgba), hsl: formatHsl(rgba) };
      };
      if (a.swatches && typeof a.swatches === 'object') {
        for (const [k, v] of Object.entries(a.swatches)) put(k, v);
      }
      if (a.name != null && a.color != null) put(a.name, a.color);
      if (!Object.keys(added).length) throw new Error('Pass swatches={ name: color, ... } or name + color');
      return text(`Saved ${Object.keys(added).length} swatch(es):\n${JSON.stringify(added, null, 1)}`);
    }
    if (action === 'delete') {
      const key = String(a.name ?? '').trim().toLowerCase();
      if (!key || !this.customPalette[key]) throw new Error(`No custom swatch "${a.name}"`);
      delete this.customPalette[key];
      return text(`Deleted custom swatch "${key}".`);
    }
    if (action === 'clear') {
      const n = Object.keys(this.customPalette).length;
      this.customPalette = {};
      return text(`Cleared ${n} custom swatch(es).`);
    }
    if (action === 'harmony') {
      const base = a.base != null ? this.parseColor(a.base) : this.color;
      const scheme = a.scheme ?? 'shading';
      const colors = colorHarmony(base, scheme, { steps: a.steps, shadowShift: a.shadowShift, highlightShift: a.highlightShift });
      const saved = [];
      if (a.savePrefix || a.save) {
        const pfx = String(a.savePrefix || scheme).trim().toLowerCase();
        for (const item of colors) {
          const key = `${pfx}_${item.role}`;
          this.customPalette[key] = [...item.rgba];
          item.swatch = key;
          saved.push(key);
        }
      }
      return text(JSON.stringify({ scheme, base: rgbaToHex(base), colors, ...(saved.length && { savedSwatches: saved }) }, null, 1));
    }
    if (action === 'mix') {
      if (a.colorA == null || a.colorB == null) throw new Error('mix requires colorA and colorB');
      const ca = this.parseColor(a.colorA), cb = this.parseColor(a.colorB);
      const mixed = mixColors(ca, cb, a.ratio ?? 0.5);
      if (a.select) this.color = [...mixed];
      let swatch = null;
      if (a.savePrefix || a.name) {
        swatch = String(a.name || a.savePrefix).trim().toLowerCase();
        this.customPalette[swatch] = [...mixed];
      }
      return text(JSON.stringify({ rgba: mixed, hex: rgbaToHex(mixed), hsl: formatHsl(mixed), ratio: a.ratio ?? 0.5, selected: !!a.select, ...(swatch && { savedAs: swatch }) }, null, 1));
    }
    throw new Error(`Unknown action "${action}". Choose list, set, delete, clear, harmony, mix, ramp or ramps.`);
  }

  adjustLayerTool(a = {}) {
    const keys = ['hue', 'saturation', 'lightness', 'brightness', 'contrast', 'temperature', 'blur', 'noise', 'grayscale', 'invert', 'posterize', 'remapPalette', 'quantizePalette'];
    const active = keys.filter((k) => a[k] != null && a[k] !== 0 && a[k] !== false);
    if (!active.length) throw new Error(`Pass at least one adjustment: ${keys.join(', ')}`);
    const ditherMode = resolveDitherMode(a.dither);
    const adjOpts = { ...a, dither: ditherMode, parseColor: (col) => this.parseColor(col) };
    const summary = active.map((k) => `${k}=${typeof a[k] === 'object' ? `[${a[k].length} colors]` : a[k]}`).concat(ditherMode !== 'none' ? [`dither=${ditherMode}`] : []).join(', ');
    if (a.allFrames) {
      const { frames, blank } = this.requireAnimation();
      let applied = 0;
      for (let i = 0; i < frames.length; i++) {
        if (!frames[i]) {
          const canApplyBlank = a.layer == null || blank.layers.some((l, idx) => idx === +a.layer || l.name.toLowerCase() === String(a.layer).trim().toLowerCase());
          if (!canApplyBlank) continue;
          frames[i] = blank.fork();
        }
        const fc = frames[i];
        fc.unpack();
        fc.adjustLayer(a.layer, adjOpts);
        if (fc !== this.canvas) fc.pack();
        applied++;
      }
      return text(`Adjusted across ${applied} animation frame(s) (${summary}).`);
    }
    const c = this.requireCanvas();
    const li = c.adjustLayer(a.layer, adjOpts);
    return text(`Adjusted layer "${c.layers[li].name}" (${summary}).`);
  }

  setSelectionTool(a = {}) {
    const c = this.requireCanvas();
    const res = c.setSelection(a);
    if (!res.active) return text('Selection cleared (drawing now affects the full canvas).');
    return text(`Selection active: ${res.pixels} pixel(s) (${res.percent}% of canvas)${a.feather ? `, feathered ${a.feather}px` : ''}${a.invert ? ', inverted' : ''}.`);
  }

  transformCanvasTool(a = {}) {
    const c = this.requireCanvas();
    if (this.animation) {
      const { frames, blank } = this.animation;
      const res = blank.transformCanvas(a);
      for (const fr of frames) {
        if (!fr) continue;
        fr.unpack();
        fr.transformCanvas(a);
        if (fr !== this.canvas) fr.pack();
      }
      return text(`Transformed all ${frames.length} animation frame(s) to ${res.width}x${res.height}. ${this.status()}`);
    }
    const res = c.transformCanvas(a);
    return text(`Transformed canvas to ${res.width}x${res.height}. ${this.status()}`);
  }

  async runBatch(a) {
    const steps = a?.steps;
    if (!Array.isArray(steps) || !steps.length) throw new Error('Pass steps: non-empty array of { tool, ...args }');
    if (steps.length > 250) throw new Error('At most 250 steps per batch');
    const images = [], summaries = [];
    let mutated = false;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step || typeof step.tool !== 'string') throw new Error(`Step ${i + 1} is missing "tool"`);
      const { tool, ...rest } = step;
      if (tool === 'batch') throw new Error(`Step ${i + 1}: nested batch is not allowed`);
      let r;
      try {
        r = await this.dispatch(tool, rest);
      } catch (err) {
        if (mutated) this.changed();
        return fail(`Batch stopped at step ${i + 1}/${steps.length} (${tool}): ${err.message}`);
      }
      if (r.isError) {
        if (mutated) this.changed();
        return fail(`Batch stopped at step ${i + 1}/${steps.length} (${tool}): ${r.content?.[0]?.text || 'failed'}`);
      }
      if (MUTATING.has(tool)) mutated = true;
      if (DRAWS.has(tool) && this.canvas) this.recorder.frame(this.canvas);
      for (const item of r.content || []) {
        if (item.type === 'image') images.push(item);
        else if (item.type === 'text') summaries.push(`[${i + 1}] ${tool}: ${item.text.split('\n')[0]}`);
      }
    }
    const body = `Completed ${steps.length} batch step(s). ${this.status()}\n${summaries.slice(-12).join('\n')}`;
    return { content: [...images, { type: 'text', text: body }] };
  }

  strokeTool(a) {
    const c = this.requireCanvas();
    const list = a.strokes || (a.points ? [a.points] : null);
    if (!list || !list.length) throw new Error('Pass points (one stroke) or strokes (several)');
    const closed = !!a.closed;
    const raw = list.map((s) => s.map((p) => {
      const [x, y, pr] = Array.isArray(p) ? p : [p?.x, p?.y, p?.pressure];
      if (!Number.isFinite(+x) || !Number.isFinite(+y)) throw new Error(`Invalid point ${JSON.stringify(p)}`);
      return pr != null ? [+x, +y, Math.max(0.05, Math.min(1, +pr))] : [+x, +y];
    }));
    const clean = raw.map((pts) => {
      if (a.curve === 'quadratic' || a.curve === 'cubic') {
        const out = bezierPolyline(pts, a.curve);
        return closed && out.length >= 2 ? [...out, out[0]] : out;
      }
      if (a.smooth || a.curve === 'catmull') {
        const out = smoothPolyline(pts, closed, typeof a.smooth === 'number' ? a.smooth : 0.5);
        return closed && out.length >= 2 ? [...out, out[0]] : out;
      }
      return closed && pts.length >= 2 ? [...pts, pts[0]] : pts;
    });
    const xforms = a.symmetry === false ? symmetryTransforms(null, c.width, c.height) : symmetryTransforms(this.symmetry, c.width, c.height);
    const { brushName, brush, color } = this.resolveStyle(a, true);
    const li = a.layer == null ? c.active : c.layerIndex(a.layer);
    const curveMeta = { ...(a.curve && { curve: a.curve }), ...(a.smooth && { smooth: a.smooth }), ...(closed && { closed: true }) };
    let totalStrokes = 0;
    const run = () => {
      if (xforms.length > 1 && brush.tip === 'flat') {
        for (const xf of xforms) {
          const xfClean = clean.map((s) => s.map(xf.mapPoint));
          const xfRaw = raw.map((s) => s.map(xf.mapPoint));
          const bAngle = (xf.reflect ? -(brush.angle ?? 45) : (brush.angle ?? 45)) + xf.rotateDeg;
          const xfBrush = { ...brush, angle: bAngle };
          const seeds = xfClean.map(() => ++c.strokeCount);
          xfClean.forEach((s, k) => { c.stroke(s, xfBrush, color, seeds[k]); this.recorder.frame(c); });
          pushLayerOp(c, { type: 'stroke', brushName, brush: xfBrush, color: [...color], strokes: xfClean, rawStrokes: xfRaw, seeds, ...curveMeta }, li);
          totalStrokes += xfClean.length;
        }
      } else {
        const allClean = xforms.flatMap((xf) => clean.map((s) => s.map(xf.mapPoint)));
        const allRaw = xforms.flatMap((xf) => raw.map((s) => s.map(xf.mapPoint)));
        const seeds = allClean.map(() => ++c.strokeCount);
        allClean.forEach((s, k) => { c.stroke(s, brush, color, seeds[k]); this.recorder.frame(c); });
        pushLayerOp(c, { type: 'stroke', brushName, brush: { ...brush }, color: [...color], strokes: allClean, rawStrokes: allRaw, seeds, ...curveMeta }, li);
        totalStrokes = allClean.length;
      }
    };
    if (a.layer == null) { c.snapshot(); run(); } else c.onLayer(li, run);
    return text(`Drew ${totalStrokes} stroke(s) with ${brushName}${xforms.length > 1 ? ` (${this.symmetry.mode} symmetry ×${xforms.length})` : ''}.`);
  }

  drawGradientTool(a = {}) {
    const c = this.requireCanvas();
    const type = a.type ?? 'linear';
    if (type !== 'linear' && type !== 'radial') throw new Error('type must be "linear" or "radial"');
    let stops = a.stops;
    if (!stops?.length) {
      if (a.from == null || a.to == null) throw new Error('Pass stops=[{ offset, color }, ...] or both from and to colors');
      stops = [{ offset: 0, color: this.parseColor(a.from) }, { offset: 1, color: this.parseColor(a.to) }];
    } else {
      stops = stops.map((s) => ({ offset: +s.offset, color: this.parseColor(s.color) }));
    }
    let shapeArgs = undefined, bbox = { x0: 0, y0: 0, x1: c.width, y1: c.height, cx: c.width / 2, cy: c.height / 2 };
    if (a.shape) {
      const g = shapeGeometry(a.shape, a, a.points);
      shapeArgs = shapeOpArgs(a.shape, a, g);
      const xs = g.outline.map((p) => p[0]), ys = g.outline.map((p) => p[1]);
      const sx0 = Math.min(...xs), sx1 = Math.max(...xs), sy0 = Math.min(...ys), sy1 = Math.max(...ys);
      bbox = { x0: sx0, y0: sy0, x1: sx1, y1: sy1, cx: a.cx != null ? +a.cx : (sx0 + sx1) / 2, cy: a.cy != null ? +a.cy : (sy0 + sy1) / 2 };
    }
    const x0 = a.x0 != null ? +a.x0 : bbox.x0, y0 = a.y0 != null ? +a.y0 : bbox.y0;
    const x1 = a.x1 != null ? +a.x1 : (a.x0 != null ? +a.x0 : bbox.x0), y1 = a.y1 != null ? +a.y1 : bbox.y1;
    const cx = a.cx != null ? +a.cx : bbox.cx, cy = a.cy != null ? +a.cy : bbox.cy;
    const r = a.r != null ? +a.r : (a.shape ? Math.max(1, Math.hypot(bbox.x1 - bbox.x0, bbox.y1 - bbox.y0) / 2) : Math.hypot(c.width, c.height) / 2);
    const r0 = a.r0 != null ? +a.r0 : 0;
    const opacity = a.opacity != null ? +a.opacity : 1;
    const ditherMode = resolveDitherMode(a.dither);
    const steps = a.steps != null ? Math.max(2, Math.min(256, Math.round(+a.steps))) : undefined;
    const op = {
      type: 'gradient', gradientType: type, x0, y0, x1, y1, cx, cy, r, r0, stops, opacity,
      ...(ditherMode !== 'none' && { dither: ditherMode }),
      ...(steps && { steps }),
      ...(a.shape && { shape: a.shape, shapeArgs }),
    };
    const li = a.layer == null ? c.active : c.layerIndex(a.layer);
    const run = () => { c.drawGradient(op); pushLayerOp(c, op, li); };
    if (a.layer == null) { c.snapshot(); run(); } else c.onLayer(li, run);
    const ditherNote = ditherMode !== 'none' ? `, dither=${ditherMode}` : '';
    const stepsNote = steps ? `, ${steps} steps` : '';
    return text(`Painted ${type} gradient (${stops.length} stops${stepsNote}${ditherNote})${a.shape ? ` inside ${a.shape}` : ''} on layer "${c.layers[li].name}".`);
  }

  drawTextTool(a = {}) {
    const c = this.requireCanvas();
    const content = String(a.text ?? '');
    if (!content.trim()) throw new Error('text must not be empty');
    const color = a.color != null ? this.parseColor(a.color) : [...this.color];
    const size = Math.max(5, +(a.size ?? 24));
    const outlineColor = a.outlineColor != null ? this.parseColor(a.outlineColor) : null;
    const outlineWidth = outlineColor ? (a.outlineWidth != null ? +a.outlineWidth : Math.max(2, Math.round(size * 0.14))) : 0;
    const op = {
      type: 'text', text: content, x: +(a.x ?? 0), y: +(a.y ?? 0), size, color,
      font: a.font ?? 'sans', ...(a.fontFamily && { fontFamily: String(a.fontFamily).trim() }),
      align: a.align ?? 'left',
      lineHeight: +(a.lineHeight ?? 1.28), ...(a.letterSpacing != null && { letterSpacing: +a.letterSpacing }),
      maxWidth: +(a.maxWidth ?? 0), angle: +(a.angle ?? 0),
      ...(outlineColor && { outlineColor, outlineWidth }),
      opacity: +(a.opacity ?? 1),
    };
    const li = a.layer == null ? c.active : c.layerIndex(a.layer);
    let m;
    const run = () => { m = c.drawText(op); pushLayerOp(c, op, li); };
    if (a.layer == null) { c.snapshot(); run(); } else c.onLayer(li, run);
    return text(`Drew text "${content.replace(/\s+/g, ' ').slice(0, 32)}" (${m.width}x${m.height} px, ${m.lines} line${m.lines === 1 ? '' : 's'}) on layer "${c.layers[li].name}".`);
  }

  async loadImageTool(a = {}) {
    if (!a.path) throw new Error('path is required');
    const file = resolve(String(a.path));
    if (!existsSync(file)) throw new Error(`Image file not found: ${file}`);
    const decoded = decodePNG(readFileSync(file));
    const asCanvas = a.asCanvas || !this.canvas;
    if (asCanvas) {
      const W = a.width != null ? Math.round(+a.width) : decoded.width;
      const H = a.height != null ? Math.round(+a.height) : decoded.height;
      const canvas = new Canvas(W, H, 'transparent');
      if (a.layer) canvas.layers[0].name = String(a.layer).trim();
      canvas.blitImage(decoded.data, decoded.width, decoded.height, { x: a.x ?? 0, y: a.y ?? 0, width: W, height: H, opacity: a.opacity ?? 1, filter: a.filter ?? 'bilinear' });
      const live = await this.startDrawing(canvas, this.subject);
      return text(`Loaded ${decoded.width}x${decoded.height} PNG from ${file} as a ${W}x${H} canvas.${live}`);
    }
    const c = this.requireCanvas();
    let li = c.active;
    if (a.layer != null) {
      const existing = c.layers.findIndex((l) => l.name.toLowerCase() === String(a.layer).trim().toLowerCase());
      if (existing >= 0) li = existing;
      else li = c.addLayer(String(a.layer).trim(), 1);
    } else {
      li = c.addLayer(undefined, 1);
    }
    const dw = a.width != null ? Math.round(+a.width) : decoded.width;
    const dh = a.height != null ? Math.round(+a.height) : decoded.height;
    const paint = () => {
      c.blitImage(decoded.data, decoded.width, decoded.height, { x: a.x ?? 0, y: a.y ?? 0, width: dw, height: dh, opacity: a.opacity ?? 1, filter: a.filter ?? 'bilinear' });
      c.layers[li] = { ...c.layers[li], ops: [] };
    };
    if (a.layer != null && c.layers[li] && li !== c.active) c.onLayer(li, paint);
    else { if (a.layer != null && li === c.active) c.snapshot(); paint(); }
    return text(`Loaded ${decoded.width}x${decoded.height} PNG onto layer "${c.layers[li].name}" at (${a.x ?? 0}, ${a.y ?? 0}) as ${dw}x${dh}.`);
  }

  layerEffectTool(a = {}) {
    const effect = a.effect ?? 'outline';
    if (!['outline', 'shadow', 'glow'].includes(effect)) throw new Error('effect must be "outline", "shadow" or "glow"');
    const crisp = !!a.crisp;
    const connectivity = a.connectivity != null ? +a.connectivity : 4;
    if (crisp && connectivity !== 4 && connectivity !== 8) throw new Error('connectivity must be 4 or 8');
    const size = a.size != null ? +a.size : (crisp ? 1 : 6);
    const blur = a.blur != null ? +a.blur : (crisp || effect === 'outline' ? 0 : 4);
    const dx = a.dx != null ? +a.dx : 0;
    const dy = a.dy != null ? +a.dy : (effect === 'shadow' ? 4 : 0);
    const color = a.color != null ? this.parseColor(a.color) : (effect === 'shadow' ? [0, 0, 0, 115] : [255, 255, 255, 255]);
    const opacity = a.opacity != null ? +a.opacity : 1;
    const allVisible = a.layer === 'all';
    const crispProps = crisp ? { crisp: true, connectivity } : {};

    const applyOnCanvas = (c) => {
      if (allVisible) {
        let targetIdx;
        if (a.targetLayer != null) {
          targetIdx = c.layerIndex(a.targetLayer);
          const saved = c.layers[targetIdx].visible;
          c.layers[targetIdx] = { ...c.layers[targetIdx], visible: false };
          const src = c.composite();
          c.layers[targetIdx] = { ...c.layers[targetIdx], visible: saved };
          c.onLayer(targetIdx, () => {
            c.clearLayer();
            c.applyLayerEffect(src, { effect, size, blur, dx, dy, color, opacity, ...crispProps, behind: true }, targetIdx);
          });
        } else {
          const src = c.composite();
          c.snapshot(false);
          const insertAt = c.layers[0].paper ? 1 : 0;
          let name = effect === 'outline' ? 'Outline' : effect === 'shadow' ? 'Shadow' : 'Glow';
          let k = 2;
          while (c.layers.some((l) => l.name.toLowerCase() === name.toLowerCase())) name = `${effect}-${k++}`;
          c.layers.splice(insertAt, 0, { name, visible: true, opacity: 1, data: new Uint8ClampedArray(c.width * c.height * 4), ops: [] });
          if (c.active >= insertAt) c.active++;
          targetIdx = insertAt;
          c.applyLayerEffect(src, { effect, size, blur, dx, dy, color, opacity, ...crispProps, behind: false }, targetIdx);
        }
        return `Applied ${crisp ? 'crisp ' : ''}${effect} (size ${size}px) from all visible layers onto layer "${c.layers[targetIdx].name}".`;
      }
      const srcIdx = c.layerIndex(a.layer);
      const dstIdx = a.targetLayer != null ? c.layerIndex(a.targetLayer) : srcIdx;
      const srcPx = layerPixels(c.layers[srcIdx]);
      const op = { type: 'effect', effect, size, blur, dx, dy, color, opacity, ...crispProps, behind: true };
      c.onLayer(dstIdx, () => {
        c.applyLayerEffect(srcPx, op, dstIdx);
        if (dstIdx === srcIdx) pushLayerOp(c, op, dstIdx);
        else c.layers[dstIdx] = { ...c.layers[dstIdx], ops: [] };
      });
      return `Applied ${crisp ? 'crisp ' : ''}${effect} (size ${size}px) ${dstIdx === srcIdx ? `behind layer "${c.layers[srcIdx].name}"` : `from "${c.layers[srcIdx].name}" onto "${c.layers[dstIdx].name}"`}.`;
    };

    if (a.allFrames) {
      const { frames, blank } = this.requireAnimation();
      let applied = 0;
      for (let i = 0; i < frames.length; i++) {
        if (!frames[i]) frames[i] = blank.fork();
        const fc = frames[i];
        fc.unpack();
        applyOnCanvas(fc);
        if (fc !== this.canvas) fc.pack();
        applied++;
      }
      return text(`Applied ${effect} (size ${size}px) across all ${applied} animation frames.`);
    }

    const c = this.requireCanvas();
    return text(applyOnCanvas(c));
  }

  tweenFramesTool(a = {}) {
    const animation = this.requireAnimation();
    const { frames, blank } = animation;
    const startFrame = a.startFrame ?? 1;
    const endFrame = a.endFrame ?? frames.length;
    if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame < 1 || endFrame > frames.length || startFrame >= endFrame) {
      throw new Error(`startFrame (${startFrame}) and endFrame (${endFrame}) must satisfy 1 <= startFrame < endFrame <= ${frames.length}`);
    }
    const baseIdx = (a.baseFrame ?? startFrame) - 1;
    const srcIdx = (a.sourceFrame ?? startFrame) - 1;
    if (baseIdx < 0 || baseIdx >= frames.length || srcIdx < 0 || srcIdx >= frames.length) throw new Error('baseFrame/sourceFrame out of range');
    const srcCanvas = frames[srcIdx] ?? blank;
    const srcLi = srcCanvas.layerIndex(a.layer);
    const srcLayer = srcCanvas.layers[srcLi];
    const layerName = srcLayer.name;

    const from = { dx: 0, dy: 0, scaleX: 1, scaleY: 1, rotate: 0, opacity: srcLayer.opacity, ...(a.from || {}) };
    const to = { dx: from.dx, dy: from.dy, scaleX: from.scaleX, scaleY: from.scaleY, rotate: from.rotate, opacity: from.opacity, ...(a.to || {}) };
    const easing = a.easing ?? 'linear';
    const count = endFrame - startFrame + 1;
    const denom = a.seamless ? count : Math.max(1, count - 1);

    for (let f = startFrame; f <= endFrame; f++) {
      const idx = f - 1;
      if (!frames[idx]) frames[idx] = (frames[baseIdx] ?? blank).fork();
      const fc = frames[idx];
      fc.unpack();
      let li = fc.layers.findIndex((l) => l.name.toLowerCase() === layerName.toLowerCase());
      if (li < 0) {
        fc.layers.push({ ...srcLayer, data: layerPixels(srcLayer).slice(), ops: [...(srcLayer.ops || [])] });
        li = fc.layers.length - 1;
      }
      const rawT = (f - startFrame) / denom;
      const w = easeValue(easing, rawT);
      const lerp = (u, v) => u + (v - u) * w;
      const mode = fc.transformLayer(li, {
        dx: lerp(from.dx, to.dx),
        dy: lerp(from.dy, to.dy),
        scaleX: lerp(from.scaleX, to.scaleX),
        scaleY: lerp(from.scaleY, to.scaleY),
        rotate: lerp(from.rotate, to.rotate),
        opacity: lerp(from.opacity, to.opacity),
        anchor: a.anchor,
        wrap: !!a.wrap,
      }, srcLayer);
      if (f === startFrame) this.log(`tween_frames "${layerName}" ${startFrame}..${endFrame}: ${mode === 'ops' ? 're-stroking held ops' : mode === 'wrap' ? 'wrapping pixels' : 'warping pixels'}`);
      if (fc !== this.canvas) fc.pack();
    }
    return text(`Tweened layer "${layerName}" across frames ${startFrame}..${endFrame} (${count} frames, easing=${easing}${a.seamless ? ', seamless' : ''}).`);
  }

  viewCanvasTool(a = {}) {
    if (a.sheet) {
      const { frames, blank, fps, frame: activeFrame } = this.requireAnimation();
      const n = frames.length;
      const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
      const rows = Math.ceil(n / cols);
      const cellMax = Math.max(64, Math.min(256, Math.floor(1024 / Math.max(cols, rows))));
      const k = Math.min(1, cellMax / Math.max(blank.width, blank.height));
      const cw = Math.max(1, Math.round(blank.width * k)), ch = Math.max(1, Math.round(blank.height * k));
      const pad = 2, W = cols * cw + (cols - 1) * pad, H = rows * ch + (rows - 1) * pad;
      const sheetPx = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < sheetPx.length; i += 4) { sheetPx[i] = 36; sheetPx[i + 1] = 40; sheetPx[i + 2] = 48; sheetPx[i + 3] = 255; }
      for (let fi = 0; fi < n; fi++) {
        const col = fi % cols, row = Math.floor(fi / cols);
        const ox = col * (cw + pad), oy = row * (ch + pad);
        const comp = (frames[fi] ?? blank).composite();
        const tile = k < 1 ? resize(comp, blank.width, blank.height, cw, ch) : comp;
        for (let y = 0; y < ch; y++) sheetPx.set(tile.subarray(y * cw * 4, (y + 1) * cw * 4), ((oy + y) * W + ox) * 4);
        stampTinyText(sheetPx, W, H, `#${fi + 1}`, ox + 3, oy + 3, 1, fi + 1 === activeFrame ? [255, 220, 80, 255] : [255, 255, 255, 255]);
      }
      const png = encodePNG(W, H, sheetPx);
      return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: `Animation sheet: ${n} frames (${cols}x${rows} grid, ${fps} fps, active #${activeFrame})` }] };
    }

    const c = a.frame != null ? this.frameCanvas(a.frame) : this.requireCanvas();
    const only = a.layer == null ? null : c.layers[c.layerIndex(a.layer)];
    let base = only ? layerPixels(only).slice() : c.composite().slice();

    // Onion skin: composite tinted previous (rose) and next (cyan) frames underneath the current frame.
    if (a.onionSkin && this.animation && !only) {
      const span = typeof a.onionSkin === 'number' ? Math.max(1, Math.min(3, Math.round(a.onionSkin))) : 1;
      const curFrame = a.frame ?? this.animation.frame;
      const { frames, blank } = this.animation;
      const ghost = new Uint8ClampedArray(c.width * c.height * 4);
      const tintFrame = (fNum, tint, alphaScale) => {
        if (fNum < 1 || fNum > frames.length || fNum === curFrame) return;
        const fpx = (frames[fNum - 1] ?? blank).composite();
        const tinted = new Uint8ClampedArray(fpx.length);
        for (let i = 0; i < fpx.length; i += 4) {
          if (fpx[i + 3] === 0) continue;
          tinted[i] = Math.round(fpx[i] * 0.45 + tint[0] * 0.55);
          tinted[i + 1] = Math.round(fpx[i + 1] * 0.45 + tint[1] * 0.55);
          tinted[i + 2] = Math.round(fpx[i + 2] * 0.45 + tint[2] * 0.55);
          tinted[i + 3] = fpx[i + 3];
        }
        over(ghost, tinted, alphaScale);
      };
      for (let d = span; d >= 1; d--) {
        tintFrame(curFrame - d, [255, 70, 100], 0.28 / d);
        tintFrame(curFrame + d, [50, 210, 255], 0.24 / d);
      }
      over(ghost, base, 1);
      base = ghost;
    }

    let viewW = c.width, viewH = c.height, ox = 0, oy = 0;
    if (a.crop) {
      ox = Math.max(0, Math.min(c.width - 1, Math.floor(+a.crop.x)));
      oy = Math.max(0, Math.min(c.height - 1, Math.floor(+a.crop.y)));
      viewW = Math.max(1, Math.min(c.width - ox, Math.floor(+a.crop.width)));
      viewH = Math.max(1, Math.min(c.height - oy, Math.floor(+a.crop.height)));
      const sub = new Uint8ClampedArray(viewW * viewH * 4);
      for (let y = 0; y < viewH; y++) {
        sub.set(base.subarray(((oy + y) * c.width + ox) * 4, ((oy + y) * c.width + ox + viewW) * 4), y * viewW * 4);
      }
      base = sub;
    }

    const scale = a.scale ?? Math.max(1, Math.min(16, Math.ceil(256 / Math.max(viewW, viewH))));
    const outW = viewW * scale, outH = viewH * scale;
    let scaled = scale === 1 ? base : upscaleNearest(base, viewW, viewH, scale);

    if (a.grid) {
      scaled = scaled.slice();
      const maxDim = Math.max(viewW, viewH);
      const step = typeof a.grid === 'number' && a.grid >= 2 ? Math.round(a.grid)
        : maxDim <= 64 ? 8 : maxDim <= 160 ? 16 : maxDim <= 320 ? 32 : maxDim <= 640 ? 64 : 100;
      const blendLine = (px, py, major) => {
        if (px < 0 || py < 0 || px >= outW || py >= outH) return;
        const i = (py * outW + px) * 4, k = major ? 0.45 : 0.22;
        const lum = scaled[i + 3] < 128 ? 200 : (scaled[i] * 0.3 + scaled[i + 1] * 0.59 + scaled[i + 2] * 0.11);
        const g = lum > 140 ? 20 : 235;
        scaled[i] = scaled[i] * (1 - k) + g * k;
        scaled[i + 1] = scaled[i + 1] * (1 - k) + (major ? 140 : g) * k;
        scaled[i + 2] = scaled[i + 2] * (1 - k) + (major ? 255 : g) * k;
        scaled[i + 3] = Math.max(scaled[i + 3], Math.round(255 * k));
      };
      const firstX = Math.ceil(ox / step) * step, firstY = Math.ceil(oy / step) * step;
      for (let gx = firstX; gx < ox + viewW; gx += step) {
        const sx = (gx - ox) * scale, major = gx % (step * 2) === 0;
        for (let py = 0; py < outH; py++) blendLine(sx, py, major);
        if (sx + 24 < outW) stampTinyText(scaled, outW, outH, String(gx), sx + 2, 2, 1);
      }
      for (let gy = firstY; gy < oy + viewH; gy += step) {
        const sy = (gy - oy) * scale, major = gy % (step * 2) === 0;
        for (let px = 0; px < outW; px++) blendLine(px, sy, major);
        if (gy > oy && sy + 10 < outH) stampTinyText(scaled, outW, outH, String(gy), 2, sy + 2, 1);
      }
    }

    if (a.guides) {
      scaled = scaled.slice();
      overlayGuides(scaled, outW, outH, ox, oy, scale, c, this.symmetry);
    }

    const png = encodePNG(outW, outH, scaled);
    const cropNote = a.crop ? ` · crop (${ox},${oy} ${viewW}x${viewH})` : '';
    const gridNote = a.grid ? ' · grid on' : '';
    const guideNote = a.guides ? ' · guides on' : '';
    const onionNote = a.onionSkin ? ' · onionSkin on' : '';
    return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
      { type: 'text', text: `${this.status()}${only ? ` · showing only layer "${only.name}"` : ''}${cropNote}${gridNote}${guideNote}${onionNote} · shown at ${scale}x` }] };
  }

  saveFrames(directory) {
    const { frames, blank } = this.requireAnimation();
    if (typeof directory !== 'string' || !directory) throw new Error('directory is required');
    const out = resolve(directory);
    mkdirSync(dirname(out), { recursive: true });
    const temp = mkdtempSync(join(dirname(out), '.drawing-mcp-'));
    try {
      frames.forEach((frame, i) => {
        const name = `frame-${String(i + 1).padStart(4, '0')}.png`;
        writeFileSync(join(temp, name), encodePNG(blank.width, blank.height, (frame ?? blank).composite()));
      });
      renameSync(temp, out);
    } catch (err) {
      rmSync(temp, { recursive: true, force: true });
      if (err.code === 'ENOTEMPTY' || err.code === 'EEXIST') throw new Error(`Choose a new or empty output directory: ${out}`);
      throw err;
    }
    return text(`Saved ${frames.length} numbered PNGs to ${out}`);
  }

  /** The erase tool: a path, a shape or a whole layer, with an eraser that does not replace the selected brush. */
  erase(a) {
    const c = this.requireCanvas();
    const name = a.eraser ?? 'eraser';
    if (!BRUSHES[name]?.erase) throw new Error(`Unknown eraser "${name}". Choose one of: ${ERASERS.join(', ')}`);
    const brush = makeBrush(name, a);
    const list = a.strokes || (a.points ? [a.points] : null);
    if (!list?.length && !a.shape && !a.all) throw new Error('Pass points or strokes (a path to erase along), shape (an area) or all=true (the whole layer)');
    const baseG = a.shape ? shapeGeometry(a.shape, a, a.polygon ?? a.points) : null;
    const rawList = list ? list.map((s) => s.map((p) => {
      const [x, y, pr] = Array.isArray(p) ? p : [p?.x, p?.y, p?.pressure];
      if (!Number.isFinite(+x) || !Number.isFinite(+y)) throw new Error(`Invalid point ${JSON.stringify(p)}`);
      return pr != null ? [+x, +y, Math.max(0.05, Math.min(1, +pr))] : [+x, +y];
    })) : null;
    const sampledList = rawList ? rawList.map((pts) => {
      if (a.curve === 'quadratic' || a.curve === 'cubic') return bezierPolyline(pts, a.curve);
      if (a.smooth || a.curve === 'catmull') return smoothPolyline(pts, false, typeof a.smooth === 'number' ? a.smooth : 0.5);
      return pts;
    }) : null;
    const xforms = a.symmetry === false ? symmetryTransforms(null, c.width, c.height) : symmetryTransforms(this.symmetry, c.width, c.height);
    const doPaths = !!(sampledList && (!a.shape || a.strokes));
    const allPaths = doPaths ? xforms.flatMap((xf) => sampledList.map((s) => s.map(xf.mapPoint))) : null;
    const allRawPaths = doPaths ? xforms.flatMap((xf) => rawList.map((s) => s.map(xf.mapPoint))) : null;
    const curveMeta = { ...(a.curve && { curve: a.curve }), ...(a.smooth && { smooth: a.smooth }) };
    const li = c.layerIndex(a.layer), before = layerPixels(c.layers[li]);
    c.onLayer(li, () => {
      if (a.all && c.selection) {
        // A selection limits "the whole layer" to the selected area, as every other paint and erase call does.
        const args = { x: 0, y: 0, width: c.width, height: c.height };
        fillShape(c, shapeGeometry('rectangle', args), [0, 0, 0, 0], brush.opacity, true);
        pushLayerOp(c, { type: 'erase', eraser: name, brush: { ...brush }, shape: 'rectangle', args }, li);
        this.recorder.frame(c);
      } else if (a.all) { c.clearLayer(); c.layers[li] = { ...c.layers[li], ops: [] }; this.recorder.frame(c); }
      if (baseG) {
        xforms.forEach((xf, xi) => {
          const mapped = xi === 0 ? { shape: a.shape, args: shapeOpArgs(a.shape, a, baseG), g: baseG } : mapShapeForSymmetry(a.shape, a, baseG, xf);
          fillShape(c, mapped.g, [0, 0, 0, 0], brush.opacity, true);
          this.recorder.frame(c);
          pushLayerOp(c, { type: 'erase', eraser: name, brush: { ...brush }, shape: mapped.shape, args: mapped.args }, li);
        });
      }
      if (allPaths) {
        const seeds = allPaths.map(() => ++c.strokeCount);
        allPaths.forEach((s, k) => { c.stroke(s, brush, [0, 0, 0, 255], seeds[k]); this.recorder.frame(c); });
        pushLayerOp(c, { type: 'erase', eraser: name, brush: { ...brush }, strokes: allPaths, rawStrokes: allRawPaths, seeds, ...curveMeta }, li);
      }
    });
    const after = c.layers[li].data;
    let n = 0;
    for (let i = 0; i < after.length; i += 4) if (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2] || after[i + 3] !== before[i + 3]) n++;
    const layer = c.layers[li], what = a.all ? (c.selection ? 'the selected area' : 'the whole layer') : [baseG && a.shape, allPaths && `${allPaths.length} path(s)`].filter(Boolean).join(' and ');
    this.log(`erase ${what} on layer ${li} with ${name}: ${n} px changed`);
    const back = layer.paper ? `the background color rgba(${layer.paper.join(', ')})` : 'transparent';
    if (!n) {
      return text(`Nothing changed on layer "${layer.name}": that spot is already ${back}. If the paint is on another layer, pass layer. Layers (top first):\n${this.layersText()}`);
    }
    return text(`Erased ${n} pixel(s) of ${what} on layer "${layer.name}" with ${name}; they are now ${back}. Still selected: ${this.brushName} and rgba(${this.color.join(', ')}).`);
  }
}

function shapeOpArgs(shape, a, g) {
  if (shape === 'ellipse') return { cx: +a.cx, cy: +a.cy, rx: +a.rx, ry: +a.ry, ...(a.angle && { angle: +a.angle }) };
  if (shape === 'rectangle') return { x: +a.x, y: +a.y, width: +a.width, height: +a.height, ...(a.angle && { angle: +a.angle }) };
  if (shape === 'rounded_rectangle') return { x: +a.x, y: +a.y, width: +a.width, height: +a.height, ...(a.radius != null && { radius: +a.radius }), ...(a.angle && { angle: +a.angle }) };
  if (shape === 'arc') return { cx: +a.cx, cy: +a.cy, rx: +a.rx, ry: +(a.ry ?? a.rx), startAngle: +(a.startAngle ?? 0), endAngle: +(a.endAngle ?? 180), ...(a.close != null && { close: a.close }), ...(a.angle && { angle: +a.angle }) };
  const rawPts = a.smooth && Array.isArray(a.points || a.polygon) ? (a.points || a.polygon).map((p) => (Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y])) : null;
  return { points: g.polygon.map(([x, y]) => [+x, +y]), ...(a.smooth && rawPts && { smooth: a.smooth, rawPoints: rawPts }) };
}

/** Transform a shape's args and geometry through a symmetry descriptor (keeping native ellipse/rect/polygon types for SVG). */
function mapShapeForSymmetry(shape, a, baseG, xf) {
  const rad = ((a.angle || 0) * Math.PI) / 180;
  const mappedAngle = (cx, cy) => {
    const c2 = xf.mapPoint([cx, cy]), u2 = xf.mapPoint([cx + Math.cos(rad), cy + Math.sin(rad)]);
    return +((Math.atan2(u2[1] - c2[1], u2[0] - c2[0]) * 180) / Math.PI).toFixed(2);
  };
  if (shape === 'ellipse') {
    const [ncx, ncy] = xf.mapPoint([+a.cx, +a.cy]);
    const angle = mappedAngle(+a.cx, +a.cy);
    const args = { cx: ncx, cy: ncy, rx: +a.rx, ry: +a.ry, ...(angle && { angle }) };
    return { shape: 'ellipse', args, g: shapeGeometry('ellipse', args) };
  }
  if (shape === 'rectangle' || shape === 'rounded_rectangle') {
    const cx = +a.x + +a.width / 2, cy = +a.y + +a.height / 2;
    const [ncx, ncy] = xf.mapPoint([cx, cy]);
    const angle = mappedAngle(cx, cy);
    const args = { x: ncx - +a.width / 2, y: ncy - +a.height / 2, width: +a.width, height: +a.height, ...(a.radius != null && { radius: +a.radius }), ...(angle && { angle }) };
    return { shape, args, g: shapeGeometry(shape, args) };
  }
  if (shape === 'arc' && !xf.reflect) {
    const [ncx, ncy] = xf.mapPoint([+a.cx, +a.cy]);
    const angle = +((+(a.angle || 0) + xf.rotateDeg).toFixed(2));
    const args = { cx: ncx, cy: ncy, rx: +a.rx, ry: +(a.ry ?? a.rx), startAngle: +(a.startAngle ?? 0), endAngle: +(a.endAngle ?? 180), ...(a.close != null && { close: a.close }), ...(angle && { angle }) };
    return { shape: 'arc', args, g: shapeGeometry('arc', args) };
  }
  const poly = baseG.polygon.map(xf.mapPoint);
  const outline = baseG.outline.map(xf.mapPoint);
  const rawPts = a.smooth && Array.isArray(a.points || a.polygon) ? (a.points || a.polygon).map((p) => xf.mapPoint(Array.isArray(p) ? [+p[0], +p[1]] : [+p.x, +p.y])) : null;
  return {
    shape: 'polygon',
    args: { points: poly, ...(a.smooth && rawPts && { smooth: a.smooth, rawPoints: rawPts }) },
    g: { polygon: poly, outline, ...(baseG.openOutline && { openOutline: true }) },
  };
}

/** Non-destructively draw active symmetry guide lines and selection border onto a scaled view_canvas PNG buffer. */
function overlayGuides(px, outW, outH, ox, oy, scale, c, sym) {
  const put = (x, y, col, k = 0.85) => {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= outW || iy >= outH) return;
    const i = (iy * outW + ix) * 4;
    px[i] = px[i] * (1 - k) + col[0] * k;
    px[i + 1] = px[i + 1] * (1 - k) + col[1] * k;
    px[i + 2] = px[i + 2] * (1 - k) + col[2] * k;
    px[i + 3] = Math.max(px[i + 3], Math.round(255 * k));
  };
  const drawDashedRay = (cx, cy, rad, col) => {
    const diag = Math.hypot(c.width, c.height);
    const dx = Math.cos(rad), dy = Math.sin(rad);
    const steps = Math.ceil(diag * scale * 2);
    for (let s = -steps; s <= steps; s++) {
      if (((s >> 2) & 1) === 1) continue;
      const sx = ((cx + (dx * s) / scale) - ox) * scale;
      const sy = ((cy + (dy * s) / scale) - oy) * scale;
      put(sx, sy, col, 0.8);
    }
  };
  if (sym && sym.mode !== 'off') {
    const cx = sym.cx ?? c.width / 2, cy = sym.cy ?? c.height / 2;
    const baseRad = ((sym.angle || 0) * Math.PI) / 180;
    const col = [255, 64, 160];
    if (sym.mode === 'vertical' || sym.mode === 'quadrant') drawDashedRay(cx, cy, baseRad + Math.PI / 2, col);
    if (sym.mode === 'horizontal' || sym.mode === 'quadrant') drawDashedRay(cx, cy, baseRad, col);
    if (sym.mode === 'radial') {
      const slices = sym.slices || 6;
      for (let k = 0; k < slices; k++) drawDashedRay(cx, cy, baseRad + (k * Math.PI) / slices, col);
    }
    const scx = (cx - ox) * scale, scy = (cy - oy) * scale;
    for (let d = -4; d <= 4; d++) { put(scx + d, scy, [255, 255, 255], 0.95); put(scx, scy + d, [255, 255, 255], 0.95); }
  }
  if (c.selection) {
    const sel = c.selection, W = c.width, H = c.height;
    for (let y = 0; y < outH; y++) {
      const cy = oy + Math.floor(y / scale);
      if (cy < 0 || cy >= H) continue;
      for (let x = 0; x < outW; x++) {
        const cx = ox + Math.floor(x / scale);
        if (cx < 0 || cx >= W) continue;
        const v = sel[cy * W + cx] > 0.5;
        if (!v) continue;
        const edge = (cx === 0 || sel[cy * W + cx - 1] <= 0.5) || (cx === W - 1 || sel[cy * W + cx + 1] <= 0.5) ||
          (cy === 0 || sel[(cy - 1) * W + cx] <= 0.5) || (cy === H - 1 || sel[(cy + 1) * W + cx] <= 0.5);
        if (edge) {
          const ant = (((x + y) >> 2) & 1) === 0;
          put(x, y, ant ? [255, 255, 255] : [10, 132, 255], 0.95);
        }
      }
    }
  }
}

function easeValue(easing, t) {
  const u = Math.max(0, Math.min(1, t));
  if (easing === 'ease_in') return u * u;
  if (easing === 'ease_out') return 1 - (1 - u) * (1 - u);
  if (easing === 'ease_in_out') return u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
  if (easing === 'ping_pong') return 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
  if (easing === 'sine') return Math.sin(u * Math.PI * 2);
  return u;
}

function upscaleNearest(data, w, h, scale) {
  const W = w * scale, out = new Uint8ClampedArray(W * h * scale * 4);
  for (let y = 0; y < h * scale; y++) {
    for (let x = 0; x < W; x++) {
      const s = (((y / scale) | 0) * w + ((x / scale) | 0)) * 4;
      out.set(data.subarray(s, s + 4), (y * W + x) * 4);
    }
  }
  return out;
}

/** Brush sizes are pixels and the defaults suit ~256px: on a big canvas, tell the agent how much to scale them. */
export function bigHint(width, height) {
  const k = Math.round(Math.max(width, height) / 256);
  return k >= 2 ? ` This canvas is big: brush defaults are sized for about 256px, so pass size about ${k}x the default (pen ${3 * k}, brush ${10 * k}) and use broad shapes and many strokes for detail.` : '';
}

/** A brush from the table with the caller's overrides. */
function makeBrush(name, { size, opacity, hardness, angle, taper, pressureOpacity } = {}) {
  const base = BRUSHES[name];
  if (!base) throw new Error(`Unknown brush "${name}". Choose one of: ${Object.keys(BRUSHES).join(', ')}`);
  return { ...base, ...(size != null && { size: +size }), ...(opacity != null && { opacity: +opacity }), ...(hardness != null && { hardness: +hardness }),
    ...(angle != null && { angle: +angle }), ...(taper != null && { taper: +taper }), ...(pressureOpacity != null && { pressureOpacity }) };
}

function compactPts(pts) {
  if (pts.length <= 12) return pts.map(([x, y]) => [Math.round(x), Math.round(y)]);
  const step = (pts.length - 1) / 7;
  return Array.from({ length: 8 }, (_, i) => { const [x, y] = pts[Math.round(i * step)]; return [Math.round(x), Math.round(y)]; });
}

function compactOp(op) {
  if (op.type === 'stroke') {
    return { type: 'stroke', brush: op.brushName, size: op.brush.size, opacity: op.brush.opacity, color: op.color, strokes: op.strokes.map(compactPts) };
  }
  if (op.type === 'shape') {
    const args = op.shape === 'polygon' ? { points: compactPts(op.args.points) } : op.args;
    return { type: 'shape', shape: op.shape, ...args, fill: op.fill, outline: op.outline, brush: op.brushName, color: op.color };
  }
  if (op.type === 'fill') return { type: 'fill', x: op.x, y: op.y, tolerance: op.tolerance, color: op.color };
  if (op.type === 'erase') return { type: 'erase', eraser: op.eraser, size: op.brush.size, ...(op.shape && { shape: op.shape }), ...(op.strokes && { strokes: op.strokes.map(compactPts) }) };
  return op;
}

function summarizeLayerOps(layer, fromFrame) {
  const ops = layer.ops || [];
  if (!ops.length) return `  - "${layer.name}" (was empty on frame ${fromFrame})`;
  const preview = ops.slice(0, 6).map((o, i) => {
    const c = compactOp(o);
    if (c.type === 'stroke') return `[${i}] ${c.brush} size=${c.size} rgba(${c.color.join(',')}) ${c.strokes.length} stroke(s) e.g. ${JSON.stringify(c.strokes[0])}`;
    if (c.type === 'shape') return `[${i}] ${c.shape} rgba(${c.color.join(',')}) ${JSON.stringify(o.args).slice(0, 80)}`;
    return `[${i}] ${c.type}`;
  }).join('; ');
  return `  - "${layer.name}" (${ops.length} op${ops.length === 1 ? '' : 's'} on frame ${fromFrame}): ${preview}${ops.length > 6 ? ' ...' : ''}`;
}

function fillShape(c, g, color, opacity, erase) {
  if (typeof c.fillShapeGeometry === 'function') return c.fillShapeGeometry(g, color, opacity, erase);
  if (g.ellipse) c.fillEllipse(...g.ellipse, color, opacity, erase);
  else c.fillPolygon(g.polygon, color, opacity, erase);
}

function localShapeGeometry(shape, a, poly) {
  if (shape === 'ellipse') {
    const { cx, cy, rx, ry } = a;
    if ([cx, cy, rx, ry].some((v) => !Number.isFinite(+v))) throw new Error('ellipse needs cx, cy, rx, ry');
    const n = Math.max(24, Math.ceil(Math.PI * (+rx + +ry) / 2));
    return { ellipse: [+cx, +cy, +rx, +ry], polygon: Array.from({ length: n }, (_, i) => [+cx + +rx * Math.cos((i / n) * 2 * Math.PI), +cy + +ry * Math.sin((i / n) * 2 * Math.PI)]),
      outline: Array.from({ length: n + 1 }, (_, i) => [+cx + +rx * Math.cos((i / n) * 2 * Math.PI), +cy + +ry * Math.sin((i / n) * 2 * Math.PI)]) };
  }
  if (shape === 'rectangle') {
    const { x, y, width: w, height: h } = a;
    if ([x, y, w, h].some((v) => !Number.isFinite(+v))) throw new Error('rectangle needs x, y, width, height');
    poly = [[+x, +y], [+x + +w, +y], [+x + +w, +y + +h], [+x, +y + +h]];
  } else if (shape !== 'polygon') throw new Error('shape must be rectangle, ellipse or polygon');
  if (!Array.isArray(poly) || poly.length < 3) throw new Error('polygon needs at least 3 points');
  return { polygon: poly, outline: [...poly, poly[0]] };
}

const shapeGeometry = canvasMod.shapeGeometry || localShapeGeometry;

function pushLayerOp(c, op, li = c.active) {
  if (typeof c.pushOp === 'function') return c.pushOp(op, li);
  const l = c.layers[li];
  c.layers[li] = { ...l, ops: [...(l.ops || []), op] };
}

function getLayerBounds(c, li = c.active, l = c.layers[li]) {
  if (typeof c.layerBounds === 'function') return c.layerBounds(li, l);
  const d = layerPixels(l), p = l.paper;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0, o = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++, o += 4) {
      const painted = p ? (d[o] !== p[0] || d[o + 1] !== p[1] || d[o + 2] !== p[2] || d[o + 3] !== p[3]) : d[o + 3] > 0;
      if (painted) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function runTransformLayer(c, li, u = {}, srcLayer = c.layers[li]) {
  if (typeof c.transformLayer === 'function') return c.transformLayer(li, u, srcLayer);
  const { dx = 0, dy = 0, scaleX = 1, scaleY = 1, rotate = 0, anchor, wrap = false, opacity } = u;
  const dst = c.layers[li];
  const bounds = getLayerBounds(c, li, srcLayer);
  const [ax, ay] = Array.isArray(anchor) && anchor.length === 2 ? [+anchor[0], +anchor[1]]
    : bounds ? [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2] : [c.width / 2, c.height / 2];
  const rad = (+rotate * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const src = layerPixels(srcLayer), W = c.width, H = c.height;
  const out = new Uint8ClampedArray(W * H * 4);
  const invSx = scaleX ? 1 / scaleX : 0, invSy = scaleY ? 1 / scaleY : 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ux = x - dx - ax, uy = y - dy - ay;
      let sx = ax + (ux * cos + uy * sin) * invSx;
      let sy = ay + (-ux * sin + uy * cos) * invSy;
      if (wrap) {
        sx = ((Math.round(sx) % W) + W) % W;
        sy = ((Math.round(sy) % H) + H) % H;
      } else {
        sx = Math.round(sx); sy = Math.round(sy);
        if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
      }
      const si = (sy * W + sx) * 4, di = (y * W + x) * 4;
      out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
    }
  }
  c.layers[li] = { ...dst, ...(opacity != null && { opacity: Math.max(0, Math.min(1, +opacity)) }), data: out, ops: [] };
}
