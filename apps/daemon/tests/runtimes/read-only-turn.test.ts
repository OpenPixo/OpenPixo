import { afterEach, describe, expect, it } from 'vitest';
import { agentCapabilities } from '../../src/runtimes/capabilities.js';
import { claudeAgentDef } from '../../src/runtimes/defs/claude.js';
import { codexAgentDef, codexResolvedSandboxMode } from '../../src/runtimes/defs/codex.js';
import { CHAT_TOOL_OPERATIONS } from '../../src/tool-tokens.js';
import {
  READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS,
  READ_ONLY_TURN_TOOL_OPERATIONS,
  readOnlyTurnClaudeDecision,
  readOnlyTurnOpenCodeConfig,
} from '../../src/runtimes/read-only-turn.js';
import { buildOpenCodeMcpConfigContent } from '../../src/mcp-config.js';

const originalClaude = agentCapabilities.get('claude');
const originalSandbox = process.env.PIXO_CODEX_SANDBOX;
afterEach(() => {
  if (originalClaude) agentCapabilities.set('claude', originalClaude);
  else agentCapabilities.delete('claude');
  if (originalSandbox === undefined) delete process.env.PIXO_CODEX_SANDBOX;
  else process.env.PIXO_CODEX_SANDBOX = originalSandbox;
});

describe('Codex on a read-only turn', () => {
  it('asks for the read-only sandbox on a new thread', () => {
    const args = codexAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true });
    expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(args.join(' ')).not.toContain('workspace-write');
  });

  it('asks for it on a resumed thread, where --sandbox is rejected', () => {
    const args = codexAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true, resumeSessionId: 'thread-1' });
    expect(args).not.toContain('--sandbox');
    expect(args).toContain('sandbox_mode="read-only"');
  });

  it('keeps workspace-write on an ordinary turn', () => {
    const args = codexAgentDef.buildArgs('', [], [], {}, {});
    expect(args[args.indexOf('--sandbox') + 1]).toBe('workspace-write');
  });

  it('resolves the app-server sandbox the same way, even with an operator override', () => {
    delete process.env.PIXO_CODEX_SANDBOX;
    expect(codexResolvedSandboxMode({ readOnlyTurn: true })).toBe('read-only');
    expect(codexResolvedSandboxMode()).toBe('workspace-write');
    process.env.PIXO_CODEX_SANDBOX = 'danger-full-access';
    expect(codexResolvedSandboxMode({ readOnlyTurn: true })).toBe('read-only');
  });
});

describe('Claude Code on a read-only turn', () => {
  it('removes the edit tools and keeps the host deciding through the approval tool', () => {
    agentCapabilities.set('claude', { mcpConfig: true, permissionPromptTool: true, settings: true });
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'in-app', readOnlyTurn: true });
    expect(args[args.indexOf('--disallowedTools') + 1]).toBe(READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS.join(','));
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) expect(READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS).toContain(tool);
    expect(args).toContain('--permission-prompt-tool');
    expect(args).not.toContain('bypassPermissions');
  });

  it('keeps a closed built-in tool list and ignores inherited servers and settings', () => {
    for (const settings of [false, true]) {
      agentCapabilities.set('claude', { mcpConfig: true, permissionPromptTool: true, settings });
      const args = claudeAgentDef.buildArgs('', [], ['D:/other'], {}, { readOnlyTurn: true });
      expect(args).toContain('--strict-mcp-config');
      expect(args[args.indexOf('--setting-sources') + 1]).toBe('');
      expect(args[args.indexOf('--tools') + 1]).toEqual('TodoWrite');
      expect(args).not.toContain('--add-dir');
      expect(args[args.indexOf('--disallowedTools') + 1]!.split(',')).toEqual(expect.arrayContaining(['Bash', 'PowerShell', 'Write', 'Agent']));
    }
  });
  it('adds no settings to an ordinary turn', () => {
    agentCapabilities.set('claude', { mcpConfig: true, permissionPromptTool: true, settings: true });
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'in-app' });
    expect(args).not.toContain('--settings');
  });

  it('never bypasses permissions, even when approvals are skipped or unsupported', () => {
    agentCapabilities.set('claude', {});
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'skip', readOnlyTurn: true });
    expect(args.slice(-2)).toEqual(['--permission-mode', 'default']);
  });

  it('leaves an ordinary turn alone', () => {
    agentCapabilities.set('claude', {});
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'skip' });
    expect(args).not.toContain('--disallowedTools');
    expect(args.slice(-2)).toEqual(['--permission-mode', 'bypassPermissions']);
  });

  const decide = (tool_name: string, input: Record<string, unknown>) => readOnlyTurnClaudeDecision({ tool_name, input });

  it('denies edit tools and shell commands with a reason the model can act on', () => {
    for (const [tool, input] of [
      ['Write', { file_path: 'a.js', content: '' }],
      ['Bash', { command: 'npm create vite@latest' }],
      ['Bash', { command: 'mkdir src' }],
      ['PowerShell', { command: 'New-Item a.txt' }],
    ] as const) {
      const decision = decide(tool, input as Record<string, unknown>);
      expect(decision?.behavior, tool).toBe('deny');
      expect(decision && 'message' in decision ? decision.message : '').toMatch(/plan/i);
    }
  });

  it('restricts all requests to the trusted planning server and local todo tool', () => {
    for (const tool of ['mcp__pixo_plan__plan', 'TodoWrite']) {
      expect(decide(tool, { action: 'list' })).toEqual({ behavior: 'allow', updatedInput: { action: 'list' } });
    }
    for (const tool of ['WebSearch', 'Bash', 'PowerShell', 'Agent', 'Write', 'mcp__other__plan']) {
      expect(decide(tool, { command: 'pixo style list' })?.behavior).toBe('deny');
    }
  });
});
describe('the tool token on a read-only turn', () => {
  it('can read and make concept art, and nothing else that changes the project', () => {
    for (const operation of ['asset:edit', 'asset:grid', 'asset:tag', 'checkpoint:write', 'game:scaffold', 'game:tuning:write', 'media:scaffold']) {
      expect(READ_ONLY_TURN_TOOL_OPERATIONS).not.toContain(operation);
    }
    expect(READ_ONLY_TURN_TOOL_OPERATIONS).toContain('media:generate');
    expect(READ_ONLY_TURN_TOOL_OPERATIONS).toContain('approvals:request');
    for (const operation of READ_ONLY_TURN_TOOL_OPERATIONS) expect(CHAT_TOOL_OPERATIONS).toContain(operation);
  });
});

describe('OpenCode on a read-only turn', () => {
  it('keeps the provider and removes user grants, even without the plugin', () => {
    const merged = readOnlyTurnOpenCodeConfig({ provider: { x: {} }, permission: { webfetch: 'allow' } });
    expect(merged.provider).toEqual({ x: {} });
    const content = JSON.parse(buildOpenCodeMcpConfigContent([], {}, { extraConfig: merged })!);
    expect(content.permission).toMatchObject({ '*': 'deny', edit: 'deny', bash: 'deny', external_directory: 'deny', pixo_plan_plan: 'allow' });
    expect(content.permission.webfetch).toBeUndefined();
  });
});
