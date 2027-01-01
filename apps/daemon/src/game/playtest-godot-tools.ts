import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The scripts that a replay puts beside a Godot game, in a folder of their own in its private copy.
 *
 * A game can take GDScript's warnings as errors (`gdscript/warnings/untyped_declaration=2`). Godot then refused the
 * scripts of the replay too, and no round of such a game ever began (2027-01-02). They read whatever a game has, so
 * they cannot be written without warnings. Naming the warnings in each script does not do either: before Godot 4.4
 * nothing covers a whole file, and a name that a version does not know is an error by itself.
 * But every Godot 4 can leave folders out. So ours is left out, and the game's own scripts keep their rules.
 */
export interface GodotGameCopy {
  copy: string;
  /** Its `project.godot`. */
  config: string;
  /** Our folder, from the root of the copy and with forward slashes. */
  tools: string;
}

const FOLDERS = 'gdscript/warnings/directory_rules';

/**
 * The settings of a game with `folder` left out of its warnings. 0 stands for that.
 *
 * Since Godot 4.6 folders have rules, and the one for the innermost folder counts. Up to 4.5 one switch stands for all of
 * `res://addons/`, which is left out unless the game says otherwise. There `.debug` wins over the game's own value, so a
 * replay does not check the game's add-ons either. 4.6 and later do not read it. Only 4.7.1 was tried (2027-01-02), the
 * others were read in Godot's source.
 */
export function withoutGodotWarnings(settings: string, folder: string): string {
  const ours = `"res://${folder}": 0`;
  // One may stand there for each kind of build.
  const named = settings.replace(new RegExp(`^${FOLDERS}[\\w.]*\\s*=[^{\\n]*\\{`, 'gmu'), rules => `${rules}${ours}, `);
  return `${named}\n\n[debug]\n${new RegExp(`^${FOLDERS}\\s*=`, 'mu').test(settings) ? '' : `${FOLDERS}={"res://addons": 0, ${ours}}\n`}gdscript/warnings/exclude_addons.debug=true\n`;
}

/** Gives the private copy `copy` a folder for our scripts. */
export async function addGodotTools(copy: string): Promise<GodotGameCopy> {
  const config = path.join(copy, 'project.godot'), tools = `addons/pixo_${randomUUID().replaceAll('-', '')}`;
  await mkdir(path.join(copy, tools), { recursive: true });
  await writeFile(config, withoutGodotWarnings(await readFile(config, 'utf8'), tools));
  return { copy, config, tools };
}

/** Puts a script there that starts with the game. It finds its own files by its path. */
export async function startGodotTool({ copy, config, tools }: GodotGameCopy, name: string, script: string): Promise<void> {
  await writeFile(path.join(copy, tools, name + '.gd'), script, { flag: 'wx' });
  await appendFile(config, `\n[autoload]\n${path.posix.basename(tools)}_${name}="*res://${tools}/${name}.gd"\n`);
}
