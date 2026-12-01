<div align="center">

# 🎨 drawing-mcp

### Give your agents a canvas and a brush.

<!-- hard:start -->
<img src="examples/hard/hero.gif" width="560" alt="Nine 1024x1024 illustrations painted stroke by stroke by an AI agent">

<sub>Nine 1024×1024 pictures, each painted stroke by stroke by an agent through <code>drawing-mcp</code> · <a href="examples/hard/timelapse.gif">see the prompts</a></sub>
<!-- hard:end -->

Layers, pressure, a palette and undo — the same tools people draw with.<br>
Watch it paint stroke by stroke, then export PNG, SVG, sprite sheets, stickers or video.

[![License: MIT](https://img.shields.io/badge/License-MIT-2563eb.svg?style=flat-square)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%E2%89%A5%2018-16a34a?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0d9488?style=flat-square)](package.json)
[![MCP Tools](https://img.shields.io/badge/MCP-46%20Tools-7c3aed?style=flat-square)](#tools)
[![Brushes](https://img.shields.io/badge/Brushes-25-ea580c?style=flat-square)](#brushes)

**Works with** Claude · Codex · Antigravity · Grok · Muse · OpenClaw · Hermes — and any MCP client

[Quick Start](#quick-start) · [Showcase](#showcase) · [Why drawing-mcp?](#why-drawing-mcp) · [How It Works](#how-it-works) · [Brushes](#brushes) · [Tools](#tools) · [Benchmark](#benchmark-watch-an-agent-paint) · [License](#license)

</div>

---

## Why drawing-mcp?

When people draw, they don't get the picture in one go. They sketch, block in color, add detail on a new layer, step back, and fix what looks off. `drawing-mcp` started from a simple idea: **let an agent use a drawing app the way a person does.** Every brush stroke is a tool call you can watch, point at, and undo — so the finished piece comes with editable layers and a replayable history, not just pixels.

| | |
|---|---|
| **🖌️ Real Studio Brushes &amp; Pressure** | 25 painterly brushes (`ink`, `oil`, `watercolor`, `charcoal`, `neon`, `smudge`…) with `[x, y, pressure]` curves and symmetry guides. Shapes are painted by hand, not stamped. |
| **👀 Live Preview &amp; Visual Feedback** | Every stroke streams live to a browser canvas over SSE. Click a spot or drag a box to leave feedback; the agent fixes it and returns before/after crops. |
| **📐 Pure Vector SVG &amp; Global Text** | Export layered, zero-raster scalable SVGs (`save_svg`, live `/canvas.svg`) and render typography in **any script** — Latin, CJK, Arabic/RTL, Hindi, Thai, Cyrillic, Greek &amp; Emoji. |
| **👾 Pixel Art, Dithering &amp; Sprite Sheets** | Ordered Bayer dithering (`bayer2`/`bayer4`/`bayer8`), 28 hue-shifted pixel ramps (`fire`, `ice`, `arcane`, `gameboy`…), crisp 1px outlines, `remapPalette` recoloring, hit-stop `durationMs`, and Aseprite JSON sprite sheets (`save_spritesheet`). |
| **🎬 Frame Animation &amp; 2K Video** | Build multi-layer animations with `tween_frames`, onion skinning, and `allFrames` effects. Export transparent WebP/APNG stickers, looping GIFs, or 2K H.264 MP4 shorts. |
| **⚡ Zero Runtime Dependencies** | Plain ES modules on Node ≥ 18 with pure-JS PNG, APNG, GIF &amp; SVG encoders. Only optional `ffmpeg` (MP4) and `img2webp` (WebP). |
| **🔌 Works With Any MCP Client** | Plug into Claude, Codex, Antigravity, Grok, Muse, OpenClaw, Hermes, Cursor, or any other Model Context Protocol host. |

---

## Quick start

```bash
git clone https://github.com/gogoymh/drawing-mcp.git
```

### Claude Code · Codex

```bash
claude mcp add drawing -- node /path/to/drawing-mcp/src/server.js
codex mcp add drawing -- node /path/to/drawing-mcp/src/server.js
```

### Antigravity · Grok · Muse · OpenClaw · Hermes · any MCP client

Add the server to the agent's MCP config:

```json
{
  "mcpServers": {
    "drawing": {
      "command": "node",
      "args": ["/path/to/drawing-mcp/src/server.js"]
    }
  }
}
```

> [!TIP]
> **Try your first prompt:**
> *"Paint a cozy red fox asleep in fresh snow under a pine tree at dusk, and save it as both PNG and SVG."*
>
> The built-in `draw` prompt guides the agent through layers, lighting, self-critique with `view_canvas`, and export.

---

## Showcase

Every artwork below was **painted directly by an agent through `drawing-mcp` tool calls** — no scripts, no image-gen models, no post-processing.

### 1. Scalable Vector SVG &amp; Global Unicode Typography

> [!TIP]
> **Prompts used**
> - **Moonlit Botanical Moth (`save_svg`):** *"Paint a symmetrical glowing golden luna moth hovering above a blooming pink lotus flower under a crescent moon and stars, Art Nouveau botanical style — export as pure layered vector SVG."*
> - **Draw in Every Language (`draw_text`):** *"Design a gallery-quality Global Art Studio poster with a painterly aurora backdrop and crisp multilingual typography across Latin diacritics, Korean, Japanese, Chinese, Arabic (RTL), Hindi, Thai, Cyrillic, Greek & Emoji."*

<!-- showcase:start -->
| Native Vector SVG (`save_svg`) | Global Unicode Typography (`draw_text`) |
|:---:|:---:|
| <a href="examples/showcase/vector-studio.svg"><img src="examples/showcase/vector-studio.png" width="340" alt="Symmetrical golden luna moth over a blooming lotus exported as pure vector SVG"></a><br>**Moonlit Botanical Moth** · 16 layers · 138 vector paths · 24 gradients · 0 raster<br><a href="examples/showcase/vector-studio.svg">vector-studio.svg</a> · <a href="examples/showcase/vector-studio.png">png</a> | <a href="examples/showcase/global-typography.svg"><img src="examples/showcase/global-typography.png" width="440" alt="Global multilingual art studio poster with Latin, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek and Emoji"></a><br>**Draw in Every Language** · Latin, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek &amp; Emoji<br><a href="examples/showcase/global-typography.svg">global-typography.svg</a> · <a href="examples/showcase/global-typography.png">png</a> |
<!-- showcase:end -->

### 2. Animated Stickers (`360×360` Transparent WebP &amp; APNG)

> [!TIP]
> **Prompts used**
> - **Yay!:** *"Paint a fluffy, expressive hand-drawn watercolor & ink Red Fox cub cheering joyfully — organic variable-pressure brush strokes, no geometric circles, seamless 24-frame loop at 12 fps with a crisp white sticker halo."*
> - **Love!:** *"Paint a fluffy, expressive hand-drawn watercolor & ink Red Fox cub hugging a hand-painted glowing heart — organic brush strokes, seamless 24-frame loop with a crisp white sticker halo."*
> - **Sleepy Zzz:** *"Paint a fluffy hand-drawn watercolor & ink Red Fox cub curled up asleep on a cozy leaf cushion with a breathing sleep bubble and floating Zzz — seamless 24-frame loop with a white sticker halo."*

<!-- emoticon:start -->
| | | |
|:---:|:---:|:---:|
| <img src="examples/emoticon/01-cheer.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub cheering joyfully"><br>**Yay!** · <a href="examples/emoticon/01-cheer.webp">webp</a> · <a href="examples/emoticon/01-cheer.png">apng</a> | <img src="examples/emoticon/02-heart.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub hugging a pulsing heart"><br>**Love!** · <a href="examples/emoticon/02-heart.webp">webp</a> · <a href="examples/emoticon/02-heart.png">apng</a> | <img src="examples/emoticon/03-sleepy.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub sleeping cozily with a sleep bubble"><br>**Sleepy Zzz** · <a href="examples/emoticon/03-sleepy.webp">webp</a> · <a href="examples/emoticon/03-sleepy.png">apng</a> |

<p align="center">360×360 · transparent RGBA · WebP (≤ 650 KB) &amp; APNG · 24 frames · 12 fps · 2 s · ready for Telegram, LINE, Discord, WhatsApp &amp; KakaoTalk</p>
<!-- emoticon:end -->

### 3. Animated Short (`2K` Vertical Video · 9:16 MP4)

> [!TIP]
> **Prompt used**
> *"Paint a 100% hand-painted 2K vertical looping animation: glowing paper sky lanterns and fireflies drifting upward over a moonlit mountain lake with a hand-painted wooden boat gently rocking on shimmering water — Miyazaki / Procreate painterly night illustration style, 120 frames at 24 fps, seamless 5-second loop."*

<!-- reel:start -->
<p align="center"><a href="examples/reel/reel.mp4"><img src="examples/reel/preview.gif" width="270" alt="Floating paper sky lanterns and fireflies drifting over a moonlit mountain lake with a wooden boat"></a></p>
<p align="center"><a href="examples/reel/reel.mp4"><b>Watch full 2K MP4 (reel.mp4)</b></a> · 1440×2560 (9:16) · H.264 · 24 fps · 120 frames · 5 s · ready for YouTube Shorts, Instagram Reels &amp; TikTok</p>
<!-- reel:end -->

### 4. Anime Illustration Timelapse (`800×1000` · `save_timelapse`)

> [!TIP]
> **Same prompt, two models.** Both agents got only *"Try drawing something in Japanese anime style."* and painted through `drawing-mcp`.

<!-- anime:start -->
<table align="center">
<tr>
<th align="center">Gemini 4 Neon · Antigravity</th>
<th align="center">Claude Opus 5.5 · Claude Code</th>
</tr>
<tr>
<td align="center"><a href="examples/showcase/anime-sakura-sunset.png"><img src="examples/showcase/anime-sakura-sunset-timelapse.gif" width="360" alt="Timelapse of a Japanese anime golden-hour portrait with sakura blossoms painted stroke by stroke"></a></td>
<td align="center"><a href="examples/showcase/anime-festival-night-opus.png"><img src="examples/showcase/anime-festival-night-opus-timelapse.gif" width="360" alt="Timelapse of a Japanese anime girl in a yukata at a summer night festival with fireworks and paper lanterns, painted stroke by stroke"></a></td>
</tr>
<tr>
<td align="center"><sub>25 layers · 307 steps · <a href="examples/showcase/anime-sakura-sunset-timelapse.gif">gif</a> · <a href="examples/showcase/anime-sakura-sunset.png">png</a></sub></td>
<td align="center"><sub>15 layers · 200 steps · <a href="examples/showcase/anime-festival-night-opus-timelapse.gif">gif</a> · <a href="examples/showcase/anime-festival-night-opus.png">png</a></sub></td>
</tr>
</table>
<!-- anime:end -->

### 5. Pixel Art VFX, Sprite Sheets &amp; Palette Recoloring (`save_spritesheet`)

> [!TIP]
> **Prompts used**
> - **Elemental Sword Slash VFX (`save_spritesheet` + `remapPalette`):** *"Paint a 64×64 8-frame pixel-art sword slash VFX using the `fire` color ramp, `bayer4` radial glow, a 4-way crisp 1px outline, and a 190 ms impact hit-stop — export a 4×2 sprite sheet + Aseprite JSON atlas, then recolor all frames into `ice` and `arcane` variants."*
> - **Bayer Dithering &amp; Color Ramps (`draw_gradient` + `manage_palette`):** *"Design a pixel studio reference card comparing `bayer2`, `bayer4` & `bayer8` ordered dithering, preset & auto hue-shifted color ramps, and 4-way vs 8-way crisp pixel outlines."*

<!-- pixel:start -->
| Fire Slash (`fire` ramp) | Ice Recolor (`remapPalette: "ice"`) | Arcane Recolor (`remapPalette: "arcane"`) |
|:---:|:---:|:---:|
| <img src="examples/pixel/slash-fire.gif" width="220" alt="Pixel-art fiery crescent sword slash VFX with Bayer dithering and hit-stop timing"><br>**Fire Slash** · 8 frames · 190 ms hit-stop · <a href="examples/pixel/slash-fire.gif">gif</a> | <img src="examples/pixel/slash-ice.gif" width="220" alt="Pixel-art frost sword slash VFX recolored across all frames with remapPalette ice and bayer4 dithering"><br>**Ice Variant** · 1-call `allFrames` remap · <a href="examples/pixel/slash-ice.gif">gif</a> | <img src="examples/pixel/slash-arcane.gif" width="220" alt="Pixel-art arcane sword slash VFX recolored across all frames with remapPalette arcane and bayer4 dithering"><br>**Arcane Variant** · 1-call `allFrames` remap · <a href="examples/pixel/slash-arcane.gif">gif</a> |

| Packed Sprite Sheet + Aseprite JSON (`save_spritesheet`) | Bayer Dithering, Hue-Shifted Ramps &amp; Crisp Outlines |
|:---:|:---:|
| <a href="examples/pixel/slash-fire-sheet.png"><img src="examples/pixel/slash-fire-sheet.png" width="380" alt="8-frame 4x2 nearest-neighbor pixel-art sword slash sprite sheet"></a><br>**4×2 Nearest-Neighbor Sprite Sheet** · `frameTags` (`windup`, `impact`, `dissipate`) · `pivot`<br><a href="examples/pixel/slash-fire-sheet.png">slash-fire-sheet.png</a> · <a href="examples/pixel/slash-fire-sheet.json">slash-fire-sheet.json</a> | <a href="examples/pixel/dither-ramps.png"><img src="examples/pixel/dither-ramps.png" width="380" alt="Pixel studio reference showing bayer2, bayer4, bayer8 dithering, hue-shifted color ramps, and 4-way vs 8-way crisp outlines"></a><br>**Pixel Studio Kit** · `bayer2` / `bayer4` / `bayer8` · 28 ramps + auto hue-shift · `crisp` 4w/8w<br><a href="examples/pixel/dither-ramps.png">dither-ramps.png</a> |

<p align="center">64×64 native pixel art upscaled with integer <code>nearest</code> · ready for Godot, Unity, Phaser, GameMaker &amp; PixiJS</p>
<!-- pixel:end -->

### 6. `256×256` Quick Gallery

<!-- examples:start -->
<p align="center"><img src="examples/timelapse.gif" alt="Timelapse of 9 256x256 drawings, each painted stroke by stroke by an agent"></p>
<!-- examples:end -->

<p align="center"><sub>Rebuild galleries with <code>node bench/run.js --agent claude --judge claude</code> then <code>node bench/examples.js bench/results/&lt;run&gt;</code>.</sub></p>

---

## How it works

```mermaid
flowchart LR
    U["You (Prompt)"] --> A["AI Agent"]
    A -- "MCP tools (stroke, layers, symmetry, tween)" --> S["drawing-mcp Studio"]
    S -- "Live SSE updates + /canvas.svg" --> P["Browser Live Preview"]
    P -- "Click / drag box comments" --> F["get_feedback / resolve_feedback"]
    F --> A
    S -- "PNG · SVG · Sprite Sheet · WebP · GIF · MP4" --> O["Finished Artwork"]
```

1. **Set the stage.** `new_canvas` never stops to ask: leave out the size and it opens a 512×512 canvas.
2. **Watch live.** `new_canvas` returns a local browser URL (`http://127.0.0.1:<port>/`) showing every stroke over SSE, the layer stack, active brush, and live `/canvas.svg`.
3. **Paint in layers.** Background, rough forms, details, and lighting — with 25 brushes, pressure curves, symmetry guides, alpha lock, clipping masks, and 17 blend modes.
4. **Critique &amp; refine.** `view_canvas` returns a PNG (with optional `crop`, `grid`, `guides`, `onionSkin`, or `sheet`) so the agent inspects its own work and refines with `erase`, `adjust_layer`, `undo` / `redo`.
5. **Point &amp; collaborate.** Click a spot or drag a box on the live preview to leave a comment. The agent reads it with `get_feedback`, fixes it, and resolves it with `resolve_feedback` — complete with before/after crops and a **Reopen** flow.
6. **Export anywhere.** `save_canvas` (PNG), `save_svg` (layered scalable SVG), `save_spritesheet` (PNG + Aseprite JSON atlas), `save_animation` (WebP / APNG / GIF), `save_video` (H.264 MP4), or `save_timelapse` (GIF).

### Live preview &amp; environment variables

| Variable | Effect |
|---|---|
| `DRAWING_MCP_PREVIEW=0` | Disable the local live preview server |
| `DRAWING_MCP_PREVIEW_PORT=4777` | Pin the preview port (default: automatic free port) |
| `DRAWING_MCP_RECORD=/some/dir` | Record every drawing step to `/some/dir/frames/` as numbered PNGs |
| `DRAWING_MCP_FFMPEG=/path/to/ffmpeg` | Custom `ffmpeg` binary for `save_video` (default: `ffmpeg` on `PATH`) |
| `DRAWING_MCP_IMG2WEBP=/path/to/img2webp` | Custom `img2webp` binary for `.webp` in `save_animation` (default: `img2webp` on `PATH`) |
| `DRAWING_MCP_RSVG=/path/to/rsvg-convert` | Optional `rsvg-convert` (Pango/HarfBuzz) path for Unicode `draw_text` on Linux |
| `DRAWING_MCP_TEXT_ENGINE=vector` | Force pure-JS fallback vector text instead of OS native text shaping |

---

## Brushes

25 expressive brushes across five families — all supporting inline `size`, `opacity`, `hardness`, `taper`, `pressureOpacity`, nib `angle`, and per-point `[x, y, pressure]` sensitivity.

<!-- brushes:start -->
**Lines**

| Sample | Brush | Feel |
|---|---|---|
| <img src="assets/brush-pencil.png" width="200" alt="pencil brush sample"> | `pencil` | Hard 1px line without anti-aliasing. Outlines and sketches. |
| <img src="assets/brush-pixel.png" width="200" alt="pixel brush sample"> | `pixel` | Square, aliased tip that fills whole pixels. Pixel art. |
| <img src="assets/brush-pen.png" width="200" alt="pen brush sample"> | `pen` | Crisp anti-aliased ink line. |
| <img src="assets/brush-ink.png" width="200" alt="ink brush sample"> | `ink` | Ink brush that swells in the middle and thins to points at both ends. Hair, leaves, expressive lines. |
| <img src="assets/brush-calligraphy.png" width="200" alt="calligraphy brush sample"> | `calligraphy` | Flat nib at an angle: thick and thin strokes by direction. Lettering, elegant lines. |
| <img src="assets/brush-dashed.png" width="200" alt="dashed brush sample"> | `dashed` | Dashed line. Seams, paths, cut lines, motion. |
| <img src="assets/brush-dotted.png" width="200" alt="dotted brush sample"> | `dotted` | Row of round dots. Stitches, bead strings, trails. |

**Paint**

| Sample | Brush | Feel |
|---|---|---|
| <img src="assets/brush-marker.png" width="200" alt="marker brush sample"> | `marker` | Wide translucent stroke. Overlap within one stroke does not darken. |
| <img src="assets/brush-highlighter.png" width="200" alt="highlighter brush sample"> | `highlighter` | Chisel tip, very translucent. Glazes and color washes. |
| <img src="assets/brush-brush.png" width="200" alt="brush brush sample"> | `brush` | Soft-edged paint brush. |
| <img src="assets/brush-oil.png" width="200" alt="oil brush sample"> | `oil` | Thick paint with visible bristle streaks. Fur, wood, grass, painterly texture. |
| <img src="assets/brush-dry_brush.png" width="200" alt="dry_brush brush sample"> | `dry_brush` | Bristles that run out of paint and break up toward the end. Bark, rough stone, weathered surfaces. |
| <img src="assets/brush-watercolor.png" width="200" alt="watercolor brush sample"> | `watercolor` | Soft wash with a darker drying rim. Layer it for depth. |
| <img src="assets/brush-crayon.png" width="200" alt="crayon brush sample"> | `crayon` | Waxy stroke that skips over paper grain. |
| <img src="assets/brush-charcoal.png" width="200" alt="charcoal brush sample"> | `charcoal` | Dark, smudgy, heavily textured. Shading and drama. |

**Effects**

| Sample | Brush | Feel |
|---|---|---|
| <img src="assets/brush-airbrush.png" width="200" alt="airbrush brush sample"> | `airbrush` | Speckled soft spray for shading and gradients. |
| <img src="assets/brush-splatter.png" width="200" alt="splatter brush sample"> | `splatter` | Paint droplets flung around the path. Splashes, dirt, rain, texture. |
| <img src="assets/brush-sparkle.png" width="200" alt="sparkle brush sample"> | `sparkle` | Four-pointed stars along the path. Glints, stars, magic. |
| <img src="assets/brush-neon.png" width="200" alt="neon brush sample"> | `neon` | Bright white-hot core with a colored glow around it. Lights, signs, lasers. Best on dark backgrounds. |
| <img src="assets/brush-rainbow.png" width="200" alt="rainbow brush sample"> | `rainbow` | Six color bands side by side, red to purple. Ignores the selected color. |

**Blend**

| Sample | Brush | Feel |
|---|---|---|
| <img src="assets/brush-smudge.png" width="200" alt="smudge brush sample"> | `smudge` | Drags the paint already on the layer along the stroke. Soften edges, blend colors, smoke. |
| <img src="assets/brush-blur.png" width="200" alt="blur brush sample"> | `blur` | Blurs the paint under the stroke. Soft shadows, depth of field, smooth gradients. |

**Erasers**

| Sample | Brush | Feel |
|---|---|---|
| <img src="assets/brush-eraser.png" width="200" alt="eraser brush sample"> | `eraser` | Removes paint: transparent on upper layers, the background color on the background layer. With fill it clears an area. |
| <img src="assets/brush-soft_eraser.png" width="200" alt="soft_eraser brush sample"> | `soft_eraser` | Soft, partial eraser that fades paint out. Lighten or feather edges. |
| <img src="assets/brush-pixel_eraser.png" width="200" alt="pixel_eraser brush sample"> | `pixel_eraser` | Square, aliased eraser that clears whole pixels. Pixel art cleanup. |
<!-- brushes:end -->

**Colors:** Built-in palette names (`red`, `sky`, `skin`, …), custom swatches saved via `manage_palette` / `pick_color`, `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgba(r, g, b, a)`, `hsl(h, s%, l%)` / `hsla(h, s%, l%, a)`, or `[r, g, b, a]`.

---

## Tools

46 focused MCP tools covering the complete digital painting, pixel art, animation, collaboration, and export workflow.

| Category | Tools |
|---|---|
| **Canvas &amp; Animation** | `new_canvas` · `load_image` · `transform_canvas` · `new_animation` · `select_frame` · `next_frame` · `tween_frames` · `batch` |
| **Brushes, Guides &amp; Color** | `stroke` · `draw_gradient` · `draw_text` · `fill` · `erase` · `select_brush` · `select_color` · `pick_color` · `get_palette` · `manage_palette` · `set_symmetry` · `set_selection` |
| **Layers &amp; Adjustments** | `add_layer` · `set_layer` · `select_layer` · `list_layers` · `get_layer` · `move_layer` · `duplicate_layer` · `copy_layer` · `transform_layer` · `merge_layers` · `delete_layer` · `layer_effect` · `adjust_layer` · `get_pixel` · `undo` · `redo` |
| **Inspect &amp; Feedback** | `view_canvas` · `get_feedback` · `resolve_feedback` |
| **Export** | `save_canvas` · `save_svg` · `save_frames` · `save_spritesheet` · `save_animation` · `save_video` · `save_timelapse` |

<details>
<summary><b>📖 Full 46-tool reference</b></summary>

<br>

| Tool | What it does |
|---|---|
| `new_canvas` / `load_image` | Create an empty RGBA canvas (asks the user if size or subject is missing) / load an existing PNG as a canvas or layer |
| `transform_canvas` | Canvas actions: `flip` horizontal/vertical, `rotate` 90/180/270°, `crop`, or `resize` (`scale` artwork with `bilinear` or pixel-art `nearest`, or `canvas` bounds) |
| `new_animation` | Frame-by-frame mode: e.g. 24 or 30 frames at 12–30 fps, each frame its own layered canvas |
| `select_frame` / `next_frame` | Switch to a frame (`copyFrom`, `clearLayers`, per-frame `durationMs` hit-stop holds) / advance to the next frame carrying unchanged layers forward |
| `tween_frames` | Interpolate a layer across `startFrame..endFrame` with `linear`, `ease_in`, `ease_out`, `ease_in_out`, `ping_pong` or `sine` (`seamless`, `wrap`) |
| `batch` | Run many drawing, layer or frame steps in one call to cut round-trips |
| `get_palette` / `manage_palette` | Inspect brushes/state; save custom named swatches, mix colors, generate color harmonies, and load or generate curated hue-shifted pixel art color ramps (`fire`, `ice`, `arcane`, `gold`, `gameboy`, …) |
| `select_brush` / `select_color` / `pick_color` | Choose default brush/color, or eyedropper-sample `(x, y)` (with optional radius average) from the canvas or a layer |
| `set_symmetry` | Symmetry guide (`vertical`, `horizontal`, `quadrant`, `radial` + kaleidoscope `mirror`) |
| `set_selection` | Selection mask (`shape`, `fromLayer`, `magicWand`, `feather`, `add`/`subtract`/`intersect`, `invert`, `clear`) |
| `stroke` | Drag a brush through `[x, y]` or pressure-sensitive `[x, y, pressure]` points (`smooth` splines, `closed` loops, `quadratic`/`cubic` Beziers, multi-stroke batches) |
| `draw_gradient` | Multi-stop `linear` or `radial` gradient across the canvas or clipped inside a region, with optional ordered Bayer `dither` (`bayer2`/`bayer4`/`bayer8`) and `steps` |
| `draw_text` | Global Unicode typography — renders any language &amp; script (Latin, CJK, Arabic/RTL, Indic, Thai, Cyrillic, Greek, Emoji) with `sans`, `round`, `bold`, `serif`, `mono`, `pixel`, custom `fontFamily`, alignment, wrapping, rotation, and sticker `outlineColor` |
| `fill` | Paint bucket with tolerance, `referenceLayer` / `sampleAll` lineart coloring, and `expand` anti-alias gap fill |
| `erase` | Erase a path (`smooth`/`curve`/pressure), a shape, or a whole layer in one call; the selected brush and color stay |
| `layer_effect` / `adjust_layer` | Euclidean or `crisp` pixel-perfect `outline`, `shadow`, `glow` (`allFrames: true`); adjustments (`hue`, `saturation`, `lightness`, `brightness`, `contrast`, `temperature`, Gaussian `blur`, `noise`, `grayscale`, `invert`, `posterize`, `remapPalette`, `quantizePalette`, Bayer `dither`, `allFrames`) |
| `get_pixel` | Read one RGBA pixel of the picture or of one layer |
| `add_layer` / `set_layer` | Add or update layers: visibility, opacity, rename, 17 `blendMode`s (`normal`, `multiply`, `screen`, `overlay`, `add`, `darken`, `lighten`, `color_dodge`, `color_burn`, `soft_light`, `hard_light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`), `alphaLock`, `clipToBelow` |
| `move_layer` / `duplicate_layer` | Reorder layers (`up`, `down`, `top`, `bottom`, `above`, `below`, index) / duplicate a layer with pixels, vector ops, and flags |
| `select_layer` / `list_layers` / `get_layer` | Pick active layer / list stack / inspect held strokes and bounds |
| `copy_layer` / `transform_layer` | Copy layers across frames / shift, scale, `flipX`/`flipY`, rotate or edge-wrap held strokes without blur |
| `merge_layers` / `delete_layer` | Merge down (`all: true` to flatten) / drop a layer |
| `undo` / `redo` | Step backward or forward (up to 30 levels, layer &amp; canvas actions included) |
| `view_canvas` | View picture or one layer as PNG, with `crop` zoom, coordinate `grid`, symmetry/selection `guides`, animation `onionSkin`, or multi-frame `sheet` |
| `save_canvas` / `save_svg` | Write flattened PNG (or `.svg` automatically) / export scalable layered vector SVG (`mode: auto|vector|raster`, `textAsPath`, `animated` CSS keyframes) |
| `save_frames` / `save_spritesheet` / `save_animation` | Write numbered RGBA PNGs / integer-scaled sprite sheet PNG + Aseprite JSON atlas / animated WebP (`.webp`), looping APNG (`.png`), or animated GIF (`.gif`) |
| `save_video` | Write the animation as an H.264 MP4 for Shorts, Reels and TikTok (`loops`, `scale`, `background`, optional `audio` muxing; needs `ffmpeg`) |
| `save_timelapse` | Write the whole process, blank canvas to last stroke, as an animated GIF |
| `get_feedback` | Read the user's preview comments with their coordinates, plus the canvas with each spot outlined |
| `resolve_feedback` | Mark comments handled, with an optional reply; the page shows a before/after crop and a Reopen button that asks for a reason |

</details>

---

## Benchmark: watch an agent paint

Compare AI models head to head on the same drawing prompts — every stroke is recorded into per-query timelapse GIFs, stats, and a side-by-side HTML report.

```bash
node bench/run.js --agent claude --query "a red apple on a wooden table"
node bench/run.js --agent codex --queries bench/queries.json --parallel 4
node bench/run.js --agent "gemini --mcp-config {mcp_config} -p {prompt}"   # any CLI
node bench/run.js --agent claude --agent codex --judge claude                # score and compare
node bench/run.js --rejudge bench/results/<run> --judge codex               # rescore, no redraw
```

- Each query produces `timelapse.gif`, `final.png`, `calls.jsonl` (every tool call), and `stats.json` (time, tool calls, steps, % painted, colors, errors, cost), aggregated into `index.html`.
- `--agent scripted` paints a deterministic scene without an LLM to validate the pipeline.
- `--judge claude|codex|"cmd {image} {query}"` runs a vision judge (1–10 + one-line reason) into `results.json` and `index.html`; `--rejudge` rescores existing `final.png` outputs without redrawing and computes inter-judge agreement.

---

## Develop &amp; Contributing

```bash
npm test
```

Logs go to `stderr`; `stdout` carries only JSON-RPC. See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture notes and PR guidelines.

## License

Released under the [MIT License](LICENSE) © 2026 gogoymh.
