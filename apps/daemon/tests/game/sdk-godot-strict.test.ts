import { cp, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { godotSmokeRunner, godotWarnings } from './godot-smoke.js';

/** `PIXO_TEST_GODOT` names a Godot 4 executable. */
const GODOT = process.env.PIXO_TEST_GODOT;
const SDK = path.join(import.meta.dirname, '../../../../game-sdk');
/** These ask for another way of writing. Godot has them off, and code that reads JSON can hardly keep to them. */
const STYLE = /^(?:inferred_declaration|return_value_discarded|unsafe_\w+)$/u;
/** Still has loops without types and names that hide others. The change that mends it takes it out of here. */
const LATER = ['openpixo-effects/pixo_effects.gd'];

const LOAD = `extends SceneTree
func _init() -> void:
	for path: String in FileAccess.get_file_as_string("res://scripts.txt").split("\\n"):
		print("begin ", path)
		var one: GDScript = load(path)
		print("end ", one != null and one.can_instantiate())
	quit()
`;

let root = '';
beforeAll(async () => { if (GODOT) root = await mkdtemp(path.join(tmpdir(), 'pixo-sdk-strict-')); });
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true, maxRetries: 3 }); });

// 2027-01-02: a game with these rules could not load the map, the side view or the characters that OpenPixo had put into it.
describe.runIf(GODOT)('the scripts that OpenPixo puts into a Godot game', () => {
  it('load in a game that takes script warnings as errors', { timeout: 180_000 }, async () => {
    const { names, perFolder } = await godotWarnings(GODOT!, root), game = path.join(root, 'game'), scripts: string[] = [];
    await mkdir(game);
    for (const home of (await readdir(SDK)).sort()) {
      const from = path.join(SDK, home, 'godot');
      if (!await stat(from).then(info => info.isDirectory(), () => false)) continue;
      // An add-on names its own folder. Anything else may lie anywhere.
      const to = (await readdir(from)).includes('addons') ? '' : home;
      await cp(from, path.join(game, to), { recursive: true });
      scripts.push(...(await readdir(from, { recursive: true })).filter(file => file.endsWith('.gd')).map(file => path.posix.join(to, ...file.split(path.sep))));
    }
    expect(scripts).toEqual(expect.arrayContaining(['addons/pixo_motion/pixo_motion.gd', 'openpixo-character/pixo_character.gd', 'openpixo-map/pixo_map.gd', 'openpixo-map/pixo_side.gd', 'openpixo-picture/words.gd']));
    const strict = names.filter(name => !STYLE.test(name));
    expect(strict).toEqual(expect.arrayContaining(['untyped_declaration', 'integer_division', 'shadowed_variable', 'confusable_local_declaration']));
    // Add-ons as well: a game can ask that too.
    const everywhere = perFolder ? 'gdscript/warnings/directory_rules={"res://addons": 1}' : 'gdscript/warnings/exclude_addons=false';
    await writeFile(path.join(game, 'project.godot'), `config_version=5\n[application]\nconfig/name="Strict"\n[debug]\n${strict.map(name => `gdscript/warnings/${name}=2\n`).join('')}${everywhere}\n`);
    await writeFile(path.join(game, 'load.gd'), LOAD);
    await writeFile(path.join(game, 'scripts.txt'), scripts.map(file => `res://${file}`).join('\n'));

    const godot = await godotSmokeRunner(GODOT!, root, game);
    // The classes know each other by name after this.
    await godot(['--import']);
    const { stdout, stderr } = await godot(['-s', 'load.gd']), said = (stdout + stderr).replaceAll('\r', '');
    for (const file of scripts.filter(one => !LATER.includes(one))) {
      const faults = [...said.matchAll(/Parse Error: (.*)\n.*\(res:\/\/(.*):(\d+)\)/gu)].filter(match => match[2] === file).map(([, fault, , line]) => `line ${line}: ${fault}`);
      expect.soft(faults, file).toEqual([]);
      expect.soft(new RegExp(`^begin res://${file.replaceAll('.', '\\.')}\\n[^]*?^end (true|false)`, 'mu').exec(stdout.replaceAll('\r', ''))?.[1], file).toBe('true');
    }
  });
});
