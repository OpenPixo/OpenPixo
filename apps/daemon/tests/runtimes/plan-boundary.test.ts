import { describe, expect, it } from 'vitest';
import { composeGameSystemPrompt } from '../../src/game/prompt.js';
import { agentCapabilities } from '../../src/runtimes/capabilities.js';
import { antigravityAgentDef } from '../../src/runtimes/defs/antigravity.js';
import { codexAgentDef, codexResolvedSandboxMode, withCodexTransport } from '../../src/runtimes/defs/codex.js';
import { getAgentDef } from '../../src/runtimes/registry.js';
import {
  planMcpServers, readOnlyTurnClaudeDecision, readOnlyTurnHasPlanTool, readOnlyTurnOpenCodeConfig, restrictPlanningEnv,
} from '../../src/runtimes/read-only-turn.js';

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

describe('Plan mode host planning tool', () => {
  const run = { toolToken: 'fake-grant', cwd: 'workspace', projectId: 'p' };

  it.each(['claude', 'opencode', 'byok-opencode', 'openpixo-agent'])('gives %s the run-scoped pixo_plan server', (id) => {
    expect(readOnlyTurnHasPlanTool({ def: getAgentDef(id)!, ...run })).toBe(true);
  });

  it('gives Codex the server only on the app-server transport', () => {
    expect(readOnlyTurnHasPlanTool({ def: withCodexTransport(codexAgentDef, 'app-server'), ...run })).toBe(true);
    expect(readOnlyTurnHasPlanTool({ def: withCodexTransport(codexAgentDef, 'exec-json'), ...run })).toBe(false);
  });

  // 毒茶 run D3 (2026-12-17). agy 1.5.32 takes MCP servers only from config files and
  // ranks Deny > Ask > Allow with no exclusion, so `mcp(*)` cannot spare one server
  // (docs/agent-adapters.md). Its planning prompt must not promise the tool.
  it('gives Antigravity no server and keeps every MCP call denied', () => {
    expect(readOnlyTurnHasPlanTool({ def: antigravityAgentDef, ...run })).toBe(false);
    agentCapabilities.set('antigravity', { settings: true });
    try {
      const args = antigravityAgentDef.buildArgs('', [], [], {}, { readOnlyTurn: true });
      const settings = JSON.parse(args[args.indexOf('--settings') + 1]!);
      expect(settings.permissions.deny).toContain('mcp(*)');
      expect(settings.permissions.allow).toBeUndefined();
    } finally {
      agentCapabilities.delete('antigravity');
    }
  });

  it('tells an Antigravity planning turn that the samples come in stage 1, not to call pixo_plan', () => {
    const draft = (planTool: boolean) => composeGameSystemPrompt({
      agentId: 'antigravity', streamFormat: antigravityAgentDef.streamFormat, baseDir: '/game', planTool,
      gamePlan: { status: 'planning' }, mediaExecution: { mode: 'enabled', usableProviders: ['codex-cli'] } as never,
    });
    const withoutTool = draft(readOnlyTurnHasPlanTool({ def: antigravityAgentDef, ...run }));
    expect(withoutTool).not.toContain('pixo_plan');
    expect(withoutTool).toMatch(/stage 1 begins by making 2 or 3 style samples/);
    expect(draft(true)).toContain('pixo_plan');
  });

  it('gives no server without the run grant, a folder and a project', () => {
    const def = getAgentDef('claude')!;
    expect(readOnlyTurnHasPlanTool({ def, ...run, toolToken: null })).toBe(false);
    expect(readOnlyTurnHasPlanTool({ def, ...run, cwd: null })).toBe(false);
    expect(readOnlyTurnHasPlanTool({ def, ...run, projectId: null })).toBe(false);
  });
});

describe('Plan mode host injection', () => {
  it('only exposes the project grant to the dedicated stdio handlers', () => {
    const servers = planMcpServers({
      cli: '/app/cli.js', dataDir: 'data', daemonUrl: 'http://127.0.0.1:1111',
      project: 'workspace', projectId: 'p', token: 'fake-grant', skillsFile: 'run/plan-skills.json',
    });
    expect(servers).toHaveLength(1);
    expect(servers[0]).toMatchObject({
      id: 'pixo_plan', command: process.execPath, args: ['/app/cli.js', 'mcp', 'plan'],
      env: { PIXO_TOOL_TOKEN: 'fake-grant', PIXO_PROJECT_ID: 'p', PIXO_PROJECT_DIR: 'workspace', PIXO_PLAN_SKILLS: 'run/plan-skills.json' },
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
