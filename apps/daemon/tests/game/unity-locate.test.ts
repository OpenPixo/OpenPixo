import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({ unity: null as string | null }));
vi.mock('../../src/runtimes/executables.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/runtimes/executables.js')>(),
  resolveOnPath: (bin: string) => (bin === 'unity' ? lookup.unity : null),
}));

const { findInstalledUnityEditor, findUnityEditor, isUnityEditorExecutable } = await import('../../src/game/unity-locate.js');
const { gameToolResolver } = await import('../../src/game/verify.js');

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-unity-locate-'));
  lookup.unity = null;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function file(target: string): Promise<string> {
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, 'MZ');
  return target;
}

/** A Windows Unity Hub editor: `<root>/<version>/Editor/Unity.exe` beside its `Data` folder. */
async function hubEditor(hubRoot: string, version: string): Promise<string> {
  await mkdir(path.join(hubRoot, version, 'Editor', 'Data'), { recursive: true });
  return file(path.join(hubRoot, version, 'Editor', 'Unity.exe'));
}

/** The Unity CLI as Unity Hub installs it: `unity.exe` with no `Data` folder. */
const unityCli = () => file(path.join(root, 'AppData', 'Local', 'Unity', 'bin', 'unity.exe'));

const env = () => ({ ProgramFiles: path.join(root, 'pf'), APPDATA: path.join(root, 'roaming') });
const hub = () => path.join(root, 'pf', 'Unity', 'Hub', 'Editor');

it('tells the Unity Editor from the Unity CLI by the Data folder beside it', async () => {
  const editor = await hubEditor(hub(), '6000.6.6f1');
  expect(isUnityEditorExecutable(editor)).toBe(true);
  expect(isUnityEditorExecutable(await unityCli())).toBe(false);
});

it('skips the Unity CLI on PATH and finds the Hub editor for the project version', async () => {
  const cli = await unityCli();
  const editor = await hubEditor(hub(), '6000.6.6f1');
  await hubEditor(hub(), '6000.7.0f1');
  expect(findUnityEditor('6000.6.6f1', () => cli, env(), 'win32')).toBe(editor);
});

it('uses an Editor that is on PATH', async () => {
  const onPath = await hubEditor(path.join(root, 'custom'), '6000.0.30f1');
  await hubEditor(hub(), '6000.6.6f1');
  expect(findUnityEditor('6000.6.6f1', () => onPath, env(), 'win32')).toBe(onPath);
});

it('never picks another version for a project, because opening it there upgrades the project', async () => {
  await hubEditor(hub(), '6000.7.0f1');
  expect(findUnityEditor('6000.6.6f1', () => null, env(), 'win32')).toBeNull();
});

it('reports the newest installed editor when no project version is known', async () => {
  await hubEditor(hub(), '6000.6.6f1');
  const newest = await hubEditor(hub(), '6000.6.12f1');
  await hubEditor(hub(), '6000.6.12b3');
  expect(findInstalledUnityEditor(undefined, env(), 'win32')).toBe(newest);
});

it('reads the install folder chosen in Unity Hub', async () => {
  const chosen = path.join(root, 'D', 'UnityEditors');
  const editor = await hubEditor(chosen, '6000.6.6f1');
  await mkdir(path.join(root, 'roaming', 'UnityHub'), { recursive: true });
  await writeFile(path.join(root, 'roaming', 'UnityHub', 'secondaryInstallPath.json'), JSON.stringify(chosen));
  expect(findInstalledUnityEditor('6000.6.6f1', env(), 'win32')).toBe(editor);
});

it('finds the Hub editor when the daemon was started without the Windows folder variables', async () => {
  // The installed app's daemon got the system drive and the profile, but neither ProgramFiles nor APPDATA.
  const editor = await hubEditor(path.join(root, 'Program Files', 'Unity', 'Hub', 'Editor'), '6000.6.6f1');
  expect(findUnityEditor('6000.6.6f1', () => null, { SystemDrive: root }, 'win32')).toBe(editor);
});

it('reads the install folder chosen in Unity Hub from the profile when APPDATA is missing', async () => {
  const chosen = path.join(root, 'D', 'UnityEditors');
  const editor = await hubEditor(chosen, '6000.6.6f1');
  const settings = path.join(root, 'profile', 'AppData', 'Roaming', 'UnityHub');
  await mkdir(settings, { recursive: true });
  await writeFile(path.join(settings, 'secondaryInstallPath.json'), JSON.stringify(chosen));
  expect(findInstalledUnityEditor('6000.6.6f1', { SystemDrive: root, USERPROFILE: path.join(root, 'profile') }, 'win32')).toBe(editor);
});

it('finds no editor when only the Unity CLI is installed', async () => {
  const cli = await unityCli();
  expect(findUnityEditor(undefined, () => cli, env(), 'win32')).toBeNull();
});

it('game tools resolve unity to the Editor for the project version, never to the Unity CLI on PATH', async () => {
  lookup.unity = await unityCli();
  // Unity Hub's own setting names the install folder on every platform, so the fixture needs no system folder.
  const chosen = path.join(root, 'editors');
  const version = '6000.6.6f1';
  const versionDir = path.join(chosen, version);
  const editor = process.platform === 'darwin'
    ? await file(path.join(versionDir, 'Unity.app', 'Contents', 'MacOS', 'Unity'))
    : process.platform === 'win32'
      ? await hubEditor(chosen, version)
      : (await mkdir(path.join(versionDir, 'Editor', 'Data'), { recursive: true }), await file(path.join(versionDir, 'Editor', 'Unity')));
  const settingsDir = process.platform === 'win32' ? path.join(root, 'roaming', 'UnityHub')
    : process.platform === 'darwin' ? path.join(root, 'home', 'Library', 'Application Support', 'UnityHub')
      : path.join(root, 'home', '.config', 'UnityHub');
  await mkdir(settingsDir, { recursive: true });
  await writeFile(path.join(settingsDir, 'secondaryInstallPath.json'), JSON.stringify(chosen));
  vi.stubEnv('ProgramFiles', path.join(root, 'pf'));
  vi.stubEnv('APPDATA', path.join(root, 'roaming'));
  vi.stubEnv('HOME', path.join(root, 'home'));

  const resolve = gameToolResolver({});
  expect(resolve('unity', { engineVersion: version })).toBe(editor);
  expect(resolve('unity', { engineVersion: '6000.7.0f1' })).toBeNull();
  expect(resolve('unity')).not.toBe(lookup.unity);
});
