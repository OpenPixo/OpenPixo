import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveOnPath } from '../runtimes/executables.js';

/**
 * Finding the Unity Editor rather than the Unity CLI.
 *
 * Unity Hub and winget put the Unity CLI on PATH as `unity`, the same name as
 * the Editor. Editor arguments such as `-batchmode` make the CLI fail with
 * "unknown option", so a PATH match counts only when it is an Editor. The
 * Editor is in a Unity Hub version folder that is not on PATH, so those
 * folders are searched next. The folder variables can be missing when the
 * daemon was started with a trimmed environment, so each has a fallback. An
 * Editor is identified by the `Data` folder next
 * to it on Windows and Linux, or by its app bundle on macOS. The lookup reads
 * a few directories and runs nothing.
 */

export type UnitySearchEnv = Partial<Record<'ProgramFiles' | 'APPDATA' | 'USERPROFILE' | 'SystemDrive' | 'HOME', string>>;

function isFile(file: string): boolean {
  try { return statSync(file).isFile(); } catch { return false; }
}

export function isUnityEditorExecutable(file: string): boolean {
  if (/\/[^/]+\.app\/Contents\/MacOS\/Unity$/u.test(file.split(path.sep).join('/'))) return isFile(file);
  try { return isFile(file) && statSync(path.join(path.dirname(file), 'Data')).isDirectory(); } catch { return false; }
}

/** The folder Unity Hub was told to install editors into, when it is not the default. */
function hubSecondaryInstallPath(settingsDir: string | undefined): string | null {
  if (!settingsDir) return null;
  try {
    const value: unknown = JSON.parse(readFileSync(path.join(settingsDir, 'secondaryInstallPath.json'), 'utf8'));
    return typeof value === 'string' && path.isAbsolute(value.trim()) ? value.trim() : null;
  } catch { return null; }
}

/** Folders that hold one subfolder per installed editor version, named after the version. */
export function unityHubEditorRoots(env: UnitySearchEnv, platform: NodeJS.Platform): string[] {
  const roots: Array<string | null> = [];
  if (platform === 'win32') {
    const systemDrive = env.SystemDrive?.trim() || 'C:';
    const home = env.USERPROFILE?.trim();
    const programFiles = env.ProgramFiles?.trim() || path.join(systemDrive + path.sep, 'Program Files');
    const appData = env.APPDATA?.trim() || (home && path.join(home, 'AppData', 'Roaming'));
    roots.push(path.join(programFiles, 'Unity', 'Hub', 'Editor'));
    roots.push(hubSecondaryInstallPath(appData ? path.join(appData, 'UnityHub') : undefined));
  } else if (platform === 'darwin') {
    const home = env.HOME?.trim();
    roots.push('/Applications/Unity/Hub/Editor');
    roots.push(hubSecondaryInstallPath(home ? path.join(home, 'Library', 'Application Support', 'UnityHub') : undefined));
  } else {
    const home = env.HOME?.trim();
    roots.push(home ? path.join(home, 'Unity', 'Hub', 'Editor') : null);
    roots.push(hubSecondaryInstallPath(home ? path.join(home, '.config', 'UnityHub') : undefined));
  }
  return [...new Set(roots.filter((root): root is string => Boolean(root)))];
}

function editorIn(versionDir: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') return path.join(versionDir, 'Editor', 'Unity.exe');
  if (platform === 'darwin') return path.join(versionDir, 'Unity.app', 'Contents', 'MacOS', 'Unity');
  return path.join(versionDir, 'Editor', 'Unity');
}

/** Release order: 6000.6.6f1 after 6000.6.6b2, after 6000.6.5f1. */
function compareUnityVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

/**
 * An Editor installed through Unity Hub. With a version, only that exact
 * version, because opening a project in another one upgrades it. Without a
 * version, the newest installed one, which only reports that Unity is here.
 */
export function findInstalledUnityEditor(
  version?: string,
  env: UnitySearchEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const wanted = version?.trim();
  const found: Array<{ version: string; editor: string }> = [];
  for (const root of unityHubEditorRoots(env, platform)) {
    if (wanted) {
      const editor = editorIn(path.join(root, wanted), platform);
      if (isUnityEditorExecutable(editor)) return editor;
      continue;
    }
    let names: string[];
    try { names = readdirSync(root); } catch { continue; }
    for (const name of names) {
      const editor = editorIn(path.join(root, name), platform);
      if (isUnityEditorExecutable(editor)) found.push({ version: name, editor });
    }
  }
  found.sort((a, b) => compareUnityVersions(b.version, a.version));
  return found[0]?.editor ?? null;
}

/**
 * The Unity Editor for a project. A PATH match counts only when it is an
 * Editor, not the Unity CLI. Otherwise the Unity Hub editor for `version`
 * (the project's `m_EditorVersion`) is used.
 */
export function findUnityEditor(
  version?: string,
  lookup: (bin: string) => string | null = resolveOnPath,
  env: UnitySearchEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const onPath = lookup('unity');
  if (onPath && isUnityEditorExecutable(onPath)) return onPath;
  return findInstalledUnityEditor(version, env, platform);
}
