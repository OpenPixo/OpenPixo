import { afterEach, describe, expect, it } from 'vitest';
import { agentCapabilities } from '../../src/runtimes/capabilities.js';
import { claudeAgentDef } from '../../src/runtimes/defs/claude.js';
import { codexAgentDef, codexResolvedSandboxMode } from '../../src/runtimes/defs/codex.js';
import { CHAT_TOOL_OPERATIONS } from '../../src/tool-tokens.js';
import {
  READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS,
  READ_ONLY_TURN_TOOL_OPERATIONS,
  READ_ONLY_TURN_MESSAGE,
  openCodeReadOnlyBashRules,
  readOnlyShellRefusalMessage,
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

  it('resolves the app-server sandbox the same way, and an operator override still wins', () => {
    delete process.env.PIXO_CODEX_SANDBOX;
    expect(codexResolvedSandboxMode({ readOnlyTurn: true })).toBe('read-only');
    expect(codexResolvedSandboxMode()).toBe('workspace-write');
    process.env.PIXO_CODEX_SANDBOX = 'danger-full-access';
    expect(codexResolvedSandboxMode({ readOnlyTurn: true })).toBe('danger-full-access');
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

  // An allow rule such as "Bash" or "Bash(npm *)" in the user's ~/.claude/settings.json or
  // an imported game's .claude/settings.json would otherwise run the command before the host
  // is asked. Claude Code checks ask rules before allow rules, from every settings source.
  it('sends every shell command to the host, whatever allow rules the settings files hold', () => {
    expect(claudeAgentDef.capabilityFlags['--settings']).toBe('settings');
    agentCapabilities.set('claude', { mcpConfig: true, permissionPromptTool: true, settings: true });
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'in-app', readOnlyTurn: true });
    const index = args.indexOf('--settings');
    expect(index).toBeGreaterThan(-1);
    expect(JSON.parse(args[index + 1]!)).toEqual({ permissions: { ask: ['Bash', 'PowerShell'] } });
    expect(args).toContain('--permission-prompt-tool');
  });

  it('removes the shell tools outright from a build that cannot take --settings', () => {
    agentCapabilities.set('claude', { mcpConfig: true, permissionPromptTool: true });
    const args = claudeAgentDef.buildArgs('', [], [], {}, { approvalMode: 'in-app', readOnlyTurn: true });
    expect(args).not.toContain('--settings');
    const disallowed = args[args.indexOf('--disallowedTools') + 1]!.split(',');
    expect(disallowed).toEqual(expect.arrayContaining([...READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS, 'Bash', 'PowerShell']));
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

  // A refused shell command must not read as "everything is blocked": the model then gives up on
  // the concept art it is allowed to make (hosted Flash, 2026-12-11).
  it('tells a refused shell command what still runs, and an edit that the project is read-only', () => {
    const shell = decide('PowerShell', { command: 'Get-ChildItem concept | Select-Object Name' });
    expect(shell).toEqual({ behavior: 'deny', message: readOnlyShellRefusalMessage() });
    expect(readOnlyShellRefusalMessage()).toMatch(/media generate/);
    expect(readOnlyShellRefusalMessage()).not.toMatch(/Get-ChildItem/);
    expect(decide('Write', { file_path: 'a.js', content: '' })).toEqual({ behavior: 'deny', message: READ_ONLY_TURN_MESSAGE });
  });

  it('allows the host CLI, and nothing chained onto it', () => {
    for (const command of [
      '"$PIXO_NODE_BIN" "$PIXO_BIN" media generate --surface image --prompt fox',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list --json',
      'pixo media generate --style pixel-16-bit --prompt "fox, side view"',
    ]) {
      expect(decide('Bash', { command }), command).toMatchObject({ behavior: 'allow', updatedInput: { command } });
    }
    for (const command of [
      '"$PIXO_NODE_BIN" "$PIXO_BIN" media generate --prompt x; rm -rf .',
      'pixo style list && mkdir src',
      'pixo style list > styles.txt',
      'pixo game scaffold --template phaser3-vite',
    ]) {
      expect(decide('Bash', { command })?.behavior, command).toBe('deny');
    }
  });

  // Review 2.5.4, and what a closer look found: each of these runs a second command.
  it('denies substitutions inside double quotes and quoting the shell reads differently', () => {
    for (const [tool, command] of [
      ['Bash', 'pixo media generate --prompt "$(rm -rf .)"'],
      ['Bash', 'pixo media generate --prompt "`rm -rf .`"'],
      ['Bash', '"$PIXO_NODE_BIN" "$PIXO_BIN" style list --tag "x$(touch hacked)"'],
      ['Bash', 'pixo style list \\"; rm -rf .; echo "'],
      ['Bash', 'pixo style list "unterminated $(rm -rf .)'],
      ['Bash', 'pixo style list\nrm -rf .'],
      ['Bash', 'pixo style list\rrm -rf .'],
      ['PowerShell', 'pixo media generate --prompt fox (Remove-Item -Recurse src)'],
      ['PowerShell', 'pixo media generate --prompt "$(Remove-Item -Recurse src)"'],
      ['PowerShell', 'pixo style list "a\\" ; Remove-Item x ; \\"b"'],
      // PowerShell closes a string at a curly quote too.
      ['PowerShell', 'pixo style list "a“; Remove-Item x; “b"'],
      ['PowerShell', "pixo style list 'a’; Remove-Item x; ’b'"],
      ['PowerShell', '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list; Remove-Item x'],
    ] as const) {
      expect(decide(tool, { command })?.behavior, `${tool}: ${command}`).toBe('deny');
    }
  });

  it('still allows ordinary quoting in each shell', () => {
    for (const [tool, command] of [
      ['Bash', 'pixo media generate --prompt "a \\"brave\\" fox, side view"'],
      ['Bash', "pixo media generate --prompt 'fox; side view'"],
      ['Bash', '"${PIXO_NODE_BIN}" "${PIXO_BIN}" media wait task_1 --since 0'],
      ['PowerShell', "pixo media generate --prompt 'it''s a fox'"],
      ['PowerShell', 'pixo media generate --prompt "a ""brave"" fox"'],
      ['PowerShell', '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list --json'],
    ] as const) {
      expect(decide(tool, { command })?.behavior, `${tool}: ${command}`).toBe('allow');
    }
  });

  it('allows looking at an image and the quoted PowerShell form', () => {
    for (const [tool, command] of [
      ['Bash', '"$PIXO_NODE_BIN" "$PIXO_BIN" look concept/style-1.png --question "Is the HUD text readable?"'],
      ['PowerShell', '& $env:PIXO_NODE_BIN $env:PIXO_BIN look concept/style-1.png --question "Is the HUD text readable?"'],
      ['PowerShell', '& "$env:PIXO_NODE_BIN" "$env:PIXO_BIN" media wait task_1 --since 1'],
    ] as const) {
      expect(decide(tool, { command })?.behavior, `${tool}: ${command}`).toBe('allow');
    }
    expect(decide('PowerShell', { command: '& "$env:PIXO_NODE_BIN" "$env:PIXO_BIN" look a.png --question x; Remove-Item a.png' })?.behavior)
      .toBe('deny');
  });

  // bash reads `$'…'` with backslash escapes, so `\'` does not close it there, while a plain
  // single-quoted string closes at it. Here bash runs `touch hacked`, which the checker read as
  // quoted text up to the final `\'`.
  it('denies the bash quoting forms the checker would read differently', () => {
    for (const command of [
      `"$PIXO_NODE_BIN" "$PIXO_BIN" look a.png --question $'a\\' ' ; touch hacked ; \\'`,
      `pixo look a.png --question $'x'`,
      `pixo look a.png --question $"x"`,
    ]) expect(decide('Bash', { command })?.behavior, command).toBe('deny');
  });

  it('allows a long prompt piped from a single-quoted PowerShell here-string, and nothing hidden in it', () => {
    const cli = '& $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --project $env:PIXO_PROJECT_ID --output concept/a.png --prompt-file -';
    for (const command of [
      `$OutputEncoding = [Text.UTF8Encoding]::new($false)\n@'\nA knight's "brave" fox; $(nothing) runs\n'@ | ${cli}`,
      `@'\nfox\n'@ | ${cli}`,
    ]) expect(decide('PowerShell', { command })?.behavior, command).toBe('allow');
    for (const command of [
      `@'\nfox\n'@; Remove-Item src\n'@ | ${cli}`,
      `@"\n$(Remove-Item src)\n"@ | ${cli}`,
      `@'\nfox\n'@ | Remove-Item src`,
    ]) expect(decide('PowerShell', { command })?.behavior, command).toBe('deny');
    // bash has no here-string; there the same text runs the lines after a quote in the prompt.
    expect(decide('Bash', { command: `@'\nfox\n'@ | ${cli}` })?.behavior).toBe('deny');
  });

  it('leaves other tools to the normal approval the user sees', () => {
    expect(decide('WebSearch', { query: 'x' })).toBeNull();
    expect(decide('mcp__server__tool', {})).toBeNull();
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
  it('denies edits and the shell; the guard plugin brings back only the host CLI and read-only probes', () => {
    const permission = readOnlyTurnOpenCodeConfig().permission as Record<string, unknown>;
    expect(permission.edit).toBe('deny');
    expect(permission.bash).toBe('deny');
    expect(Object.entries(openCodeReadOnlyBashRules())[0]).toEqual(['*', 'deny']);
  });

  /**
   * OpenCode's table, matched the way OpenCode 1.18.35 matches it (`Wildcard.match`): `*` is
   * any text, `?` one character, a trailing ` *` also matches nothing, case is ignored, and
   * the last matching rule wins. Judged against the whole command, the strictest reading, so
   * a rule that is safe here is safe however OpenCode splits a command line.
   */
  function openCodeDecision(command: string): string {
    const bash = openCodeReadOnlyBashRules();
    let decision = 'ask';
    for (const [pattern, action] of Object.entries(bash)) {
      let source = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      if (source.endsWith(' .*')) source = `${source.slice(0, -3)}( .*)?`;
      if (new RegExp(`^${source}$`, 'si').test(command.replaceAll('\\', '/'))) decision = action;
    }
    return decision;
  }

  // 2026-12-11 hosted run on Windows: OpenCode's shell there is PowerShell, the agent wrote
  // the form the prompt gives for it, and every one of these was refused, so the picked style
  // was never recorded, `media wait` never ran and the agent could not look at its samples.
  it('allows the PowerShell form the prompt names for the same subcommands', () => {
    for (const command of [
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN media wait c0a631bc-8ade-472f-9d7e-6d2149129698 --since 1',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style reference $env:PIXO_PROJECT_ID concept/style-1.png',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style set $env:PIXO_PROJECT_ID chibi-cute',
      '& "$env:PIXO_NODE_BIN" "$env:PIXO_BIN" media wait c0a631bc --since 1',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --project $env:PIXO_PROJECT_ID --surface image --output concept/style-1.png',
    ]) expect(openCodeDecision(command), command).toBe('allow');
    for (const command of [
      '& $env:PIXO_NODE_BIN -e "require(\'fs\').rmSync(\'src\', { recursive: true })" $env:PIXO_BIN',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN game scaffold --template phaser3-vite',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list & Remove-Item -Recurse src',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list; Remove-Item -Recurse src',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list | Set-Content styles.txt',
      '& Remove-Item -Recurse src',
      '&& pixo style list',
    ]) expect(openCodeDecision(command), command).toBe('deny');
  });

  // The same run: `pixo look` is how the OpenPixo-credits agent sees a picture. Its token may
  // already look on a read-only turn (`image:look`); the shell rules left the command out.
  it('lets the agent look at an image in every form', () => {
    for (const command of [
      '"$PIXO_NODE_BIN" "$PIXO_BIN" look concept/style-2.png --question "Is any HUD text cut off?"',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN look concept/style-2.png --question "Is any HUD text cut off?"',
      'pixo look concept/style-1.png --prompt-file question.txt',
    ]) expect(openCodeDecision(command), command).toBe('allow');
    expect(openCodeDecision('pixo look concept/a.png --question x > answer.txt')).toBe('deny');
  });

  it('allows only the host CLI and read-only probes, with nothing chained or redirected', () => {
    for (const command of [
      '"$PIXO_NODE_BIN" "$PIXO_BIN" media generate --surface image --prompt fox',
      '"$PIXO_NODE_BIN" "$PIXO_BIN" style list',
      'pixo recipe list --json',
      'ls',
      'ls -la assets',
      'git status',
      'cat README.md',
    ]) expect(openCodeDecision(command), command).toBe('allow');
    for (const command of [
      'rm -rf src # $PIXO_BIN',
      '"$PIXO_NODE_BIN" -e "require(\'fs\').rmSync(\'src\', { recursive: true })" "$PIXO_BIN"',
      'cp evil.js "$PIXO_BIN"',
      '"$PIXO_NODE_BIN" "$PIXO_BIN" game scaffold --template phaser3-vite',
      'lsof',
      'ls; rm -rf src',
      'ls && rm -rf src',
      'ls $(rm -rf src)',
      'ls `rm -rf src`',
      'cat README.md > index.html',
      'ls | tee out.txt',
      'git log\nrm -rf src',
      'pixo style list & rm -rf src',
    ]) expect(openCodeDecision(command), command).toBe('deny');
  });

  it('merges with provider config and keeps the run\'s directory grants', () => {
    const merged = readOnlyTurnOpenCodeConfig({ provider: { x: {} }, permission: { webfetch: 'allow' } });
    expect(merged.provider).toEqual({ x: {} });
    expect((merged.permission as Record<string, unknown>).webfetch).toBe('allow');
    const content = JSON.parse(buildOpenCodeMcpConfigContent([], {}, { allowedDirectories: ['/game'], extraConfig: merged })!);
    expect(content.permission.edit).toBe('deny');
    expect(content.permission.external_directory).toBeDefined();
  });
});
