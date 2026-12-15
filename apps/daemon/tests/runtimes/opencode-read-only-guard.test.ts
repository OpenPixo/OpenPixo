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
  OPEN_CODE_PLAN_PERMISSIONS,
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
      expect((error as Error).message).toBe(READ_ONLY_TURN_MESSAGE);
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

  it('only accepts host planning operations on every shell, even before config', async () => {
    for (const options of [{}, { platform: 'linux' }, { configShell: 'bash' }, { configShell: 'pwsh' }, { skipConfig: true }]) {
      const { config, verdict } = await loadGuard(options);
      if (!options.skipConfig) expect(config.permission).toEqual(OPEN_CODE_PLAN_PERMISSIONS);
      for (const command of ['pixo style list', 'git status', 'Get-Content file', HERE_STRING, ...BYPASSES]) {
        expect(await verdict(command), command).toBe('refused');
      }
      for (const tool of ['write', 'edit', 'apply_patch', 'mcp_server', 'webfetch', 'read', 'glob', 'constructor']) {
        expect(await verdict('x', tool), tool).toBe('refused');
      }
      for (const tool of ['pixo_plan_plan', 'todowrite']) expect(await verdict('x', tool)).toBe('run');
    }
  });
});
describe('the guard module from a bundled daemon', () => {
  it('still permits the planning tool and refuses shell commands', async () => {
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
      expect(await verdict('x', 'pixo_plan_plan')).toBe('run');
      expect(await verdict(HERE_STRING)).toBe('refused');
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
      expect(await applyOpenCodeReadOnlyGuard(env, root, '1.18.35')).toBe(true);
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
