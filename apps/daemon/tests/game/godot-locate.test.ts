import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  findInstalledGodot, godotInConfiguredFolder, godotInstallFolderExecutable, resetGodotLocateCacheForTests,
} from '../../src/game/godot-locate.js';
import { gameToolResolver } from '../../src/game/verify.js';
import { detectEngineProfile } from '../../src/game/engine-detect.js';

let root: string;
let env: { USERPROFILE: string; LOCALAPPDATA: string; ProgramFiles: string; 'ProgramFiles(x86)': string; SystemDrive: string };

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-godot-locate-'));
  env = {
    USERPROFILE: path.join(root, 'home'), LOCALAPPDATA: path.join(root, 'home', 'AppData', 'Local'),
    ProgramFiles: path.join(root, 'pf'), 'ProgramFiles(x86)': path.join(root, 'pf86'), SystemDrive: path.join(root, 'drive'),
  };
  resetGodotLocateCacheForTests();
});
afterEach(async () => {
  resetGodotLocateCacheForTests();
  await rm(root, { recursive: true, force: true });
});

async function file(...parts: string[]): Promise<string> {
  const target = path.join(...parts);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, 'MZ');
  return target;
}

// The drive list is empty so a Godot on this machine's real drives never answers for the fixture.
const find = () => findInstalledGodot(env, 'win32', []);

it('finds the official zip where Explorer unpacks it in Downloads, not its console wrapper', async () => {
  const folder = path.join(env.USERPROFILE, 'Downloads', 'Godot_v4.3-stable_win64.exe');
  await file(folder, 'Godot_v4.3-stable_win64_console.exe');
  const editor = await file(folder, 'Godot_v4.3-stable_win64.exe');
  expect(find()).toBe(editor);
});

it('finds a Steam install, including one in another Steam library', async () => {
  const library = path.join(root, 'games');
  await mkdir(path.join(env['ProgramFiles(x86)'], 'Steam', 'steamapps'), { recursive: true });
  await writeFile(path.join(env['ProgramFiles(x86)'], 'Steam', 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders"\n{\n\t"1"\n\t{\n\t\t"path"\t\t"${library.replace(/\\/g, '\\\\')}"\n\t}\n}\n`);
  const editor = await file(library, 'steamapps', 'common', 'Godot Engine', 'godot.windows.opt.tools.64.exe');
  expect(find()).toBe(editor);
});

it('prefers the newest version and the plain build over the .NET one', async () => {
  const dir = path.join(env.USERPROFILE, 'Desktop', 'Godot');
  await file(dir, 'Godot_v3.5.3-stable_win64.exe');
  await file(dir, 'Godot_v4.3-stable_mono_win64.exe');
  const plain = await file(dir, 'Godot_v4.3-stable_win64.exe');
  expect(find()).toBe(plain);
});

it('finds nothing off Windows, nothing in unrelated folders, and ignores tools named after Godot', async () => {
  await file(env.USERPROFILE, 'Downloads', 'Games', 'Godot_v4.3-stable_win64.exe');
  await file(env.USERPROFILE, 'Downloads', 'godot-mcp.exe');
  expect(find()).toBeNull();
  await file(env.USERPROFILE, 'Downloads', 'Godot_v4.3-stable_win64.exe');
  resetGodotLocateCacheForTests();
  expect(findInstalledGodot(env, 'linux', [])).toBeNull();
});

it('accepts the folder Godot was unpacked into as the path in Settings', async () => {
  const dir = path.join(root, 'D', 'Tools', 'Godot_v4.3-stable_win64');
  const editor = await file(dir, 'Godot_v4.3-stable_win64.exe');
  expect(godotInConfiguredFolder(dir)).toBe(editor);
  expect(godotInConfiguredFolder(editor)).toBeNull();
  expect(gameToolResolver({ godot: dir })('godot')).toBe(editor);
  await writeFile(path.join(root, 'project.godot'), 'config_version=5\n');
  const profile = detectEngineProfile(root, { enginePaths: { godot: dir }, resolveOnPath: () => null });
  expect(profile.tools?.find(tool => tool.id === 'godot')).toMatchObject({ resolved: true, source: 'settings' });
});

it("tells Godot's own folder from a game made with it", async () => {
  const dir = path.join(root, 'Godot_v4.3-stable_win64');
  const editor = await file(dir, 'Godot_v4.3-stable_win64.exe');
  await file(dir, 'Godot_v4.3-stable_win64_console.exe');
  expect(godotInstallFolderExecutable(dir)).toBe(editor);
  await writeFile(path.join(dir, 'project.godot'), 'config_version=5\n');
  expect(godotInstallFolderExecutable(dir)).toBeNull();
  expect(godotInstallFolderExecutable(path.join(root, 'empty'))).toBeNull();
});
