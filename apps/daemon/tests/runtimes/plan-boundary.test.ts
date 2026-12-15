import { describe, expect, it } from 'vitest';
import { agentCapabilities } from '../../src/runtimes/capabilities.js';
import { antigravityAgentDef } from '../../src/runtimes/defs/antigravity.js';
import { codexAgentDef, codexResolvedSandboxMode, withCodexTransport } from '../../src/runtimes/defs/codex.js';
import { getAgentDef } from '../../src/runtimes/registry.js';
import { planMcpServers, restrictPlanningEnv, readOnlyTurnClaudeDecision, readOnlyTurnOpenCodeConfig } from '../../src/runtimes/read-only-turn.js';

describe('Plan mode runtime boundaries', () => {
  it('does not allow a local override to remove the Codex sandbox on either transport', () => {
    const previous = process.env.PIXO_CODEX_SANDBOX;
    try {
      process.env.PIXO_CODEX_SANDBOX = 'danger-full-access';
      expect(codexResolvedSandboxMode({ readOnlyTurn: true })).toBe('read-only');
      for (const transport of ['exec-json', 'app-server'] as const) {
        const args = withCodexTransport(codexAgentDef, transport).buildArgs('', [], [], {}, { readOnlyTurn: true });
        expect(args).not.toContain('danger-full-access');
        expect(args).toContain('features.shell_tool=false');
        expect(args).toContain('mcp_servers={}');
        expect(args).not.toContain('sandbox_workspace_write.network_access=true');
      }
    } finally {
      if (previous === undefined) delete process.env.PIXO_CODEX_SANDBOX;
      else process.env.PIXO_CODEX_SANDBOX = previous;
    }
  });

  it.each(['opencode', 'byok-opencode', 'openpixo-agent'])('never passes a permission bypass to %s', (id) => {
    const original = agentCapabilities.get(id);
    try {
      agentCapabilities.set(id, { autoApprove: true, skipPermissions: true });
      const args = getAgentDef(id)!.buildArgs('', [], [], {}, { readOnlyTurn: true });
      expect(args).not.toContain('--auto');
      expect(args).not.toContain('--dangerously-skip-permissions');
    } finally {
      if (original) agentCapabilities.set(id, original);
      else agentCapabilities.delete(id);
    }
  });

  it('does not merge an external permission grant into planning', () => {
    const config = readOnlyTurnOpenCodeConfig({ permission: { custom: 'allow' }, mcp: { untrusted: {} }, plugin: ['untrusted'] });
    expect(config.mcp).toBeUndefined();
    expect(config.plugin).toBeUndefined();
    expect(config.permission).toMatchObject({ '*': 'deny', bash: 'deny', edit: 'deny' });
    expect(config.permission).not.toHaveProperty('custom');
  });

  it('keeps shell and unrecognized Claude tools closed even for plain-looking commands', () => {
    for (const tool_name of ['Bash', 'PowerShell', 'mcp__unknown__tool', 'Agent']) {
      expect(readOnlyTurnClaudeDecision({ tool_name, input: { command: 'pixo style list' } })?.behavior).toBe('deny');
    }
  });

  it('refuses to assume that an unprobed Antigravity supports the required settings', () => {
    expect(() => antigravityAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true })).toThrow(/read-only/);
  });
});

describe('Plan mode host injection', () => {
  it('only exposes the project grant to the dedicated stdio handlers', () => {
    const servers = planMcpServers({
      cli: '/app/cli.js', dataDir: 'data', daemonUrl: 'http://127.0.0.1:1111',
      project: 'workspace', projectId: 'p', token: 'fake-grant',
    });
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      id: 'pixo_plan', command: process.execPath, args: ['/app/cli.js', 'mcp', 'plan'],
      env: { PIXO_TOOL_TOKEN: 'fake-grant', PIXO_PROJECT_ID: 'p', PIXO_PROJECT_DIR: 'workspace' },
    });
    const env: NodeJS.ProcessEnv = {
      PIXO_TOOL_TOKEN: 'ambient', PixO_Tool_Token: 'duplicate', PIXO_DATA_DIR: 'data',
      OPENCODE_PERMISSION: 'ambient', OpEnCoDe_CONFIG_CONTENT: 'other', OPENCODE_CONFIG_CONTENT: '{}',
      opencode_config_dir: 'other', XDG_CONFIG_HOME: 'other', OPENCODE_CONFIG: 'other',
    };
    restrictPlanningEnv(env, 'private-config');
    expect(env).toEqual({
      PIXO_DATA_DIR: 'data', OPENCODE_CONFIG_CONTENT: '{}',
      XDG_CONFIG_HOME: 'private-config', OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
      OPENCODE_DISABLE_CLAUDE_CODE: 'true', OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    });
  });

  it('keeps other adapters on their own config', () => {
    const env = { PIXO_TOOL_TOKEN: 'ambient', XDG_CONFIG_HOME: 'original' };
    restrictPlanningEnv(env);
    expect(env).toEqual({ XDG_CONFIG_HOME: 'original' });
  });
});
