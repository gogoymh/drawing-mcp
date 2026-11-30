# Contributing to drawing-mcp

Thanks for helping make `drawing-mcp` a better paint studio for AI agents!

## Philosophy

- **Real studio tools, not shortcuts.** Agents should paint with brushes, gradients, layers, masks, and typography — the same way a person works in a drawing app.
- **Zero runtime dependencies.** Keep `package.json` free of third-party runtime packages. Encoders (PNG, APNG, GIF, SVG) and the canvas engine live in plain ES modules under `src/` and target Node ≥ 18.
- **Global by default.** Features like `draw_text` should work across all languages and scripts without hardcoding locale assumptions.

## Local Setup

```bash
git clone https://github.com/gogoymh/drawing-mcp.git
cd drawing-mcp
npm test
```

Optional external binaries used only by video/WebP export:
- `ffmpeg` for H.264 MP4 export (`save_video`)
- `img2webp` (from `webp`) for animated WebP export (`save_animation`)

## Project Layout

| Directory | Purpose |
|---|---|
| `src/` | MCP server, RGBA canvas engine, 25 brushes, color studio, SVG/PNG/APNG/GIF/WebP encoders, live preview server |
| `bench/` | Headless agent benchmark harness, vision judge, and timelapse gallery builder |
| `examples/` | Real agent-painted galleries, SVG showcases, animated stickers, and 2K vertical animated short |
| `test/` | Built-in `node:test` integration & unit suite |

## Pull Requests

1. Add or update tests under `test/` for every behavioral change.
2. Run `npm test` and make sure all tests pass.
3. Keep logs on `stderr` — `stdout` is strictly reserved for MCP JSON-RPC messages.
4. Keep commits focused with clear English messages.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
