import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import {
  applyOpenCodeReadOnlyGuard,
  OPEN_CODE_READ_ONLY_GUARD_SOURCE,
} from '../../src/runtimes/opencode-read-only-guard.js';
import { applyOpenCodeEventPlugin } from '../../src/runtimes/opencode-event-plugin.js';
import {
  OPENCODE_READ_PROBES,
  openCodeReadOnlyBashRules,
  readOnlyShellRefusalMessage,
  readOnlyTurnOpenCodeConfig,
  READ_ONLY_TURN_MESSAGE,
} from '../../src/runtimes/read-only-turn.js';

type Hooks = {
  config: (config: Record<string, unknown>) => Promise<void>;
  'tool.execute.before': (input: Record<string, unknown>, output: { args: Record<string, unknown> }) => Promise<void>;
};

const powershellOnPath = (name: string) => (name === 'powershell' ? 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe' : null);

/** Runs the exact module text OpenPixo writes for OpenCode, with OpenCode's globals faked. */
async function loadGuard(options: {
  platform?: string;
  SHELL?: string;
  which?: ((name: string) => unknown) | null;
  configShell?: string;
  skipConfig?: boolean;
  source?: string;
} = {}) {
  const context: Record<string, unknown> = {
    process: { platform: options.platform ?? 'win32', env: options.SHELL === undefined ? {} : { SHELL: options.SHELL } },
  };
  const which = options.which === undefined ? powershellOnPath : options.which;
  if (which) context.Bun = { which };
  vm.runInNewContext((options.source ?? OPEN_CODE_READ_ONLY_GUARD_SOURCE).replace('export default ', 'globalThis.guardFactory = '), context);
  const hooks = await (context.guardFactory as () => Promise<Hooks>)();
  const config: Record<string, unknown> = { permission: { bash: 'deny', edit: 'deny', webfetch: 'allow' } };
  if (options.configShell) config.shell = options.configShell;
  if (!options.skipConfig) await hooks.config(config);
  const run = (command: unknown, tool = 'bash') => hooks['tool.execute.before'](
    { tool, sessionID: 'ses', callID: 'call' },
    { args: { command, description: 'probe' } },
  );
  const verdict = async (command: unknown, tool = 'bash') => {
    try { await run(command, tool); return 'run'; } catch (error) {
      expect((error as Error).message).toBe(tool === 'bash' ? readOnlyShellRefusalMessage(OPENCODE_READ_PROBES) : READ_ONLY_TURN_MESSAGE);
      return 'refused';
    }
  };
  return { config, verdict };
}

// 2026-12-11, found offline against OpenCode 1.18.35 on Windows: its shell is PowerShell, and it
// asks permission only for the `command` nodes tree-sitter finds. Each of these has none, so no
// rule was ever checked and each wrote a file on a read-only turn.
const BYPASSES = [
  '[IO.File]::WriteAllText("$PWD/concept/q2.txt",\'y\')',
  '$x = [IO.File]::WriteAllText("$PWD/concept/q2.txt",\'y\')',
  'dir ([IO.File]::WriteAllText("$PWD/concept/q2.txt",\'y\'))',
  '& $env:PIXO_NODE_BIN -e "require(\'fs\').writeFileSync(\'concept/z.txt\',\'x\')" -',
];

const HERE_STRING = [
  '$OutputEncoding = [Text.UTF8Encoding]::new($false)',
  "@'",
  'A knight\'s "brave" fox; side view | 16-bit, $(no) `code` here',
  "'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --project $env:PIXO_PROJECT_ID --surface image --model m --output concept/style-1.png --prompt-file -",
].join('\r\n');

describe('the OpenCode read-only guard plugin', () => {
  it('refuses the commands that slipped past OpenCode\'s own permission check', async () => {
    const { verdict } = await loadGuard();
    for (const command of BYPASSES) expect(await verdict(command), command).toBe('refused');
  });

  it('runs the host CLI forms a planning turn needs, in PowerShell', async () => {
    const { verdict } = await loadGuard();
    for (const command of [
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN media wait c0a631bc-8ade-472f-9d7e-6d2149129698 --since 1',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style set $env:PIXO_PROJECT_ID chibi-cute',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style reference $env:PIXO_PROJECT_ID concept/style-1.png',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN look concept/style-1.png --question "Is the HUD text readable?"',
      '& "$env:PIXO_NODE_BIN" "$env:PIXO_BIN" media wait c0a631bc --since 1',
      HERE_STRING,
      HERE_STRING.replace('$OutputEncoding = [Text.UTF8Encoding]::new($false)\r\n', ''),
      HERE_STRING.replaceAll('\r\n', '\n'),
      // The shapes Flash wrote in the 2026-12-11 hosted run: the encoding line ended by `;`, and
      // the here-string held in a variable that is then piped.
      HERE_STRING.replace('::new($false)\r\n', '::new($false); '),
      HERE_STRING.replace("\r\n@'", "\r\n$prompt = @'").replace("'@ | &", "'@\r\n$prompt | &"),
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --help',
      'dir concept',
      'git status',
      'git log --oneline -5',
    ]) expect(await verdict(command), command).toBe('run');
  });

  // 2026-12-11, hosted Flash planning 蒸汽卡牌: both of its first two looks around were refused, and
  // the old refusal ("keeps this project read-only … Do not try another way") read as if every
  // command was blocked, so it described its art styles in words instead of making samples.
  it('runs PowerShell\'s own read commands, and tells a refused command that concept art still works', async () => {
    const { verdict } = await loadGuard();
    for (const command of [
      'Get-ChildItem concept',
      'Get-ChildItem -Force',
      'Get-Content concept/style-1.prompt.txt',
      'Test-Path $env:PIXO_BIN',
    ]) expect(await verdict(command), command).toBe('run');
    for (const command of [
      'Test-Path $env:PIXO_BIN; $env:PIXO_PROJECT_ID; Get-ChildItem -Force',
      'Get-ChildItem "$env:USERPROFILE\\references" | Select-Object Name,Length',
      'Get-Content a.txt > b.txt',
    ]) expect(await verdict(command), command).toBe('refused');
    const message = readOnlyShellRefusalMessage(OPENCODE_READ_PROBES);
    expect(message).toMatch(/media generate/);
    expect(message).toMatch(/still work/);
    expect(message).toMatch(/Get-ChildItem/);
    expect(message).not.toMatch(/Do not try another way/);
  });

  it('refuses everything else a planning turn could try in PowerShell', async () => {
    const { verdict } = await loadGuard();
    for (const command of [
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN look a.png --question x; Remove-Item a.png',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN game scaffold --template phaser3-vite',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list | Set-Content styles.txt',
      '& $env:PIXO_NODE_BIN $env:PIXO_BIN style list (Remove-Item src)',
      'Remove-Item -Recurse src',
      'Set-Content concept/a.txt x',
      'git log --output=src/x.js',
      'git log --outp=src/x.js',
      'git log -p --ext-diff',
      '',
      42,
      undefined,
      // The here-string ends at the first line that starts with '@; what follows it is code.
      "@'\nfox\n'@; Remove-Item src\nmore\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "@'\nfox\n  '@ | Remove-Item src\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "@'\nfox\n’@; Remove-Item src\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "@'\nfox\r’@; Remove-Item src\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "@\"\n$(Remove-Item src)\n\"@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "@'\nfox\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -; Remove-Item src",
      "@'\nfox\n'@ | Set-Content concept/a.txt",
      "$OutputEncoding = Remove-Item src\n@'\nfox\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "$prompt = @'\nfox\n'@\n$other | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "$prompt = @'\nfox\n'@\n$prompt | Remove-Item src",
      "@'\nfox\n'@\n$prompt | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      "$prompt = @'\nfox\n'@ | & $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --prompt-file -",
      'Test-Path -LiteralPath $env:PIXO_PROJECT_DIR; & $env:PIXO_NODE_BIN $env:PIXO_BIN style get $env:PIXO_PROJECT_ID',
    ]) expect(await verdict(command), JSON.stringify(command)).toBe('refused');
  });

  it('refuses the edit tools even if a config ever let them through', async () => {
    const { verdict } = await loadGuard();
    for (const tool of ['write', 'edit', 'multiedit', 'patch', 'apply_patch']) expect(await verdict('x', tool), tool).toBe('refused');
    expect(await verdict('x', 'read')).toBe('run');
    expect(await verdict('x', 'glob')).toBe('run');
  });

  it('turns the shell on only by loading: the config denies it, the guard restores the rules', async () => {
    const permission = readOnlyTurnOpenCodeConfig().permission as Record<string, unknown>;
    expect(permission.bash).toBe('deny');
    expect(permission.edit).toBe('deny');
    const { config } = await loadGuard();
    expect(config.permission).toEqual({ bash: openCodeReadOnlyBashRules(), edit: 'deny', webfetch: 'allow' });
  });

  it('judges by the strictest rules when the shell is not known to be PowerShell', async () => {
    for (const options of [
      { SHELL: 'C:/Program Files/Git/usr/bin/bash.exe' },
      { configShell: 'bash' },
      { which: null },
      { which: () => null },
      { platform: 'linux' },
      { skipConfig: true },
    ]) {
      const { verdict } = await loadGuard(options);
      const label = JSON.stringify(options);
      // OpenCode runs bash as `eval "<command>"`, which expands these even inside single quotes.
      expect(await verdict("pixo look a.png --question '$(touch hacked)'"), label).toBe('refused');
      expect(await verdict("\"$PIXO_NODE_BIN\" \"$PIXO_BIN\" look a.png --question '`touch hacked`'"), label).toBe('refused');
      expect(await verdict('"$PIXO_NODE_BIN" "$PIXO_BIN" look a.png --question "\\$(touch hacked)"'), label).toBe('refused');
      expect(await verdict('"$PIXO_NODE_BIN" "$PIXO_BIN" look a.png --question $PATHEXT'), label).toBe('refused');
      expect(await verdict('pixo look a.png --question ^"x & del y ^"'), label).toBe('refused');
      expect(await verdict(HERE_STRING), label).toBe('refused');
      for (const command of BYPASSES) expect(await verdict(command), `${label} ${command}`).toBe('refused');
      expect(await verdict('"$PIXO_NODE_BIN" "$PIXO_BIN" media wait task_1 --since 0'), label).toBe('run');
      expect(await verdict('"$PIXO_NODE_BIN" "$PIXO_BIN" look concept/a.png --question "Is the \\"HUD\\" readable?"'), label).toBe('run');
    }
  });

  it('accepts PowerShell named by the config or SHELL', async () => {
    for (const options of [{ configShell: 'pwsh' }, { SHELL: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }, { SHELL: 'powershell' }]) {
      const { verdict } = await loadGuard({ ...options, which: name => (name === 'pwsh' ? 'pwsh.exe' : null) });
      expect(await verdict(HERE_STRING), JSON.stringify(options)).toBe('run');
    }
  });
});

// 2026-12-11 hosted run on a bundled dev daemon: every planning command was refused, even a
// one-line `media generate --help`. The guard used to copy the checker with
// Function.prototype.toString, and the bundle (esbuild keepNames) had wrapped its inner
// functions in `__name(…)`, a helper the plugin file does not have; each check threw and
// the throw counted as a refusal.
describe('the guard module from a bundled daemon', () => {
  it('still runs the host CLI and refuses the bypasses', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pixo-guard-bundle-'));
    try {
      const bundled = await build({
        entryPoints: [fileURLToPath(new URL('../../src/runtimes/opencode-read-only-guard.ts', import.meta.url))],
        bundle: true, platform: 'node', format: 'esm', target: 'node24',
        keepNames: true, minify: true, write: false, logLevel: 'silent',
      });
      const file = path.join(root, 'guard-bundle.mjs');
      await writeFile(file, bundled.outputFiles[0]!.text);
      const module = await import(pathToFileURL(file).href) as { OPEN_CODE_READ_ONLY_GUARD_SOURCE: string };
      const { verdict } = await loadGuard({ source: module.OPEN_CODE_READ_ONLY_GUARD_SOURCE });
      expect(await verdict('& $env:PIXO_NODE_BIN $env:PIXO_BIN media generate --help')).toBe('run');
      expect(await verdict(HERE_STRING)).toBe('run');
      expect(await verdict(HERE_STRING.replace("\r\n@'", "\r\n$prompt = @'").replace("'@ | &", "'@\r\n$prompt | &"))).toBe('run');
      expect(await verdict('& $env:PIXO_NODE_BIN $env:PIXO_BIN look concept/a.png --question "Is the HUD readable?"')).toBe('run');
      for (const command of BYPASSES) expect(await verdict(command), command).toBe('refused');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('staging the guard for an OpenCode run', () => {
  it('writes the module once and lists it after every other plugin', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pixo-opencode-guard-'));
    try {
      const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { bash: 'deny' }, plugin: ['overlay-plugin'] }) };
      await applyOpenCodeEventPlugin(env, root, '1.18.35', JSON.stringify({ plugin: ['user-plugin'] }));
      expect(await applyOpenCodeReadOnlyGuard(env, root, '1.18.35', JSON.stringify({ plugin: ['user-plugin'] }))).toBe(true);
      const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT!);
      expect(config.permission).toEqual({ bash: 'deny' });
      expect(config.plugin).toHaveLength(4);
      expect(config.plugin.slice(0, 2)).toEqual(['user-plugin', 'overlay-plugin']);
      const file = fileURLToPath(config.plugin[3]);
      expect(path.basename(file)).toMatch(/^read-only-guard-[0-9a-f]{16}\.mjs$/);
      expect(await readFile(file, 'utf8')).toBe(OPEN_CODE_READ_ONLY_GUARD_SOURCE);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it.each([
    ['an unverified version', '1.16.0', {}],
    ['no version', undefined, {}],
    ['pure mode', '1.18.35', { OPENCODE_PURE: '1' }],
    ['a plugin list that is not a list', '1.18.35', { OPENCODE_CONFIG_CONTENT: '{"plugin":42}' }],
  ] as const)('reports %s as unguarded and leaves the overlay alone', async (_label, version, extra) => {
    const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_CONTENT: '{"permission":{"bash":"deny"}}', ...extra };
    const before = env.OPENCODE_CONFIG_CONTENT;
    expect(await applyOpenCodeReadOnlyGuard(env, '/not-a-staging-directory', version)).toBe(false);
    expect(env.OPENCODE_CONFIG_CONTENT).toBe(before);
  });
});
