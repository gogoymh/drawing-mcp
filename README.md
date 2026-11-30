<div align="center">

# 🎨 drawing-mcp

**A Procreate-inspired paint studio for AI agents.** Pick a brush, mix a color, paint on real RGBA layers with pressure, symmetry, live preview, SVG export, animation & global typography over MCP.

Zero dependencies · Node ≥ 18 · Pure JS PNG / APNG / GIF / SVG encoders · ffmpeg for MP4, img2webp for WebP · MIT

</div>

<!-- hard:start -->
<p align="center"><img src="examples/hard/timelapse.gif" alt="Timelapse of 9 1024x1024 drawings, each painted stroke by stroke by an agent"></p>
<p align="center"><sub>Nine 1024×1024 illustrations painted stroke by stroke by Claude through <code>drawing-mcp</code> — brushes, gradients, layers &amp; symmetry only.</sub></p>

<details>
<summary>View all 9 finished 1024×1024 paintings &amp; individual timelapses</summary>

| | | |
|:---:|:---:|:---:|
| <img src="examples/hard/01-a-fox-curled-up-asleep-in-fresh-snow-und.png" width="240" alt="a fox curled up asleep in fresh snow under a pine tree at dusk"><br>*"a fox curled up asleep in fresh snow under a pine tree at dusk"*<br>8/10 · <a href="examples/hard/01-a-fox-curled-up-asleep-in-fresh-snow-und.gif">timelapse</a> | <img src="examples/hard/02-a-rainy-neon-lit-city-street-at-night-wi.png" width="240" alt="a rainy neon-lit city street at night with reflections on wet asphalt"><br>*"a rainy neon-lit city street at night with reflections on wet asphalt"*<br>7/10 · <a href="examples/hard/02-a-rainy-neon-lit-city-street-at-night-wi.gif">timelapse</a> | <img src="examples/hard/03-a-glass-of-water-a-lemon-and-a-copper-ke.png" width="240" alt="a glass of water, a lemon and a copper kettle on a kitchen table in morning light"><br>*"a glass of water, a lemon and a copper kettle on a kitchen table in morning light"*<br>8/10 · <a href="examples/hard/03-a-glass-of-water-a-lemon-and-a-copper-ke.gif">timelapse</a> |
| <img src="examples/hard/04-an-old-fisherman-with-a-white-beard-and.png" width="240" alt="an old fisherman with a white beard and a yellow raincoat, portrait"><br>*"an old fisherman with a white beard and a yellow raincoat, portrait"*<br>9/10 · <a href="examples/hard/04-an-old-fisherman-with-a-white-beard-and.gif">timelapse</a> | <img src="examples/hard/05-a-hummingbird-hovering-in-front-of-a-red.png" width="240" alt="a hummingbird hovering in front of a red hibiscus flower"><br>*"a hummingbird hovering in front of a red hibiscus flower"*<br>8/10 · <a href="examples/hard/05-a-hummingbird-hovering-in-front-of-a-red.gif">timelapse</a> | <img src="examples/hard/06-a-steam-train-crossing-a-stone-arch-brid.png" width="240" alt="a steam train crossing a stone arch bridge over a mountain gorge"><br>*"a steam train crossing a stone arch bridge over a mountain gorge"*<br>8/10 · <a href="examples/hard/06-a-steam-train-crossing-a-stone-arch-brid.gif">timelapse</a> |
| <img src="examples/hard/07-a-koi-pond-seen-from-above-with-lily-pad.png" width="240" alt="a koi pond seen from above with lily pads and three koi"><br>*"a koi pond seen from above with lily pads and three koi"*<br>9/10 · <a href="examples/hard/07-a-koi-pond-seen-from-above-with-lily-pad.gif">timelapse</a> | <img src="examples/hard/08-a-hot-air-balloon-festival-over-green-hi.png" width="240" alt="a hot air balloon festival over green hills at sunrise"><br>*"a hot air balloon festival over green hills at sunrise"*<br>9/10 · <a href="examples/hard/08-a-hot-air-balloon-festival-over-green-hi.gif">timelapse</a> | <img src="examples/hard/09-a-cozy-library-with-tall-bookshelves-a-r.png" width="240" alt="a cozy library with tall bookshelves, a reading chair and a fireplace"><br>*"a cozy library with tall bookshelves, a reading chair and a fireplace"*<br>9/10 · <a href="examples/hard/09-a-cozy-library-with-tall-bookshelves-a-r.gif">timelapse</a> |

Rebuild with `node bench/run.js --agent claude --queries bench/queries-hard.json --size 1024 --parallel 5 --judge claude` then `node bench/examples.js bench/results/<run> --out examples/hard --block hard --cell 384 --cols 3 --width 240 --clips`.
</details>
<!-- hard:end -->

---

## Quick start

```bash
claude mcp add drawing -- node /path/to/drawing-mcp/src/server.js
```

Or in any MCP client config:

```json
{ "mcpServers": { "drawing": { "command": "node", "args": ["/path/to/drawing-mcp/src/server.js"] } } }
```

Then just ask: *"Draw me a cat."* The `draw` prompt walks the agent through it.

## How it works

1. **The user sets the stage.** `new_canvas` opens a form (MCP elicitation) asking for **width, height, and what to draw**.
2. **You watch.** `new_canvas` returns a local preview link. Open it and the picture updates as each stroke lands (plus live `/canvas.svg`).
3. **The agent paints in layers.** Background, rough forms, details, lighting — with 25 brushes, pressure curves, symmetry guides, alpha lock, clipping masks, and 17 blend modes.
4. **The agent looks.** `view_canvas` returns a PNG (with optional `crop`, `grid`, `guides`, `onionSkin`, or `sheet`) so it can critique and refine with `erase`, `adjust_layer`, `undo` / `redo`.
5. **You point.** Click a spot or drag a box on the preview and leave a comment. The agent reads it with `get_feedback`, fixes it, and closes it with `resolve_feedback` (showing a before/after crop and a Reopen flow).
6. **Export anywhere.** `save_canvas` (PNG), `save_svg` (layered scalable SVG), `save_animation` (WebP / APNG), `save_video` (H.264 MP4), or `save_timelapse` (GIF).

---

## Showcase

### Scalable Vector SVG & Global Unicode Typography

Both artworks below were painted directly by Claude calling `drawing-mcp` and exported as **pure scalable vector SVGs** (zero embedded raster images) alongside PNGs. `draw_text` uses native system text shaping with a pure-JS vector fallback, supporting every language and script — Latin diacritics, CJK, Arabic/RTL, Devanagari, Thai, Cyrillic, Greek, and Emoji.

<!-- showcase:start -->
| Native Vector SVG (`save_svg`) | Global Unicode Typography (`draw_text`) |
|:---:|:---:|
| <a href="examples/showcase/vector-studio.svg"><img src="examples/showcase/vector-studio.png" width="340" alt="Symmetrical golden luna moth over a blooming lotus exported as pure vector SVG"></a><br>**Moonlit Botanical Moth** · 16 layers · 138 vector paths · 24 gradients · 0 raster<br><a href="examples/showcase/vector-studio.svg">vector-studio.svg</a> · <a href="examples/showcase/vector-studio.png">png</a> | <a href="examples/showcase/global-typography.svg"><img src="examples/showcase/global-typography.png" width="440" alt="Global multilingual art studio poster with Latin, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek and Emoji"></a><br>**Draw in Every Language** · Latin, CJK, Arabic RTL, Hindi, Thai, Cyrillic, Greek &amp; Emoji<br><a href="examples/showcase/global-typography.svg">global-typography.svg</a> · <a href="examples/showcase/global-typography.png">png</a> |
<!-- showcase:end -->

### Animated Stickers: 360×360 transparent WebP & APNG

Three **Cozy Capybara** animated stickers painted through `new_animation`, RGBA layers, smooth brush strokes, and a unified white Euclidean sticker halo (`layer_effect`) so they read cleanly on both light and dark chat themes — ready for Telegram, LINE, Discord, WhatsApp, KakaoTalk, and more (**360×360**, transparent RGBA, **24 frames at 12 fps**, seamless 2 s loop, **WebP ≤ 650 KB**).

<!-- emoticon:start -->
| | | |
|:---:|:---:|:---:|
| <img src="examples/emoticon/01-cheer.webp" width="200" alt="Cozy Capybara cheering joyfully with a bouncing yuzu"><br>**Yay!** · <a href="examples/emoticon/01-cheer.webp">webp</a> · <a href="examples/emoticon/01-cheer.png">apng</a> | <img src="examples/emoticon/02-heart.webp" width="200" alt="Cozy Capybara hugging a pulsing heart"><br>**Love!** · <a href="examples/emoticon/02-heart.webp">webp</a> · <a href="examples/emoticon/02-heart.png">apng</a> | <img src="examples/emoticon/03-sleepy.webp" width="200" alt="Cozy Capybara relaxing in a hot spring with a sleep bubble"><br>**Chill Zzz** · <a href="examples/emoticon/03-sleepy.webp">webp</a> · <a href="examples/emoticon/03-sleepy.png">apng</a> |

<p align="center">360×360 · transparent RGBA · WebP (≤ 650 KB) &amp; APNG · 24 frames · 12 fps · 2 s</p>

Rebuild with `node scripts/emoticon.js` (single sample or 4-loop export: `node scripts/emoticon.js --only cheer --loops 4 --out /tmp/emoticon`).
<!-- emoticon:end -->

### Reel: 5 seconds, 24 fps, 2K vertical

One `new_animation` of 120 frames at 1440×2560, painted frame by frame through the same tools and saved with `save_video`. Every motion repeats exactly once per loop, so it plays forever without a seam.

<!-- reel:start -->
<p align="center"><a href="examples/reel/reel.mp4"><img src="examples/reel/preview.gif" width="270" alt="Glowing jellyfish pulsing in the deep sea, a seamless 5-second loop"></a></p>
<p align="center"><a href="examples/reel/reel.mp4"><b>reel.mp4</b></a> · 1440×2560 · H.264 · 24 fps · 120 frames · 5 s</p>

Rebuild with `node scripts/reel.js` (a quick draft: `node scripts/reel.js --width 360 --out /tmp/reel`).
<!-- reel:end -->

### More examples (256×256 benchmark gallery)

<details>
<summary>Expand 10 benchmark queries painted at 256×256 + 3×3 timelapse</summary>

<!-- examples:start -->
<p align="center"><img src="examples/timelapse.gif" alt="Timelapse of 9 drawings, each painted stroke by stroke by an agent"></p>

| | |
|:---:|:---:|
| <img src="examples/01-a-red-apple-on-a-wooden-table.png" width="256" alt="a red apple on a wooden table"><br>*"a red apple on a wooden table"*<br>9/10 | <img src="examples/02-a-cat-sitting-on-a-windowsill.png" width="256" alt="a cat sitting on a windowsill"><br>*"a cat sitting on a windowsill"*<br>8/10 |
| <img src="examples/03-sunset-over-the-sea-with-a-sailboat.png" width="256" alt="sunset over the sea with a sailboat"><br>*"sunset over the sea with a sailboat"*<br>9/10 | <img src="examples/04-a-cozy-house-with-a-tree-and-a-fence.png" width="256" alt="a cozy house with a tree and a fence"><br>*"a cozy house with a tree and a fence"*<br>9/10 |
| <img src="examples/05-a-smiling-cartoon-face.png" width="256" alt="a smiling cartoon face"><br>*"a smiling cartoon face"*<br>9/10 | <img src="examples/06-a-night-sky-with-a-full-moon-and-stars.png" width="256" alt="a night sky with a full moon and stars"><br>*"a night sky with a full moon and stars"*<br>9/10 |
| <img src="examples/07-a-bicycle.png" width="256" alt="a bicycle"><br>*"a bicycle"*<br>9/10 | <img src="examples/08-a-bowl-of-ramen-with-chopsticks.png" width="256" alt="a bowl of ramen with chopsticks"><br>*"a bowl of ramen with chopsticks"*<br>8/10 |
| <img src="examples/09-a-lighthouse-on-a-rocky-cliff.png" width="256" alt="a lighthouse on a rocky cliff"><br>*"a lighthouse on a rocky cliff"*<br>9/10 | <img src="examples/10-a-goldfish-in-a-round-bowl.png" width="256" alt="a goldfish in a round bowl"><br>*"a goldfish in a round bowl"*<br>9/10 |
<!-- examples:end -->

Rebuild with `node bench/run.js --agent claude --judge claude` then `node bench/examples.js bench/results/<run>` (PNGs, the tiled GIF and this table).
</details>

---

## Brushes

25 brushes in five kinds. Same stroke, each brush:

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

Every brush takes `size`, `opacity`, `hardness`, `taper`, `pressureOpacity`, and (flat tips) `angle` overrides, plus per-point `[x, y, pressure]` Apple Pencil-style pressure sensitivity. Erasers turn upper layers transparent and bring the background layer back to its background color, so they never punch holes. Regenerate the samples with `node scripts/brush-samples.js`.

## Colors

Built-in palette names (`red`, `sky`, `skin`, …), custom swatches saved via `manage_palette` / `pick_color`, `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgba(r, g, b, a)`, `hsl(h, s%, l%)` / `hsla(h, s%, l%, a)`, or `[r, g, b, a]`.

## Tools

| Tool | What it does |
|---|---|
| `new_canvas` / `load_image` | Create an empty RGBA canvas (asks the user if size or subject is missing) / load an existing PNG as a canvas or layer |
| `transform_canvas` | Procreate canvas actions: `flip` horizontal/vertical, `rotate` 90/180/270°, `crop`, or `resize` (`scale` artwork or `canvas` bounds) |
| `new_animation` | Frame-by-frame mode: e.g. 24 or 30 frames at 24 or 30 fps, each frame its own layered canvas |
| `select_frame` / `next_frame` | Switch to a frame (`copyFrom`, `clearLayers`) / advance to the next frame carrying unchanged layers forward |
| `tween_frames` | Interpolate a layer across `startFrame..endFrame` with `linear`, `ease_in`, `ease_out`, `ease_in_out`, `ping_pong` or `sine` (`seamless`, `wrap`) |
| `batch` | Run many drawing, layer or frame steps in one call to cut round-trips |
| `get_palette` / `manage_palette` | Inspect brushes/state; save custom named swatches, mix colors, and generate color harmonies (`shading`, `complementary`, `analogous`, `triadic`, …) |
| `select_brush` / `select_color` / `pick_color` | Choose default brush/color, or eyedropper-sample `(x, y)` (with optional radius average) from the canvas or a layer |
| `set_symmetry` | Procreate Drawing Assist symmetry guide (`vertical`, `horizontal`, `quadrant`, `radial` + kaleidoscope `mirror`) |
| `set_selection` | Procreate Selection mask (`shape`, `fromLayer`, `magicWand`, `feather`, `add`/`subtract`/`intersect`, `invert`, `clear`) |
| `stroke` | Drag a brush through `[x, y]` or pressure-sensitive `[x, y, pressure]` points (`smooth` splines, `closed` loops, `quadratic`/`cubic` Beziers, multi-stroke batches) |
| `draw_gradient` | Multi-stop `linear` or `radial` gradient across the canvas or clipped inside a region |
| `draw_text` | Global Unicode typography — renders any language & script (Latin, CJK, Arabic/RTL, Indic, Thai, Cyrillic, Greek, Emoji) with `sans`, `round`, `bold`, `serif`, `mono`, `pixel`, custom `fontFamily`, alignment, wrapping, rotation, and sticker `outlineColor` |
| `fill` | Paint bucket (ColorDrop) with tolerance, `referenceLayer` / `sampleAll` lineart coloring, and `expand` anti-alias gap fill |
| `erase` | Erase a path (`smooth`/`curve`/pressure), a shape, or a whole layer in one call; the selected brush and color stay |
| `layer_effect` / `adjust_layer` | Euclidean `outline`, `shadow`, `glow` effects; Procreate Adjustments (`hue`, `saturation`, `lightness`, `brightness`, `contrast`, `temperature`, Gaussian `blur`, `noise`, `grayscale`, `invert`, `posterize`) |
| `get_pixel` | Read one RGBA pixel of the picture or of one layer |
| `add_layer` / `set_layer` | Add or update layers: visibility, opacity, rename, 17 `blendMode`s (`normal`, `multiply`, `screen`, `overlay`, `add`, `darken`, `lighten`, `color_dodge`, `color_burn`, `soft_light`, `hard_light`, `difference`, `exclusion`, `hue`, `saturation`, `color`, `luminosity`), `alphaLock`, `clipToBelow` |
| `move_layer` / `duplicate_layer` | Reorder layers (`up`, `down`, `top`, `bottom`, `above`, `below`, index) / duplicate a layer with pixels, vector ops, and flags |
| `select_layer` / `list_layers` / `get_layer` | Pick active layer / list stack / inspect held strokes and bounds |
| `copy_layer` / `transform_layer` | Copy layers across frames / shift, scale, `flipX`/`flipY`, rotate or edge-wrap held strokes without blur |
| `merge_layers` / `delete_layer` | Merge down (`all: true` to flatten) / drop a layer |
| `undo` / `redo` | Step backward or forward (up to 30 levels, layer & canvas actions included) |
| `view_canvas` | View picture or one layer as PNG, with `crop` zoom, coordinate `grid`, symmetry/selection `guides`, animation `onionSkin`, or multi-frame `sheet` |
| `save_canvas` / `save_svg` | Write flattened PNG (or `.svg` automatically) / export scalable layered vector SVG (`mode: auto|vector|raster`, `textAsPath`, `animated` CSS keyframes) |
| `save_frames` / `save_animation` | Write every frame as numbered RGBA PNGs / as an animated WebP (`.webp`, needs `img2webp`) or looping APNG (`.png`) at the set fps |
| `save_video` | Write the animation as an H.264 MP4 for Reels, Shorts and TikTok (`loops`, `scale`, `background`, optional `audio` muxing; needs ffmpeg) |
| `save_timelapse` | Write the whole process, blank canvas to last stroke, as an animated GIF |
| `get_feedback` | Read the user's preview comments with their coordinates, plus the canvas with each spot outlined |
| `resolve_feedback` | Mark comments handled, with an optional reply; the page shows a before/after crop and a Reopen button that asks for a reason |

## Live preview

The first `new_canvas` starts a page on `http://127.0.0.1:<port>/`: the canvas on a checkerboard, the layer stack, and the current brush, pushed over Server-Sent Events with every change. Light and dark mode follow the system.

**Animation.** In frame mode the page shows the selected frame, and **Play** loops the whole animation at its fps.

**Feedback.** Click a spot or drag a box on the picture, type a comment, press Enter. A red badge counts comments the agent hasn't read; each shows as *new*, *seen by agent*, or *resolved* with the agent's reply. Resolved ones show a before/after crop; **Reopen** asks for a one-line reason, and a folded **History** keeps each round's crops, reply and reason. While comments are unread, every tool reply nudges the agent to call `get_feedback`.

| Env | Effect |
|---|---|
| `DRAWING_MCP_PREVIEW=0` | Turn the preview off |
| `DRAWING_MCP_PREVIEW_PORT=4777` | Pin the port (default: a free one) |
| `DRAWING_MCP_FFMPEG=/path/to/ffmpeg` | ffmpeg for `save_video` (default: `ffmpeg` on PATH) |
| `DRAWING_MCP_IMG2WEBP=/path/to/img2webp` | img2webp for `save_animation` `.webp` export (default: `img2webp` on PATH) |
| `DRAWING_MCP_RSVG=/path/to/rsvg-convert` | Optional `rsvg-convert` (Pango/HarfBuzz) path for Unicode `draw_text` on Linux |
| `DRAWING_MCP_TEXT_ENGINE=vector` | Force the pure-JS fallback text engine instead of OS native Unicode text rendering |

## Benchmark: watch an agent paint

Give an agent a picture query. It paints through this server, every stroke is recorded, and you get a timelapse GIF per query in one HTML gallery.

```bash
node bench/run.js --agent claude --query "a red apple on a wooden table"
node bench/run.js --agent codex --queries bench/queries.json --parallel 4
node bench/run.js --agent "gemini --mcp-config {mcp_config} -p {prompt}"   # any CLI
node bench/run.js --agent claude --agent codex --judge claude                # score and compare
node bench/run.js --rejudge bench/results/<run> --judge codex               # rescore, no redraw
```

Each query gets a folder with `timelapse.gif`, `final.png`, `calls.jsonl` (every tool call) and `stats.json` (time, calls, steps, % painted, colors, errors, cost). `index.html` shows them side by side. `--agent scripted` paints a fixed scene with no LLM to check the pipeline. `--parallel N` keeps up to N runs going at once, where a run is one agent on one query, so two agents on one query run side by side with `--parallel 2`. Agents that share a name, such as `node a.js` and `node b.js`, are numbered in the order given (`node-1`, `node-2`), each with its own folders and average.

**Auto-scoring.** `--judge claude|codex|"cmd {image} {query}"` has a vision model score each `final.png` against its query: 1-10 plus a one-line reason. Scores land in `stats.json` and `results.json`, with `byAgent` holding each agent's average, and `index.html` shows them on every card and in the header. A failed judge leaves `score: null` with `judgeError`.

**Rejudge.** Changed the judge model or prompt? `--rejudge <results dir> --judge <judge>` scores the existing `final.png` files again without redrawing and rewrites `results.json`, `stats.json` and `index.html`. Each run keeps the old verdict as `prev` with the gap as `delta`, and `agreement` sums up how two judges differ on the same pictures (mean gap, exact matches, within 1, bias), so you can tell how far to trust a judge.

Recording works anywhere: set `DRAWING_MCP_RECORD=/some/dir` on the server and each drawing step lands in `/some/dir/frames/` as a PNG.

## Develop

```bash
npm test
```

Logs go to stderr; stdout carries only JSON-RPC.
