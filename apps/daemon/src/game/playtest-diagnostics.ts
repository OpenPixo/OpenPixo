import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PLAYTEST_LIMITS } from '@openpixo/contracts';

/**
 * The .NET (mono) build of Godot reports its own C# tooling at startup, as an
 * `ERROR:` line, even when the project has no C#: "ERROR: .NET Sdk not found.
 * The required version is '9.0.7'." and the `.NET:` module lines. For a project
 * without C# that is not the game's error, and counting it failed every check and
 * playtest of a GDScript game on a machine without the .NET SDK.
 */
const GODOT_DOTNET_ERROR = /^\s*ERROR:\s*\.NET(?:\s+Sdk not found\b|:)/i;
/**
 * An agent's sandbox may close Windows' certificate store to Godot, which says so on some starts
 * and goes on. Counted as an error, it made the agent ask the user to run the game outside the sandbox.
 */
const GODOT_CERTIFICATE_ERROR = /^\s*ERROR:\s*Failed to read the root certificate store\b/i;
/**
 * What Godot counts while it closes: a run that is stopped in the middle of its music leaves some behind.
 * The player never sees it, and counted as an error it failed every check of a game with sound.
 */
const GODOT_EXIT_COUNT = /^\s*ERROR:\s*(?:\d+ resources still in use at exit|\d+ RID allocations? of type .+ leaked at exit|Pages in use exist at exit)/i;
/** Godot read a resource, such as the game's theme, before it had imported a file in it. */
const GODOT_NOT_IMPORTED_YET = /No loader found for resource: res:\/\//;

/** Whether importing once more may clear these errors: the first import has made what they miss. */
export function godotReadTooEarly(errors: readonly string[]): boolean {
  return errors.some(error => GODOT_NOT_IMPORTED_YET.test(error));
}

export interface GodotErrorCollectorOptions {
  /** False for a project without C#: the .NET build's tooling errors are not the game's. */
  projectUsesCSharp?: boolean;
}

/** Scan the entire stream even after the persisted log fills; retain bounded, ANSI-free error lines. */
export function createGodotErrorCollector(options: GodotErrorCollectorOptions = {}) {
  const usesCSharp = options.projectUsesCSharp ?? true;
  let tail = '';
  const errors: string[] = [];
  let open = false;
  const line = (text: string) => {
    // Godot names the script and its line below the error.
    const place = open ? /^\s+at: .*\((res:\/\/[^()]+:\d+)\)\s*$/.exec(text)?.[1] : undefined;
    open = false;
    if (place) { errors[errors.length - 1] = `${errors.at(-1)} (${place})`.slice(0, GAME_PLAYTEST_LIMITS.messageLength); return; }
    if (errors.length >= GAME_PLAYTEST_LIMITS.pageErrors || !/^\s*(?:SCRIPT ERROR|ERROR):/.test(text)) return;
    if (GODOT_CERTIFICATE_ERROR.test(text) || GODOT_EXIT_COUNT.test(text) || (!usesCSharp && GODOT_DOTNET_ERROR.test(text))) return;
    errors.push(text.slice(0, GAME_PLAYTEST_LIMITS.messageLength));
    open = true;
  };
  return {
    append(chunk: Buffer | string) {
      const lines = (tail + chunk.toString()).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/);
      tail = lines.pop() ?? '';
      for (const text of lines) line(text);
      if (tail.length > 8192) { line(tail); tail = ''; }
    },
    finish() { line(tail); tail = ''; return [...errors]; },
  };
}

/**
 * Why a round on the fast clock has no picture, when Godot named no error. Godot says its version first of all, and
 * again when it crashes. Without that, and without the file of the round, the engine never ran and nothing is known
 * about the game. Its console program only prints `CreateProcess failed, error N` when Windows refuses to start it.
 */
export function godotRoundMissingText(log: string, exitCode: number | null, wroteRound: boolean): string {
  if (wroteRound || /Godot Engine v\d/.test(log)) return 'The Godot round never started. Check the log and the project autoloads.';
  const said = log.replace(/\x1b\[[0-9;]*m/g, '').trim().split(/\s*\r?\n\s*/).at(-1)!.slice(0, 300).replace(/\.$/, '');
  return `Godot itself did not start (exit code ${exitCode ?? 'unknown'}${said ? `: ${said}` : ', and it printed nothing'}). The game was not judged, so do not look for a fault in it. Run the playtest again. If Godot still does not start, tell the user.`;
}

/**
 * Whether a Godot project has C#: a `.csproj` or `.sln` in its folder (Godot
 * writes one when C# is added) or the C# feature in `project.godot`. Read at run
 * time, not from the stored engine profile, which may predate the first script.
 */
export async function godotProjectUsesCSharp(projectDir: string): Promise<boolean> {
  const entries = await readdir(projectDir).catch(() => [] as string[]);
  if (entries.some(name => /\.(?:csproj|sln)$/i.test(name))) return true;
  const settings = await readFile(path.join(projectDir, 'project.godot'), 'utf8').catch(() => '');
  return /"C#"/.test(settings) || /^\[dotnet\]/m.test(settings);
}
