import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Loads every script of a Godot 4 project once. Godot's import passes with a script that cannot be read, because it never opens one.
 * In three of four Godot builds the check said "passed", the checker got that copy, and every screen behind the title was a blank window:
 * nobody but the builder ever saw the game beside its pictures (r3b, r3c and r3d, 2026-12-30). 24 whole projects load without a word in 3 to 6 s.
 */
const MARK = 'PIXO_UNREADABLE_SCRIPT';
// The names go where Godot's errors go. On the other stream one could land between an error and its line number.
// A game can take every warning as an error, also in this file, which lies outside of it: each type is written out and no value is dropped.
const LOADER = `extends SceneTree

func _initialize() -> void:
	for file: String in _scripts("res://"):
		var script: Script = load(file) as Script
		if script == null or not (script.can_instantiate() or script.is_abstract()): printerr("${MARK} ", file)
	quit()

func _scripts(folder: String) -> PackedStringArray:
	var found: PackedStringArray = PackedStringArray()
	if FileAccess.file_exists(folder.path_join(".gdignore")): return found
	for file: String in DirAccess.get_files_at(folder):
		if file.get_extension() == "gd" and not _for_the_editor(folder.path_join(file)): found.append_array([folder.path_join(file)])
	for inner: String in DirAccess.get_directories_at(folder):
		if not inner.begins_with(".") and folder.path_join(inner) != "res://addons": found.append_array(_scripts(folder.path_join(inner)))
	return found

func _for_the_editor(file: String) -> bool:
	var text: String = FileAccess.get_file_as_string(file)
	return "EditorPlugin" in text or "EditorScript" in text or "EditorInterface" in text
`;

/** The arguments that load the scripts of the project the check just imported. */
export async function godotScriptArgs(check: readonly string[], artifactDir: string): Promise<string[] | null> {
  if (!check.includes('--headless') || !check.includes('--import')) return null;
  const file = path.join(artifactDir, 'load-scripts.gd');
  await writeFile(file, LOADER);
  return [...check.filter(arg => arg !== '--import' && arg !== '--quit'), '--script', file.replaceAll('\\', '/')];
}

/** The scripts Godot could not read, by their path in the project. */
export const unreadableGodotScripts = (output: string): string[] => [...output.matchAll(new RegExp(`^${MARK} (res://.+?)\\r?$`, 'gmu'))].map(match => match[1]!);
export const unreadableGodotScriptsText = (files: readonly string[]): string =>
  `Godot cannot read ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}. Whatever uses ${files.length === 1 ? 'it' : 'them'} stays blank or stands still in the game.`;
