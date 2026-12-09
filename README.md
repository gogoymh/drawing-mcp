<div align="center">

# 🎨 drawing-mcp

### Give your agents a canvas and a brush.

<!-- hard:start -->
<img src="examples/hard/hero.gif" width="560" alt="Nine 1024x1024 illustrations painted stroke by stroke by an AI agent">

<sub>Nine 1024×1024 pictures, each painted stroke by stroke by an agent through <code>drawing-mcp</code> · <a href="examples/hard/timelapse.gif">see the prompts</a></sub>
<!-- hard:end -->

Layers, pressure, a palette and undo — the same tools people draw with.<br>
Watch it paint stroke by stroke, then export PNG, SVG, stickers or video.

[![License: MIT](https://img.shields.io/badge/License-MIT-2563eb.svg?style=flat-square)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%E2%89%A5%2018-16a34a?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0d9488?style=flat-square)](package.json)
[![MCP Tools](https://img.shields.io/badge/MCP-50%20Tools-7c3aed?style=flat-square)](#tools)
[![Brushes](https://img.shields.io/badge/Brushes-26-ea580c?style=flat-square)](#brushes)

**Works with** Claude · Codex · Antigravity · Grok · Muse · OpenClaw · Hermes — and any MCP client

[Quick Start](#quick-start) · [Showcase](#showcase) · [Why drawing-mcp?](#why-drawing-mcp) · [How It Works](#how-it-works) · [Brushes](#brushes) · [Tools](#tools) · [Benchmark](#benchmark-watch-an-agent-paint) · [License](#license)

</div>

---

## Why drawing-mcp?

When people draw, they don't get the picture in one go. They sketch, block in color, add detail on a new layer, step back, and fix what looks off. `drawing-mcp` started from a simple idea: **let an agent use a drawing app the way a person does.** Every brush stroke is a tool call you can watch, point at, and undo — so the finished piece comes with editable layers and a replayable history, not just pixels.

| | |
|---|---|
| **🖌️ Real Studio Brushes &amp; Pressure** | 26 painterly brushes (`ink`, `scribble`, `oil`, `watercolor`, `charcoal`, `neon`, `smudge`…) with `[x, y, pressure]` curves and symmetry guides. Shapes are painted by hand, not stamped. |
| **👀 Live Preview &amp; Visual Feedback** | Every stroke streams live to a browser canvas over SSE. Click a spot or drag a box to leave feedback; the agent fixes it and returns before/after crops. |
| **📐 Pure Vector SVG &amp; Global Text** | Export layered, zero-raster scalable SVGs (`save_svg`, live `/canvas.svg`) and render typography in **any script** — Latin, CJK, Arabic/RTL, Hindi, Thai, Cyrillic, Greek &amp; Emoji. |
| **✨ Lighting, Textures &amp; 3D Pose Guides** | Paint luminous additive glows, beams, halos &amp; lens flares (`draw_light`), FBM organic textures (`draw_texture`), seeded petals/snow/rain/bokeh/branches and anime cumulus clouds (`draw_scatter`), and 3D-to-2D articulated character mannequin guides (`set_pose_guide`). |
| **🎬 Frame Animation &amp; 2K Video** | Build multi-layer animations with `tween_frames` (punchy easings, motion trails, camera shake), per-frame `durationMs` holds, onion skinning, and `allFrames` effects. Export transparent WebP/APNG stickers, looping GIFs, or 2K H.264 MP4 shorts. |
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

Every artwork below was **painted directly by an agent through `drawing-mcp` tool calls** — no scripts, no image-gen models, no post-processing. Unless a model is named, the painter was Claude Fable 5.2 in Claude Code.

### 1. Scalable Vector SVG &amp; Global Unicode Typography

> [!TIP]
> **Prompts used**
> - **Native vector SVG (`save_svg`):** *"Paint a symmetrical glowing golden luna moth hovering above a blooming pink lotus flower under a crescent moon and stars, Art Nouveau botanical style — export as pure layered vector SVG."*
> - **Global typography (`draw_text`):** *"Design a gallery-quality Global Art Studio poster with a painterly aurora backdrop and crisp multilingual typography across Latin diacritics, Korean, Japanese, Chinese, Arabic (RTL), Hindi, Thai, Cyrillic, Greek & Emoji."*

<!-- showcase:start -->
| Native Vector SVG (`save_svg`) | Global Unicode Typography (`draw_text`) |
|:---:|:---:|
| <a href="examples/showcase/vector-studio.svg"><img src="examples/showcase/vector-studio.png" width="340" alt="Symmetrical golden luna moth over a blooming lotus under a crescent moon, exported as pure vector SVG"></a><br>768×768 · 17 layers · 245 vector paths · 36 gradients · 0 raster<br><a href="examples/showcase/vector-studio.svg">vector-studio.svg</a> · <a href="examples/showcase/vector-studio.png">png</a> | <a href="examples/showcase/global-typography.svg"><img src="examples/showcase/global-typography.png" width="440" alt="Aurora poster with an index of Latin, Korean, Japanese, Chinese, Arabic RTL, Hindi, Thai, Cyrillic, Greek and Emoji text"></a><br>960×540 · 11 layers · live <code>&lt;text&gt;</code> in Latin, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek &amp; Emoji · 0 raster<br><a href="examples/showcase/global-typography.svg">global-typography.svg</a> · <a href="examples/showcase/global-typography.png">png</a> |
<!-- showcase:end -->

### 2. Animated Stickers (`360×360` Transparent WebP &amp; APNG)

> [!TIP]
> **Prompts used**
> - **`01-cheer`:** *"Paint a fluffy, expressive hand-drawn watercolor & ink Red Fox cub cheering joyfully — organic variable-pressure brush strokes, seamless 24-frame loop at 12 fps with a crisp white sticker halo."*
> - **`02-heart`:** *"Paint a fluffy, expressive hand-drawn watercolor & ink Red Fox cub hugging a hand-painted glowing heart — organic brush strokes, seamless 24-frame loop with a crisp white sticker halo."*
> - **`03-sleepy`:** *"Paint a fluffy hand-drawn watercolor & ink Red Fox cub curled up asleep on a cozy leaf cushion with a breathing sleep bubble and floating Zzz — seamless 24-frame loop with a white sticker halo."*

<!-- emoticon:start -->
| | | |
|:---:|:---:|:---:|
| <img src="examples/emoticon/01-cheer.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub cheering with both arms up among stars and confetti"><br><a href="examples/emoticon/01-cheer.webp">webp</a> · <a href="examples/emoticon/01-cheer.png">apng</a> | <img src="examples/emoticon/02-heart.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub hugging a pulsing heart"><br><a href="examples/emoticon/02-heart.webp">webp</a> · <a href="examples/emoticon/02-heart.png">apng</a> | <img src="examples/emoticon/03-sleepy.webp" width="200" alt="Hand-drawn watercolor and ink Red Fox cub asleep on a leaf with a sleep bubble and floating Zzz"><br><a href="examples/emoticon/03-sleepy.webp">webp</a> · <a href="examples/emoticon/03-sleepy.png">apng</a> |

<p align="center">360×360 · transparent RGBA · WebP (≤ 650 KB) &amp; APNG · 24 frames · 12 fps · 2 s · ready for Telegram, LINE, Discord, WhatsApp &amp; KakaoTalk</p>
<!-- emoticon:end -->

### 3. Animated Short (`2K` Vertical Video · 9:16 MP4)

> [!TIP]
> **Prompt used**
> *"Paint a 2K vertical looping animation: glowing paper sky lanterns and fireflies drifting upward over a moonlit mountain lake with a hand-painted wooden boat gently rocking on shimmering water — painterly night illustration, 120 frames at 24 fps, seamless 5-second loop."*

<!-- reel:start -->
<p align="center"><a href="examples/reel/reel.mp4"><img src="examples/reel/preview.gif" width="270" alt="Paper sky lanterns and fireflies rising over a moonlit mountain lake with a rocking wooden boat"></a></p>
<p align="center"><a href="examples/reel/reel.mp4"><b>Watch full 2K MP4 (reel.mp4)</b></a> · 1440×2560 (9:16) · H.264 · 24 fps · 120 frames · 5 s · ready for YouTube Shorts, Instagram Reels &amp; TikTok</p>
<!-- reel:end -->

### 4. Anime Illustration Timelapse (one prompt, two models)

> [!TIP]
> **Same prompt, two models.** Both agents got only *"Try drawing something in Japanese anime style."* and painted through `drawing-mcp`; every step was recorded with `DRAWING_MCP_RECORD`.

<!-- anime:start -->
<table align="center">
<tr>
<th align="center">Gemini 4 Neon · Antigravity</th>
<th align="center">Claude Fable 5.2 · Claude Code</th>
</tr>
<tr>
<td align="center"><a href="examples/showcase/anime-gemini-4-neon.png"><img src="examples/showcase/anime-gemini-4-neon-timelapse.gif" width="270" alt="Timelapse of an anime girl in a sailor uniform with wind-blown hair at sunset, painted stroke by stroke"></a></td>
<td align="center"><a href="examples/showcase/anime-claude-fable-5-2.png"><img src="examples/showcase/anime-claude-fable-5-2-timelapse.gif" width="450" alt="Timelapse of an anime girl in a sailor uniform before a summer cumulus cloud and the sea, painted stroke by stroke"></a></td>
</tr>
<tr>
<td align="center"><sub>768×1024 · 351 steps · 15 tool calls · <a href="examples/showcase/anime-gemini-4-neon-timelapse.gif">gif</a> · <a href="examples/showcase/anime-gemini-4-neon.png">png</a></sub></td>
<td align="center"><sub>1280×720 · 212 steps · 29 tool calls · <a href="examples/showcase/anime-claude-fable-5-2-timelapse.gif">gif</a> · <a href="examples/showcase/anime-claude-fable-5-2.png">png</a></sub></td>
</tr>
</table>
<!-- anime:end -->

### 5. `256×256` Quick Gallery

<!-- examples:start -->
<p align="center"><img src="examples/timelapse.gif" alt="Timelapse of 9 256x256 drawings, each painted stroke by stroke by an agent"></p>
<!-- examples:end -->

<p align="center"><sub>Rebuild this gallery with <code>node bench/run.js --agent claude --judge claude</code> then <code>node bench/examples.js bench/results/&lt;run&gt; --gif-only</code>; the hero grid takes <code>--queries bench/queries-hard.json --size 1024</code> and <code>--out examples/hard --block hard --cell 384 --clips --hero</code>.</sub></p>

---

## How it works

```mermaid
flowchart LR
    U["You (Prompt)"] --> A["AI Agent"]
    A -- "MCP tools (stroke, layers, symmetry, tween)" --> S["drawing-mcp Studio"]
    S -- "Live SSE updates + /canvas.svg" --> P["Browser Live Preview"]
    P -- "Click / drag box comments" --> F["get_feedback / resolve_feedback"]
    F --> A
    S -- "PNG · SVG · WebP · APNG · GIF · 2K MP4" --> O["Finished Artwork"]
```

1. **Set the stage.** `new_canvas` never stops to ask: leave out the size and it opens a 512×512 canvas.
2. **Watch live.** `new_canvas` returns a local browser URL (`http://127.0.0.1:<port>/`) showing every stroke over SSE, the layer stack, active brush, and live `/canvas.svg`.
3. **Paint in layers.** Background, rough forms, details, and lighting — with 26 brushes, pressure curves, symmetry &amp; 3D pose guides, additive lighting, procedural textures, seeded scatter, alpha lock, clipping masks, and 17 blend modes.
4. **Critique &amp; refine.** `view_canvas` returns a PNG (with optional `crop`, `grid`, `guides`, `onionSkin`, or `sheet`) so the agent inspects its own work and refines with `erase`, `adjust_layer`, `undo` / `redo`. It never paints blind: after every 8 painting steps without a full look, and on export of unseen changes, the whole picture is attached to the reply at full resolution.
5. **Point &amp; collaborate.** Click a spot or drag a box on the live preview to leave a comment. The agent reads it with `get_feedback`, fixes it, and resolves it with `resolve_feedback` — complete with before/after crops and a **Reopen** flow.
6. **Export anywhere.** `save_canvas` (PNG), `save_svg` (layered scalable SVG), `save_animation` (WebP / APNG / GIF), `save_video` (H.264 MP4), or `save_timelapse` (GIF).

### Live preview &amp; environment variables

| Variable | Effect |
|---|---|
| `DRAWING_MCP_PREVIEW=0` | Disable the local live preview server |
| `DRAWING_MCP_AUTO_VIEW=8` | Painting steps between forced full-resolution views (`0` turns it off) |
| `DRAWING_MCP_PREVIEW_PORT=4777` | Pin the preview port (default: automatic free port) |
| `DRAWING_MCP_RECORD=/some/dir` | Record every drawing step to `/some/dir/frames/` as numbered PNGs |
| `DRAWING_MCP_FFMPEG=/path/to/ffmpeg` | Custom `ffmpeg` binary for `save_video` (default: `ffmpeg` on `PATH`) |
| `DRAWING_MCP_IMG2WEBP=/path/to/img2webp` | Custom `img2webp` binary for `.webp` in `save_animation` (default: `img2webp` on `PATH`) |
| `DRAWING_MCP_RSVG=/path/to/rsvg-convert` | Optional `rsvg-convert` (Pango/HarfBuzz) path for Unicode `draw_text` on Linux |
| `DRAWING_MCP_TEXT_ENGINE=vector` | Force pure-JS fallback vector text instead of OS native text shaping |

---

## Brushes

26 expressive brushes across five families — all supporting inline `size`, `opacity`, `hardness`, `taper`, `pressureOpacity`, nib `angle`, `density`, `roughness`, `seed`, and per-point `[x, y, pressure]` sensitivity.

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
| <img src="assets/brush-scribble.png" width="200" alt="scribble brush sample"> | `scribble` | Rough crayon outline of opaque overlapping short round strokes. |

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

50 focused MCP tools covering the complete digital painting, lighting, procedural atmosphere, animation, collaboration, and export workflow.

| Category | Tools |
|---|---|
| **Canvas &amp; Animation** | `new_canvas` · `load_image` · `transform_canvas` · `new_animation` · `select_frame` · `next_frame` · `tween_frames` · `batch` |
| **Brushes, Lighting, Atmosphere &amp; Guides** | `stroke` · `draw_gradient` · `draw_light` · `draw_texture` · `draw_scatter` · `draw_text` · `fill` · `erase` · `select_brush` · `select_color` · `pick_color` · `get_palette` · `manage_palette` · `set_symmetry` · `set_pose_guide` · `set_selection` |
| **Layers &amp; Adjustments** | `add_layer` · `set_layer` · `select_layer` · `list_layers` · `get_layer` · `move_layer` · `duplicate_layer` · `copy_layer` · `transform_layer` · `merge_layers` · `delete_layer` · `layer_effect` · `adjust_layer` · `get_pixel` · `undo` · `redo` |
| **Inspect &amp; Feedback** | `set_zoom` · `view_canvas` · `get_feedback` · `resolve_feedback` |
| **Export** | `save_canvas` · `save_svg` · `save_frames` · `save_animation` · `save_video` · `save_timelapse` |

<details>
<summary><b>📖 Full 50-tool reference</b></summary>

<br>

| Tool | What it does |
|---|---|
| `new_canvas` / `load_image` | Create an empty RGBA canvas (defaults to 512×512) / load an existing PNG as a canvas or layer |
| `transform_canvas` | Canvas actions: `flip` horizontal/vertical, `rotate` 90/180/270°, `crop`, or `resize` (`scale` artwork or `canvas` bounds) |
| `new_animation` | Frame-by-frame mode: e.g. 24 or 30 frames at 12–30 fps, each frame its own layered canvas |
| `select_frame` / `next_frame` | Switch to a frame (`copyFrom`, `clearLayers`, per-frame `durationMs` hold timing) / advance to the next frame carrying unchanged layers forward |
| `tween_frames` | Interpolate a layer across `startFrame..endFrame` with expressive easings (`ease_out_quart`, `ease_out_expo`, `ease_out_back`, `ease_out_bounce`, `bump`, `ping_pong`, `sine`), optional fading motion `trail` afterimages, and deterministic camera `shake` (`seamless`, `wrap`) |
| `batch` | Run many drawing, layer or frame steps in one call to cut round-trips |
| `get_palette` / `manage_palette` | Inspect brushes/state; save custom named swatches, mix colors, generate painter color harmonies (`shading`, `hue_shifted`, `complementary`, …), and load curated shading &amp; lighting color ramps (`fire`, `sunset`, `ice`, `sakura`, `twilight`, `skin_warm`, …) |
| `select_brush` / `select_color` / `pick_color` | Choose default brush/color, or eyedropper-sample `(x, y)` (with optional radius average) from the canvas or a layer |
| `set_symmetry` | Symmetry guide (`vertical`, `horizontal`, `quadrant`, `radial` + kaleidoscope `mirror`) |
| `set_pose_guide` | 3D-to-2D articulated character mannequin &amp; proportion guide (`realistic`, `anime`, `chibi`, 10 poses, `yaw`, `lean`, `crouch`, 2-bone IK hand/foot targets); returns projected 2D joint coordinates, overlays in `view_canvas({ guides: true })`, or stamps onto a draft layer |
| `set_selection` | Selection mask (`shape`, `fromLayer`, `magicWand`, `feather`, `add`/`subtract`/`intersect`, `invert`, `clear`) |
| `stroke` | Drag a brush through `[x, y]` or pressure-sensitive `[x, y, pressure]` points (`smooth` splines with sharp corners where a point is given twice, `closed` loops, `quadratic`/`cubic` Beziers, multi-stroke batches), or once around a `shape` (ellipse, rectangle, rounded rectangle, arc); `outline` inks the stroke and `join` merges it into paint already there |
| `draw_gradient` | Multi-stop smooth `linear` or `radial` gradient, or one flat `color`, across the canvas or clipped inside a shape (smooth polygons keep a sharp corner where a vertex is given twice) |
| `draw_light` | Luminous painterly lighting (`pool`, `beam`, `ring`, `sparkle`, `flare`) with `add`/`screen`/`normal` blending, symmetry, and selection support |
| `draw_texture` | Deterministic FBM procedural organic textures (`clouds`, `watercolor`, `grain`, `wood`, `marble`, `foliage`, `ripples`) with optional `tileable` seamless wrapping and `shape` clipping |
| `draw_scatter` | Deterministic seeded organic scatter &amp; branching (`petals`, `leaves`, `snow`, `rain`, `sparks`, `bubbles`, `stars`, `bokeh`, `dust`, `branch` lightning/twigs/cracks, `cloud` one-call anime cumulus with lit crown and shaded base, as a dome or filling the `shape` outline you give it) |
| `draw_text` | Global Unicode typography — renders any language &amp; script (Latin, CJK, Arabic/RTL, Indic, Thai, Cyrillic, Greek, Emoji) with `sans`, `round`, `bold`, `serif`, `mono`, `pixel`, custom `fontFamily`, alignment, wrapping, rotation, and sticker `outlineColor` |
| `fill` | Paint bucket with tolerance, `referenceLayer` / `sampleAll` lineart coloring, `expand` anti-alias gap fill, `closeGaps` for outlines whose lines do not quite meet, and a warning when the paint spills to the canvas edges |
| `erase` | Erase a path (`smooth`/`curve`/pressure), a shape, or a whole layer in one call; the selected brush and color stay |
| `layer_effect` / `adjust_layer` | Euclidean sticker `outline`, drop `shadow`, and outer `glow` (`allFrames: true`, `replace` to redraw a line layer after the part changed); adjustments (`hue`, `saturation`, `lightness`, `brightness`, `contrast`, `temperature`, Gaussian `blur`, `noise`, `grayscale`, `invert`, `posterize`, smooth `gradientMap`, `allFrames`) |
| `get_pixel` | Read one RGBA pixel of the picture or of one layer |
| `add_layer` / `set_layer` | Add or update layers: visibility, opacity, rename, 17 `blendMode`s (`normal`, `multiply`, `screen`, `overlay`, `add`, `darken`, `lighten`, `color_dodge`, `color_burn`, `soft_light`, `hard_light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`), `alphaLock`, `clipToBelow` |
| `move_layer` / `duplicate_layer` | Reorder layers (`up`, `down`, `top`, `bottom`, `above`, `below`, index) / duplicate a layer with pixels, vector ops, and flags |
| `select_layer` / `list_layers` / `get_layer` | Pick active layer / list stack / inspect held strokes and bounds |
| `copy_layer` / `transform_layer` | Copy layers across frames / shift, scale, `flipX`/`flipY`, rotate or edge-wrap held strokes without blur |
| `merge_layers` / `delete_layer` | Merge down (`all: true` to flatten) / drop a layer |
| `undo` / `redo` | Step backward or forward (up to 30 levels, layer &amp; canvas actions included) |
| `set_zoom` | Persistent viewport zoom (`{x, y, width, height}` or `{center, factor}`, pan with `{dx, dy}`, `{reset: true}`); immediately returns the magnified PNG and keeps `view_canvas` &amp; auto-views focused on the detail region while you paint |
| `view_canvas` | View picture or one layer as PNG (automatically follows active `set_zoom`, or pass `full: true` / `crop`), with coordinate `grid`, symmetry/selection/pose `guides`, animation `onionSkin`, multi-frame `sheet`, or side-by-side `compare` with a reference (same crop and grid on both halves; `referenceOnly` shows just the reference) |
| `save_canvas` / `save_svg` | Write flattened PNG (or `.svg` automatically) / export scalable layered vector SVG (`mode: auto|vector|raster`, `textAsPath`, `animated` CSS keyframes) |
| `save_frames` / `save_animation` | Write numbered RGBA PNGs / animated WebP (`.webp`), looping APNG (`.png`), or animated GIF (`.gif`) |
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

---

Made by [Goyo Drive](https://goyodrive.com/).

<!-- yuniverse:start -->
<p align="center">
  <a href="https://github.com/gogoymh/yuniverse"><img src="https://raw.githubusercontent.com/gogoymh/yuniverse/main/assets/yuniverse-banner.svg" alt="Part of Yuniverse" width="100%"></a>
</p>
<!-- yuniverse:end -->
