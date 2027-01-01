import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// Godot .NET tests its API directory with SetCurrentDirectoryW. A Windows
// sandbox can allow reading every DLL but deny that operation, which opens
// a blocking native dialog even with --headless. Probe synchronously in the
// test worker and restore its cwd before doing any asynchronous work.
export async function prepareGodotExecutable(executable: string, scratch: string): Promise<string> {
  if (process.platform !== 'win32' || !/\.exe$/i.test(executable)) return executable;
  const sharp = path.join(path.dirname(executable), 'GodotSharp');
  const cwd = process.cwd();
  try {
    process.chdir(path.join(sharp, 'Api', 'Debug'));
    return executable;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' && !/mono/i.test(path.basename(executable))) return executable;
    if (code !== 'EPERM' && code !== 'EACCES') throw error;
  } finally {
    process.chdir(cwd);
  }

  // The test owns scratch and removes it after all passes. The console
  // wrapper launches the editor next to it, so keep the pair together.
  const local = path.join(scratch, path.basename(executable));
  await copyFile(executable, local);
  if (/_console\.exe$/i.test(executable)) {
    await copyFile(executable.replace(/_console\.exe$/i, '.exe'), local.replace(/_console\.exe$/i, '.exe'));
  }
  await cp(sharp, path.join(scratch, 'GodotSharp'), { recursive: true });
  return local;
}

export async function godotSmokeRunner(executable: string, scratch: string, project: string) {
  const godot = await prepareGodotExecutable(executable, scratch);
  const data = path.join(scratch, 'user-data');
  const env = { ...process.env, APPDATA: data, XDG_DATA_HOME: data };
  return (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    exec(godot, ['--headless', '--path', project, ...args], { env: { ...env, ...extra }, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
      // Which check failed is in what Godot said, and that is not part of the error's own words.
      .catch((error: Error & { stdout?: string; stderr?: string }) => { error.message += `\n${error.stdout ?? ''}\n${error.stderr ?? ''}`.slice(-4000); throw error; });
}

/** The warnings about scripts that this Godot can turn into errors, in its own words, so that those of a later version are among them. */
export async function godotWarnings(executable: string, scratch: string): Promise<{ names: string[]; /** Since 4.6 a game can have its add-ons checked and others not. */ perFolder: boolean }> {
  const ask = path.join(scratch, 'ask');
  await mkdir(ask);
  await writeFile(path.join(ask, 'project.godot'), 'config_version=5\n');
  await writeFile(path.join(ask, 'ask.gd'), 'extends SceneTree\nfunc _init() -> void:\n\tfor one in ProjectSettings.get_property_list():\n\t\tif one.name.begins_with("debug/gdscript/warnings/") and one.type == TYPE_INT:\n\t\t\tprint("warning ", one.name.get_file())\n\tprint("folders ", ProjectSettings.has_setting("debug/gdscript/warnings/directory_rules"))\n\tquit()\n');
  const { stdout } = await (await godotSmokeRunner(executable, scratch, ask))(['-s', 'ask.gd']);
  return { names: [...stdout.matchAll(/^warning (\w+)/gmu)].map(match => match[1]!), perFolder: /^folders true/mu.test(stdout) };
}
