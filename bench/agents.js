// How each agent CLI is launched with the drawing MCP server attached and recording.
import { fileURLToPath } from 'node:url';

export const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));
const SCRIPTED = fileURLToPath(new URL('./scripted-agent.js', import.meta.url));

export const TOOL_NAMES = ['new_canvas', 'get_palette', 'select_brush', 'select_color', 'stroke', 'draw_shape', 'fill', 'get_pixel', 'undo', 'view_canvas', 'save_canvas', 'save_timelapse'];

/** The task every agent gets: the same words, so runs are comparable. */
export function drawPrompt(query, { width = 256, height = 256, outPng }) {
  return [
    `Draw this picture with the drawing MCP tools: "${query}".`,
    `1. Call new_canvas with width ${width}, height ${height}, subject "${query}" and a background color that suits the picture.`,
    '2. Plan it in layers: background, big shapes, details, highlights. Pick brushes and colors that fit each layer.',
    '3. Call view_canvas after each layer, compare it with the subject, and fix what looks wrong (undo or paint over).',
    `4. When it looks right, call save_canvas with path "${outPng}" and reply with one line describing the picture.`,
    'Use only the drawing tools. Every stroke is recorded into a timelapse, so draw deliberately.',
  ].join('\n');
}

/** MCP client config (Claude Code / Claude Desktop format) that starts the server recording into recordDir. */
export function mcpConfig(recordDir) {
  return { mcpServers: { drawing: { command: process.execPath, args: [SERVER], env: { DRAWING_MCP_RECORD: recordDir } } } };
}

const toml = (v) => JSON.stringify(v); // JSON strings and arrays of strings are valid TOML

/**
 * Command line for one agent run.
 * @param {string} agent 'claude' | 'codex' | 'scripted', or a custom command template using {prompt} and {mcp_config}
 * @param {{ prompt: string, mcpConfigPath: string, recordDir: string, model?: string }} o
 * @returns {{ cmd: string, args: string[] }}
 */
export function agentCommand(agent, { prompt, mcpConfigPath, recordDir, model }) {
  switch (agent) {
    case 'claude':
      return {
        cmd: 'claude',
        args: ['-p', prompt, '--mcp-config', mcpConfigPath, '--strict-mcp-config',
          '--allowedTools', TOOL_NAMES.map((t) => `mcp__drawing__${t}`).join(','),
          '--output-format', 'json', ...(model ? ['--model', model] : [])],
      };
    case 'codex':
      return {
        cmd: 'codex',
        args: ['exec', '--skip-git-repo-check',
          '-c', `mcp_servers.drawing.command=${toml(process.execPath)}`,
          '-c', `mcp_servers.drawing.args=${toml([SERVER])}`,
          '-c', `mcp_servers.drawing.env={ DRAWING_MCP_RECORD = ${toml(recordDir)} }`,
          '-c', 'approval_policy="never"',
          ...(model ? ['-m', model] : []), prompt],
      };
    case 'scripted':
      return { cmd: process.execPath, args: [SCRIPTED, '--mcp-config', mcpConfigPath, '--prompt', prompt] };
    default: {
      if (!agent.includes('{prompt}')) throw new Error(`Unknown agent "${agent}". Use claude, codex, scripted, or a command template with {prompt} and {mcp_config}.`);
      const [cmd, ...args] = agent.trim().split(/\s+/).map((t) => t.replaceAll('{prompt}', prompt).replaceAll('{mcp_config}', mcpConfigPath));
      return { cmd, args };
    }
  }
}
