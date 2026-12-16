import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { McpServerConfig } from '@openpixo/contracts';
import { engineMcpServers, UNITY_MCP_SERVER_ID, unityProjectDir } from '../../src/game/engine-mcp.js';

let root: string;
let game: string;
let cli: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-engine-mcp-'));
  game = path.join(root, 'game');
  // The Unity CLI as Unity Hub installs it: `unity.exe` with no Editor `Data` folder beside it.
  cli = path.join(root, 'cli', 'unity.exe');
  await mkdir(path.dirname(cli), { recursive: true });
  await writeFile(cli, 'MZ');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

/** A Unity project in the `Game` subfolder, as `unity projects create Game --path .` makes it. */
async function unityProject(dependencies: Record<string, string>): Promise<string> {
  const dir = path.join(game, 'Game');
  await mkdir(path.join(dir, 'Packages'), { recursive: true });
  await writeFile(path.join(dir, 'Packages', 'manifest.json'), `\uFEFF${JSON.stringify({ dependencies })}`);
  return dir;
}

const profile = { engine: 'unity' as const, evidence: ['Game/ProjectSettings/ProjectVersion.txt', 'Game/Assets/'] };
const withPipeline = { 'com.unity.pipeline': '0.9.1-exp.1', 'com.unity.inputsystem': '1.14.0' };

it('connects Unity\'s own MCP server for a Unity project with the Pipeline package', async () => {
  const dir = await unityProject(withPipeline);
  expect(engineMcpServers({ profile, projectDir: game, configured: [], lookup: () => cli })).toEqual([{
    id: UNITY_MCP_SERVER_ID, label: 'Unity (official, Unity CLI)', transport: 'stdio', enabled: true,
    command: cli, args: ['mcp', '--project-path', dir], env: { UNITY_NO_BANNER: '1', UNITY_NON_INTERACTIVE: '1' },
  }]);
});

it('finds the Unity project at the game root or in a subfolder', () => {
  expect(unityProjectDir(game, { evidence: ['ProjectSettings/ProjectVersion.txt', 'Assets/'] })).toBe(path.resolve(game));
  expect(unityProjectDir(game, profile)).toBe(path.join(game, 'Game'));
});

it('connects nothing without the Pipeline package, which the server needs for any tool', async () => {
  await unityProject({ 'com.unity.inputsystem': '1.14.0' });
  expect(engineMcpServers({ profile, projectDir: game, configured: [], lookup: () => cli })).toEqual([]);
});

it('connects nothing for other engines, without the Unity CLI, or when `unity` is the Editor', async () => {
  await unityProject(withPipeline);
  expect(engineMcpServers({ profile: { ...profile, engine: 'godot' }, projectDir: game, configured: [], lookup: () => cli })).toEqual([]);
  expect(engineMcpServers({ profile, projectDir: game, configured: [], lookup: () => null })).toEqual([]);
  const editor = path.join(root, 'Hub', '6000.6.6f1', 'Editor', 'Unity.exe');
  await mkdir(path.join(path.dirname(editor), 'Data'), { recursive: true });
  await writeFile(editor, 'MZ');
  expect(engineMcpServers({ profile, projectDir: game, configured: [], lookup: () => editor })).toEqual([]);
});

it('leaves it to the user\'s own server when one already runs `unity mcp` or is named `unity`', async () => {
  await unityProject(withPipeline);
  const preset: McpServerConfig = { id: 'unity-cli-mcp', transport: 'stdio', enabled: true, command: 'unity', args: ['mcp'] };
  const sameName: McpServerConfig = { id: 'unity', transport: 'stdio', enabled: true, command: 'something-else' };
  const run = (configured: McpServerConfig[]) => engineMcpServers({ profile, projectDir: game, configured, lookup: () => cli });
  expect(run([preset])).toEqual([]);
  expect(run([{ ...preset, command: 'C:\\Users\\me\\AppData\\Local\\Unity\\bin\\Unity.exe' }])).toEqual([]);
  expect(run([sameName])).toEqual([]);
  // A disabled preset and the community server do not stand in for it.
  expect(run([{ ...preset, enabled: false }, { id: 'unity-mcp', transport: 'stdio', enabled: true, command: 'mcp-for-unity', args: ['--transport', 'stdio'] }]))
    .toHaveLength(1);
});
