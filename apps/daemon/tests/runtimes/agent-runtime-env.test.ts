import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  createAgentRuntimeEnv,
  createAgentRuntimeToolPrompt,
  createDaemonDataDirConfiguredAgentEnv,
  createOpenPixoToolEnv,
  resolveOpenPixoNodeBin,
} from '../../src/server.js';
import { applyAgentLaunchEnv } from '../../src/runtimes/launch.js';
import { spawnEnvForAgent, spawnEnvForAgentAsync } from '../../src/runtimes/env.js';
import { withPlatform } from './helpers/test-helpers.js';

describe('agent runtime tool environment', () => {
  it('does not hand an agent the mode the packaged daemon runs in, but keeps one the user set for it', () => {
    for (const agentId of ['codex', 'claude', 'opencode', 'openpixo-agent']) {
      const env = spawnEnvForAgent(agentId, { PATH: '/bin', NODE_ENV: 'production', Node_Env: 'production' });
      expect(Object.keys(env).filter((name) => name.toUpperCase() === 'NODE_ENV'), agentId).toEqual([]);
    }
    expect(spawnEnvForAgent('codex', { PATH: '/bin', NODE_ENV: 'production' }, { NODE_ENV: 'test' }).NODE_ENV).toBe('test');
  });



  it('prefers explicit PIXO_NODE_BIN over the process executable', () => {
    expect(resolveOpenPixoNodeBin({
      env: { PIXO_NODE_BIN: 'C:\\OpenPixo\\resources\\openpixo\\bin\\node.exe' },
      execPath: 'C:\\Users\\Ada\\AppData\\Roaming\\OpenPixo\\en\\hash\\OpenPixo.exe',
      platform: 'win32',
      resourceRoot: null,
    })).toBe('C:\\OpenPixo\\resources\\openpixo\\bin\\node.exe');
  });

  it('resolves the bundled resource node before falling back to process.execPath', () => {
    expect(resolveOpenPixoNodeBin({
      env: {},
      execPath: 'C:\\Users\\Ada\\AppData\\Roaming\\OpenPixo\\en\\hash\\OpenPixo.exe',
      platform: 'win32',
      resourceRoot: 'C:\\Users\\Ada\\AppData\\Local\\Programs\\OpenPixo\\resources\\openpixo',
      exists: (candidate) => candidate.endsWith('\\resources\\openpixo\\bin\\node.exe'),
    })).toBe('C:\\Users\\Ada\\AppData\\Local\\Programs\\OpenPixo\\resources\\openpixo\\bin\\node.exe');
  });

  it('injects daemon URL and run-scoped tool token into agent sessions', () => {
    const env = createAgentRuntimeEnv(
      { PATH: '/bin', PIXO_TOOL_TOKEN: 'stale-token' },
      'http://127.0.0.1:7456',
      { token: 'fresh-token' },
      '/opt/openpixo/bin/node',
    );

    expect(env).toMatchObject({
      PATH: `/opt/openpixo/bin${path.delimiter}/bin`,
      PIXO_DAEMON_URL: 'http://127.0.0.1:7456',
      PIXO_NODE_BIN: '/opt/openpixo/bin/node',
      PIXO_TOOL_TOKEN: 'fresh-token',
    });
  });

  it('merges an opaque environment supplied by the runtime integration seam', () => {
    const inheritedEnvironment = vi.fn(() => ({ PIXO_OPAQUE_CLIENT_CAPABILITY: 'capability' }));
    const baseEnv = { PATH: '/bin' };
    const env = createAgentRuntimeEnv(
      baseEnv,
      'http://127.0.0.1:7456',
      null,
      '/opt/openpixo/bin/node',
      inheritedEnvironment,
    );

    expect(inheritedEnvironment).toHaveBeenCalledWith(baseEnv);
    expect(env.PIXO_OPAQUE_CLIENT_CAPABILITY).toBe('capability');
  });

  it('prepends node binary directory to PATH when not already present', () => {
    const env = createAgentRuntimeEnv(
      { PATH: '/bin' },
      'http://127.0.0.1:7456',
      null,
      '/opt/node/node',
    );

    expect(env.PATH).toBe(`/opt/node${path.delimiter}/bin`);
  });

  it('does not duplicate node binary directory when already present in PATH', () => {
    const env = createAgentRuntimeEnv(
      { PATH: `/opt/node${path.delimiter}/bin` },
      'http://127.0.0.1:7456',
      null,
      '/opt/node/node',
    );

    expect(env.PATH).toBe(`/opt/node${path.delimiter}/bin`);
  });

  it('updates the existing path key in place when the base env uses Windows-style Path casing', () => {
    // Windows GUI launches commonly spread process.env where the search path is
    // stored under 'Path' rather than 'PATH'. The function must read and update
    // that same key so child_process.spawn (which de-duplicates env keys
    // case-insensitively on Windows) does not discard the inherited directories.
    const env = createAgentRuntimeEnv(
      { Path: `/usr/local/bin` },
      'http://127.0.0.1:7456',
      null,
      '/opt/node/node',
    );

    // The original 'Path' key must be updated with the prepended node dir.
    expect(env.Path).toBe(`/opt/node${path.delimiter}/usr/local/bin`);
    // A competing uppercase 'PATH' key must NOT be created alongside it.
    expect(env.PATH).toBeUndefined();
  });

  it('does not leak stale inherited tool tokens when no run token was minted', () => {
    const env = createAgentRuntimeEnv(
      { PATH: '/bin', PIXO_TOOL_TOKEN: 'stale-token' },
      'http://127.0.0.1:7456',
      null,
      '/opt/openpixo/bin/node',
    );

    expect(env.PIXO_DAEMON_URL).toBe('http://127.0.0.1:7456');
    expect(env.PIXO_NODE_BIN).toBe('/opt/openpixo/bin/node');
    expect(env.PIXO_TOOL_TOKEN).toBeUndefined();
  });

  it('does not expose the broad daemon API token to run-scoped agent sessions', () => {
    const env = createAgentRuntimeEnv(
      {
        PATH: '/bin',
        PIXO_API_TOKEN: 'broad-daemon-token',
        Pixo_Api_Token: 'windows-cased-broad-token',
      },
      'http://100.64.0.10:7456',
      { token: 'run-scoped-token' },
      '/opt/openpixo/bin/node',
    );

    expect(env.PIXO_TOOL_TOKEN).toBe('run-scoped-token');
    expect(Object.keys(env).some((key) => key.toUpperCase() === 'PIXO_API_TOKEN')).toBe(false);
  });

  it('normalizes a narrowed Windows PATHEXT so executable lookup still finds .EXE entries', () => {
    // A GUI-launched daemon can inherit a broken PATHEXT such as `.CPL` (issue
    // #6934). Without normalization, nested native commands lose stdout/stderr
    // or fail with ERROR_NO_DATA. The runtime must recover a usable extension
    // list so `.EXE` entries resolve again.
    const env = withPlatform('win32', () =>
      createAgentRuntimeEnv(
        { PATH: '/bin', PATHEXT: '.CPL' },
        'http://127.0.0.1:7456',
        null,
        '/opt/openpixo/bin/node',
      ),
    );

    expect(env.PATHEXT).toMatch(/\.exe/i);
  });

  it('preserves a valid Windows PATHEXT that already contains .EXE', () => {
    const env = withPlatform('win32', () =>
      createAgentRuntimeEnv(
        { PATH: '/bin', PATHEXT: '.CUSTOM;.EXE;.CMD' },
        'http://127.0.0.1:7456',
        null,
        '/opt/openpixo/bin/node',
      ),
    );

    expect(env.PATHEXT).toBe('.CUSTOM;.EXE;.CMD');
  });

  it('normalizes PATHEXT in place when the inherited env uses Windows-style lowercase casing', () => {
    // Node de-duplicates env keys case-insensitively on Windows, so writing a
    // fresh 'PATHEXT' alongside an existing 'pathext' would be ignored. The
    // existing differently-cased key must be updated instead.
    const env = withPlatform('win32', () =>
      createAgentRuntimeEnv(
        { PATH: '/bin', pathext: '.CPL' },
        'http://127.0.0.1:7456',
        null,
        '/opt/openpixo/bin/node',
      ),
    );

    expect(env.pathext).toMatch(/\.exe/i);
    expect(env.PATHEXT).toBeUndefined();
  });

  it('leaves PATHEXT untouched on non-Windows platforms', () => {
    const env = withPlatform('linux', () =>
      createAgentRuntimeEnv(
        { PATH: '/bin', PATHEXT: '.CPL' },
        'http://127.0.0.1:7456',
        null,
        '/opt/openpixo/bin/node',
      ),
    );

    expect(env.PATHEXT).toBe('.CPL');
  });

  it('pins the daemon runtime data dir into agent sessions', () => {
    const env = createAgentRuntimeEnv(
      { PATH: '/bin' },
      'http://127.0.0.1:7456',
      null,
      '/opt/openpixo/bin/node',
    );

    expect(env.PIXO_DATA_DIR).toBe(process.env.PIXO_DATA_DIR);
  });

  it('keeps wrapper media commands on the daemon data dir even when configured agent env is stale', () => {
    const base = createAgentRuntimeEnv(
      { PATH: '/bin', PIXO_DATA_DIR: '/stale/process/data' },
      'http://127.0.0.1:7456',
      null,
      '/opt/openpixo/bin/node',
    );
    const configuredAgentEnv = createDaemonDataDirConfiguredAgentEnv({
      PIXO_DATA_DIR: '/stale/configured/data',
    });

    const env = {
      ...spawnEnvForAgent(
        'opencode',
        base,
        configuredAgentEnv,
      ),
      ...createOpenPixoToolEnv({
        daemonUrl: 'http://127.0.0.1:7456',
        hyperFramesBin: '/opt/openpixo/hyperframes/bin/hyperframes.mjs',
        projectDir: '/tmp/project',
        projectId: 'project-1',
      }),
    };

    expect(env.PIXO_DATA_DIR).toBe(process.env.PIXO_DATA_DIR);
    expect(env.PIXO_PROJECT_ID).toBe('project-1');
    expect(env.PIXO_PROJECT_DIR).toBe('/tmp/project');
    expect(env.PIXO_HYPERFRAMES_BIN).toBe('/opt/openpixo/hyperframes/bin/hyperframes.mjs');
  });

  it('names the codex rollout root so a complex Run can observe its native Children', () => {
    // `collectCodexChildEvidence` reads
    // `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl` and deliberately
    // refuses a homedir fallback, so it can never attribute one install's
    // sessions to another. That leaves the caller owing it an explicit root,
    // and nothing supplied one: the collector's `CODEX_HOME` guard was false on
    // every default install, so a complex Run's native Children went
    // unobserved and certification failed for evidence never looked for.
    const env = spawnEnvForAgent('codex', { PATH: '/bin' });
    expect(env.CODEX_HOME).toBe(path.join(os.homedir(), '.codex'));
  });

  it('leaves an explicitly configured codex rollout root alone', () => {
    const env = spawnEnvForAgent('codex', { PATH: '/bin', CODEX_HOME: '/custom/codex' });
    expect(env.CODEX_HOME).toBe('/custom/codex');
  });

  it('keeps non-sandbox NO_PROXY behavior unchanged', () => {
    const env = createAgentRuntimeEnv(
      { PATH: '/bin', HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: '' },
      'http://127.0.0.1:7456',
      { token: 'fresh-token' },
      '/opt/openpixo/bin/node',
    );

    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:9');
    expect(env.NO_PROXY).toBe('');
    expect(env.no_proxy).toBeUndefined();
  });

  it('describes daemon URL and token availability without exposing the token', () => {
    const prompt = createAgentRuntimeToolPrompt('http://127.0.0.1:7456', {
      token: 'secret-run-token',
    });

    expect(prompt).toContain('Daemon URL: `http://127.0.0.1:7456`');
    expect(prompt).toContain('`PIXO_DAEMON_URL`');
    expect(prompt).toContain('`PIXO_NODE_BIN`');
    expect(prompt).toContain('`PIXO_HYPERFRAMES_BIN`');
    expect(prompt).toContain('`"$PIXO_NODE_BIN" "$PIXO_BIN" tools ...`');
    expect(prompt).toContain('& $env:PIXO_NODE_BIN $env:PIXO_BIN tools ...');
    expect(prompt).toContain('`PIXO_TOOL_TOKEN` is available');
    expect(prompt).toContain('do not print, persist, or override it');
    expect(prompt).not.toContain('tools deliverable-syntax check --json');
    expect(prompt).not.toContain('Only when this run creates or updates a final Web deliverable');
    expect(prompt).not.toContain('secret-run-token');
  });

  it('describes missing token availability without exposing stale internals', () => {
    const prompt = createAgentRuntimeToolPrompt('http://127.0.0.1:7456', null);

    expect(prompt).toContain('Daemon URL: `http://127.0.0.1:7456`');
    expect(prompt).toContain('`PIXO_TOOL_TOKEN` is not available');
    expect(prompt).not.toContain('Bearer');
  });
});

describe('applyAgentLaunchEnv', () => {
  it('returns env unchanged when childPathPrepend is empty and no node dir is provided', () => {
    const base = { Path: ['/usr/local/bin', '/usr/bin'].join(path.delimiter), OTHER: 'val' };
    const result = applyAgentLaunchEnv(base, { childPathPrepend: [] }, '', []);
    expect(result).toBe(base);
  });

  it('prepends childPathPrepend entries to PATH when key is uppercase', () => {
    const base = { PATH: '/usr/bin' };
    const result = applyAgentLaunchEnv(base, { childPathPrepend: ['/opt/agent'] }, '', []);
    expect(result.PATH).toBe(`/opt/agent${path.delimiter}/usr/bin`);
    expect(result.Path).toBeUndefined();
  });

  it('uses the existing Windows-style Path key instead of adding a competing PATH key', () => {
    // This is the Windows GUI regression: env.PATH is undefined when the actual
    // key is 'Path'.  The old code created a fresh PATH = just childPathPrepend,
    // discarding the system paths and the node directory prepended by
    // createAgentRuntimeEnv, which caused '"node" is not recognized' errors.
    // Pure POSIX paths + path.delimiter keep the assertion correct on all platforms;
    // the real Windows C:\...;... shape is covered by winTest in launch.test.ts.
    const base = { Path: ['/opt/nodejs', '/usr/bin'].join(path.delimiter) };
    const result = applyAgentLaunchEnv(base, { childPathPrepend: ['/opt/agent/bin'] }, '', []);

    // The existing 'Path' key must be updated in place.
    expect(result.Path).toBe(
      ['/opt/agent/bin', '/opt/nodejs', '/usr/bin'].join(path.delimiter),
    );
    // A competing uppercase 'PATH' key must NOT be created.
    expect(result.PATH).toBeUndefined();
  });

  it('deduplicates entries already present in Path', () => {
    const existing = ['/opt/bin', '/usr/bin'].join(path.delimiter);
    const base = { Path: existing };
    const result = applyAgentLaunchEnv(base, { childPathPrepend: ['/opt/bin'] }, '', []);
    expect(result.Path).toBe(existing);
  });
});

describe('claude task-tool exposure', () => {
  // Claude Code >= 2.1.x moved the plan/todo capability from `TodoWrite` to the
  // `TaskCreate` / `TaskUpdate` / `TaskList` / `TaskGet` family, and gates that
  // family behind `CLAUDE_CODE_ENABLE_TODO_TOOLS` for the current model
  // generation. Measured on claude 2.1.247, `claude -p --output-format
  // stream-json --verbose`, reading the init frame's `tools` array:
  //
  //   --model opus   (claude-opus-5)    → Task, TaskOutput, TaskStop
  //   --model sonnet (claude-sonnet-5)  → Task, TaskOutput, TaskStop
  //   … same two, with CLAUDE_CODE_ENABLE_TODO_TOOLS=1
  //                                     → + TaskCreate, TaskGet, TaskList, TaskUpdate
  //
  // `TodoWrite` is exposed on NO model in that build. Without this variable the
  // Task→TodoWrite reducer in claude-stream.ts is dead code on every model the
  // picker offers by alias, and a Claude run can never draw the Todos card.
  it('enables the Task tool family so Claude can emit a plan', () => {
    const env = spawnEnvForAgent('claude', { PATH: '/bin' });
    expect(env.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBe('1');
  });

  // The flag is the user's to override: Settings → Local CLI → Advanced env is
  // an explicit low-level CLI override and already wins over inherited env
  // (see the precedence note above spawnEnvForAgent).
  it('never overrides an explicit user value', () => {
    expect(
      spawnEnvForAgent('claude', { PATH: '/bin', CLAUDE_CODE_ENABLE_TODO_TOOLS: '0' })
        .CLAUDE_CODE_ENABLE_TODO_TOOLS,
    ).toBe('0');
    expect(
      spawnEnvForAgent('claude', { PATH: '/bin' }, { CLAUDE_CODE_ENABLE_TODO_TOOLS: '0' })
        .CLAUDE_CODE_ENABLE_TODO_TOOLS,
    ).toBe('0');
  });

  // Claude Code's flag must stay scoped to Claude Code.
  it('does not leak the flag into other adapters', () => {
    expect(spawnEnvForAgent('codex', { PATH: '/bin' }).CLAUDE_CODE_ENABLE_TODO_TOOLS)
      .toBeUndefined();
    expect(spawnEnvForAgent('opencode', { PATH: '/bin' }).CLAUDE_CODE_ENABLE_TODO_TOOLS)
      .toBeUndefined();
  });
});

describe('OpenCode auto-update', () => {
  it.each(['opencode', 'byok-opencode', 'openpixo-agent'])('is off when the daemon spawns %s', (agentId) => {
    expect(spawnEnvForAgent(agentId, { PATH: '/bin' }).OPENCODE_DISABLE_AUTOUPDATE).toBe('true');
  });

  it.each(['byok-opencode', 'openpixo-agent'])('cannot be turned back on for the bundled %s', (agentId) => {
    const env = spawnEnvForAgent(agentId, { PATH: '/bin', OPENCODE_DISABLE_AUTOUPDATE: 'false' });
    expect(env.OPENCODE_DISABLE_AUTOUPDATE).toBe('true');
  });

  it("leaves a value the user chose for their own OpenCode CLI", () => {
    const env = spawnEnvForAgent('opencode', { PATH: '/bin', OPENCODE_DISABLE_AUTOUPDATE: 'false' });
    expect(env.OPENCODE_DISABLE_AUTOUPDATE).toBe('false');
  });

  it.each(['claude', 'codex'])('is not set for %s', (agentId) => {
    expect(spawnEnvForAgent(agentId, { PATH: '/bin' }).OPENCODE_DISABLE_AUTOUPDATE).toBeUndefined();
  });
});

describe("the bundled OpenCode's database", () => {
  // OpenCode keeps sessions in one SQLite file in its user data folder, and it refuses to start
  // when that file has tables but no `session` table ("Database is not empty and has no session
  // table"), which is what a different OpenCode release the user installed leaves there.
  const userDatabase = path.join(os.tmpdir(), 'user-opencode-data', 'opencode.db');

  it.each(['byok-opencode', 'openpixo-agent'])('%s uses its own file under the daemon data root', (agentId) => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'pixo-opencode-db-'));
    try {
      const env = spawnEnvForAgent(agentId, { PATH: '/bin', OPENCODE_DB: userDatabase }, { PIXO_DATA_DIR: dataDir });
      expect(env.OPENCODE_DB).toBe(path.join(dataDir, 'agent-runtime', 'opencode', 'opencode.db'));
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('wins over a database the user configured for their own OpenCode CLI', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'pixo-opencode-db-'));
    try {
      const env = spawnEnvForAgent('openpixo-agent', { PATH: '/bin', PIXO_DATA_DIR: dataDir }, { OPENCODE_DB: userDatabase });
      expect(env.OPENCODE_DB).toBe(path.join(dataDir, 'agent-runtime', 'opencode', 'opencode.db'));
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("leaves the user's own OpenCode CLI on the database it chose", () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'pixo-opencode-db-'));
    try {
      expect(spawnEnvForAgent('opencode', { PATH: '/bin', PIXO_DATA_DIR: dataDir }).OPENCODE_DB).toBeUndefined();
      expect(spawnEnvForAgent('opencode', { PATH: '/bin', PIXO_DATA_DIR: dataDir, OPENCODE_DB: userDatabase }).OPENCODE_DB)
        .toBe(userDatabase);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('has its folder made before the bundled OpenCode starts, which does not make it', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'pixo-opencode-db-'));
    try {
      const env = await spawnEnvForAgentAsync('openpixo-agent', { PATH: '/bin' }, { PIXO_DATA_DIR: dataDir }, {});
      expect(env.OPENCODE_DB).toBeDefined();
      expect(existsSync(path.dirname(env.OPENCODE_DB!))).toBe(true);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
