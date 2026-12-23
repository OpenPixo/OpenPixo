import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildPackagedDaemonEnv } from '../src/child-env.js';
import { resolvePackagedNamespacePaths } from '../src/paths.js';

/**
 * What the installed daemon is given on Windows, and what needs it. A daemon
 * feature that reads another variable works in development, where everything is
 * inherited, and fails once installed. The builder also passes on a few names
 * that a normal Windows session does not set (`HOME`, `PIXO_UPDATE_*` test
 * overrides and the like).
 */
const DAEMON_ENV_ON_WINDOWS: Record<string, string> = {
  // Programs and user files (`game/*-locate.ts`, `mcp-agent-install.ts`, agent CLIs and games)
  ALLUSERSPROFILE: 'agent shells',
  APPDATA: 'Unity Hub settings, the Godot profile and agent settings',
  CommonProgramFiles: 'agent shells',
  'CommonProgramFiles(x86)': 'agent shells',
  CommonProgramW6432: 'agent shells',
  HOMEDRIVE: 'agent shells',
  HOMEPATH: 'agent shells',
  LOCALAPPDATA: 'Godot, WinGet and agent CLI installs',
  ProgramData: 'the shared Codex settings',
  ProgramFiles: 'Unity Hub editors, Node.js and Godot',
  'ProgramFiles(x86)': 'Steam copies of Godot',
  ProgramW6432: 'agent shells',
  PUBLIC: 'agent shells',
  SystemDrive: 'the fallback for Program Files',
  SystemRoot: 'PowerShell, taskkill and process control',
  TEMP: 'temporary files',
  TMP: 'temporary files',
  USERPROFILE: 'the home folder, and the fallback for AppData',
  windir: 'process control',
  // The user's own choices
  CODEX_HOME: 'a managed Codex install',
  HTTPS_PROXY: 'cloud and provider requests',
  NODE_USE_ENV_PROXY: 'the same, switched on beside a proxy',
  OPENAI_API_KEY: 'providers the user has a key for',
  PATH: 'installed tools, with the bundled Node.js last',
  // The app's own
  NODE_ENV: 'every module',
  PIXO_AGENT_URL: 'the hosted agent',
  PIXO_APP_SESSION_ID: 'startup timing',
  PIXO_APP_VERSION: 'the version shown and reported',
  PIXO_CHARACTER_URL: 'moving characters',
  PIXO_CLOUD_ANON_KEY: 'sign-in',
  PIXO_CLOUD_URL: 'sign-in',
  PIXO_DAEMON_CLI_PATH: 'the pixo command agents call',
  PIXO_DAEMON_PROCESS_INSTANCE_ID: 'crash records',
  PIXO_DATA_DIR: 'every daemon file',
  PIXO_INSTALLATION_DIR: 'the installation record',
  PIXO_LAUNCH_ATTEMPT_ID: 'startup timing',
  PIXO_MCP_BOOTSTRAP_ARGS: 'the MCP connection',
  PIXO_MCP_BOOTSTRAP_COMMAND: 'the MCP connection',
  PIXO_NODE_BIN: 'the pixo command agents call',
  PIXO_PORT: 'the port the web process expects',
  PIXO_REQUIRE_DESKTOP_AUTH: 'the folder import gate',
  PIXO_RESOURCE_ROOT: 'templates and skills',
  PIXO_UPDATE_METADATA_URL: 'handing over to an update',
  PIXO_USAGE_EVENTS_URL: 'usage counts, once the user agrees',
};

const originalPlatform = process.platform;
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pixo-child-env-'));
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
});
afterEach(async () => {
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
  await rm(root, { recursive: true, force: true });
});

describe('buildPackagedDaemonEnv', () => {
  it('gives the daemon everything it needs on Windows and nothing unlisted', async () => {
    const parentEnv: NodeJS.ProcessEnv = Object.fromEntries(
      Object.keys(DAEMON_ENV_ON_WINDOWS).filter((name) => !name.startsWith('PIXO_')).map((name) => [name, `parent ${name}`]),
    );
    // Present in a normal Windows session and left out: see child-env.ts for the first two.
    Object.assign(parentEnv, {
      ComSpec: 'cmd.exe', PATHEXT: '.CPL', AWS_SECRET_ACCESS_KEY: 'unlisted', NODE_OPTIONS: '--inspect', COMPUTERNAME: 'unlisted',
      PIXO_DATA_DIR: 'another data folder', PIXO_USAGE_EVENTS_URL: 'https://other.example.test',
    });
    const resourceRoot = join(root, 'resources', 'openpixo');
    const bundledNode = join(resourceRoot, 'bin', 'libexec', 'node');
    await mkdir(bundledNode, { recursive: true });
    await writeFile(join(bundledNode, 'node.exe'), '');
    const config = {
      appVersion: '1.2.3', daemonCliEntry: 'daemon-cli.mjs', daemonSidecarEntry: null, namespace: 'release-stable-win',
      namespaceBaseRoot: join(root, 'namespaces'), nodeCommand: 'node.exe', resourceRoot,
      services: {
        cloudUrl: 'https://cloud.example.test', cloudAnonKey: 'public-key', cloudAgentUrl: 'https://agent.example.test',
        cloudCharacterUrl: 'https://characters.example.test', updateMetadataUrl: 'https://updates.example.test/metadata.json',
        usageEventsUrl: 'https://events.example.test',
      },
      webOutputMode: 'standalone' as const, webSidecarEntry: null, webStandaloneRoot: null,
    };
    const paths = resolvePackagedNamespacePaths(config);
    const env = await buildPackagedDaemonEnv(paths, {
      config, parentEnv, daemonPort: '51234', processInstanceId: 'instance', requireDesktopAuth: true,
      launchContext: { app_session_id: 'session', launch_attempt_id: 'attempt' },
      mcpBootstrapArgs: ['--headless'], mcpBootstrapCommand: 'OpenPixo.exe',
    });

    expect(Object.keys(env).sort()).toEqual(Object.keys(DAEMON_ENV_ON_WINDOWS).sort());
    expect(env).toMatchObject({
      NODE_ENV: 'production', PIXO_DATA_DIR: paths.dataRoot, PIXO_PORT: '51234',
      PIXO_USAGE_EVENTS_URL: 'https://events.example.test', ProgramFiles: 'parent ProgramFiles',
    });
    const path = env.PATH!.split(delimiter);
    expect([path[0], path.at(-1)]).toEqual(['parent PATH', bundledNode]);
  });
});
