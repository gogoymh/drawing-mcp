<div align="center">

# 🎨 drawing-mcp

**A paint app for AI agents.** Pick a brush, pick a color, paint on a real RGBA canvas over MCP.

Zero dependencies · Node ≥ 18 · Pure JS PNG encoder · MIT

</div>

---

## How it works

1. **The user sets the stage.** `new_canvas` opens a form (MCP elicitation) asking for **width, height, and what to draw**.
2. **The agent paints.** It selects a brush and a color, then draws strokes, shapes, and bucket fills.
3. **The agent looks.** `view_canvas` returns a PNG so it can check its work and fix it with `undo`.
4. **Done.** `save_canvas` writes the PNG.

## Quick start

```bash
claude mcp add drawing -- node /path/to/drawing-mcp/src/server.js
```

Or in any MCP client config:

```json
{ "mcpServers": { "drawing": { "command": "node", "args": ["/path/to/drawing-mcp/src/server.js"] } } }
```

Then just ask: *"Draw me a cat."* The `draw` prompt walks the agent through it.

## Brushes

| Brush | Feel |
|---|---|
| `pencil` | Hard 1px line, no anti-aliasing |
| `pixel` | Square aliased tip for pixel art |
| `pen` | Crisp anti-aliased ink |
| `calligraphy` | Angled flat nib, thick and thin by direction |
| `marker` | Wide, translucent, no self-overlap darkening |
| `highlighter` | Chisel tip, very translucent glaze |
| `brush` | Soft-edged paint |
| `watercolor` | Soft wash with a darker drying rim |
| `crayon` | Waxy stroke that skips over paper grain |
| `charcoal` | Dark, smudgy, heavy texture |
| `airbrush` | Speckled soft spray |
| `eraser` | Back to transparent; with `fill`, clears an area |

Every brush takes `size`, `opacity`, `hardness`, and (flat tips) `angle` overrides.

## Colors

Palette names (`red`, `sky`, `skin`, …), `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgba(r, g, b, a)`, or `[r, g, b, a]`.

## Tools

| Tool | What it does |
|---|---|
| `new_canvas` | Create the RGBA canvas (asks the user if size or subject is missing) |
| `get_palette` | Brushes, colors, and current state |
| `select_brush` / `select_color` | Choose what to paint with |
| `stroke` | Drag the brush through points; batch many strokes in one call |
| `draw_shape` | Rectangle, ellipse, polygon: filled and/or outlined |
| `fill` | Paint bucket with tolerance |
| `get_pixel` | Read one RGBA pixel |
| `undo` | Step back (10 levels) |
| `view_canvas` | See the canvas as a PNG (auto-upscaled for small canvases) |
| `save_canvas` | Write a PNG file |

## Develop

```bash
npm test
```

Logs go to stderr; stdout carries only JSON-RPC.
