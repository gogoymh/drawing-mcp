import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentCommand, drawPrompt, mcpConfig, SERVER, TOOL_NAMES } from '../bench/agents.js';
import { TOOLS } from '../src/tools.js';

const prompt = drawPrompt('a blue whale', { width: 320, height: 240, outPng: '/runs/01/agent.png' });

test('the prompt carries the query, canvas size and save path', () => {
  assert.match(prompt, /"a blue whale"/);
  assert.match(prompt, /width 320, height 240/);
  assert.match(prompt, /save_canvas with path "\/runs\/01\/agent\.png"/);
  assert.match(prompt, /view_canvas/);
});

test('MCP config starts this server recording into the run folder', () => {
  const s = mcpConfig('/runs/01').mcpServers.drawing;
  assert.equal(s.command, process.execPath);
  assert.deepEqual(s.args, [SERVER]);
  assert.equal(s.env.DRAWING_MCP_RECORD, '/runs/01');
  assert.deepEqual([...TOOL_NAMES].sort(), TOOLS.map((t) => t.name).sort(), 'every server tool is allowed');
});

test('claude runs headless with only the drawing tools allowed', () => {
  const { cmd, args } = agentCommand('claude', { prompt, mcpConfigPath: '/runs/01/mcp.json', recordDir: '/runs/01', model: 'sonnet' });
  assert.equal(cmd, 'claude');
  assert.equal(args[args.indexOf('-p') + 1], prompt);
  assert.equal(args[args.indexOf('--mcp-config') + 1], '/runs/01/mcp.json');
  assert.ok(args.includes('--strict-mcp-config'));
  const allowed = args[args.indexOf('--allowedTools') + 1].split(',');
  assert.equal(allowed.length, TOOL_NAMES.length);
  assert.ok(allowed.every((t) => t.startsWith('mcp__drawing__')));
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
});

test('codex gets the server, its record folder and the prompt through -c overrides', () => {
  const { cmd, args } = agentCommand('codex', { prompt, mcpConfigPath: '/runs/01/mcp.json', recordDir: '/runs/01' });
  assert.equal(cmd, 'codex');
  assert.equal(args[0], 'exec');
  assert.equal(args[args.length - 1], prompt);
  assert.ok(args.includes(`mcp_servers.drawing.args=${JSON.stringify([SERVER])}`));
  assert.ok(args.includes('mcp_servers.drawing.env={ DRAWING_MCP_RECORD = "/runs/01" }'));
  assert.ok(!args.includes('-m'));
});

test('custom templates fill {prompt} and {mcp_config}; unknown names are rejected', () => {
  const { cmd, args } = agentCommand('gemini --mcp {mcp_config} -p {prompt}', { prompt, mcpConfigPath: '/c.json', recordDir: '/r' });
  assert.equal(cmd, 'gemini');
  assert.deepEqual(args, ['--mcp', '/c.json', '-p', prompt]);
  assert.throws(() => agentCommand('grok', { prompt, mcpConfigPath: '/c.json', recordDir: '/r' }), /Unknown agent/);
});
