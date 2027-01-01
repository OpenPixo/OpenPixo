import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { parseGamePlaytestRequest } from '@openpixo/contracts';
import { godotFillsScreen, copyGodotGame, godotInputTimeline, godotMovieSamples, prepareGodotPlayback } from '../../src/game/playtest-godot-input.js';
import { godotMovieArgs } from '../../src/game/playtest-godot.js';
import { godotMovieFile, godotMovieFrames, readGodotMovieFrame } from '../../src/game/playtest-godot-movie.js';
import { godotSmokeRunner } from './godot-smoke.js';

it('places holds, labels, drags and releases on simulation frames and retains every named capture', () => {
  const request = parseGamePlaytestRequest({ durationMs: 30000, captureIntervalMs: 100, script: [
    { key: 'Enter', press: true, holdMs: 100 }, { capture: 'entered' },
    { drag: { from: [1, 1], to: [31, 61], durationMs: 100 } }, { capture: 'dragged' },
    { wait: 29800 }, { capture: 'last' },
  ] });
  const timeline = godotInputTimeline(request);
  expect(timeline.events).toContainEqual({ frame: 0, key: 'Enter', down: true });
  expect(timeline.events).toContainEqual({ frame: 3, key: 'Enter', down: false });
  expect(timeline.events).toContainEqual({ frame: 5, kind: 'move', point: [16, 31] });
  expect(timeline.events.at(-1)).toEqual({ frame: 6, kind: 'up', point: [31, 61] });
  const frames = godotMovieSamples(Array.from({ length: 900 }, (_, i) => String(i)), request);
  expect(frames).toHaveLength(24);
  expect(frames.filter(row => row.label).map(row => [row.file, row.label])).toEqual([['3', 'entered'], ['6', 'dragged'], ['899', 'last']]);
});

it('films a burst on neighbouring frames of the recording beside the ordinary pictures', () => {
  const request = parseGamePlaytestRequest({ durationMs: 30000, captureIntervalMs: 100, script: [{ wait: 1000 }, { burst: 'swing' }, { mouseDown: [5, 5] }, { wait: 2000 }, { mouseUp: [5, 5] }, { capture: 'after' }] });
  const { captures, events } = godotInputTimeline(request);
  const film = captures.filter(row => row.label?.startsWith('swing#')).map(row => row.frame);
  expect(film).toHaveLength(12);
  expect(film.at(-1)! - film[0]!).toBe(36);
  expect(Math.max(...film.slice(1).map((frame, index) => frame - film[index]!))).toBeLessThanOrEqual(4);
  // The first picture shows the moment before the button goes down, and it stays down through all the others.
  expect(events.filter(event => 'kind' in event && event.kind !== 'move')).toEqual([expect.objectContaining({ kind: 'down', frame: film[0]! + 1 }), expect.objectContaining({ kind: 'up' })]);
  const samples = godotMovieSamples(Array.from({ length: 900 }, (_, i) => String(i)), request);
  expect(samples.filter(row => !row.label?.includes('#'))).toHaveLength(24);
  expect(samples).toHaveLength(36);
});

// 龙骨城, 2026-12-28: a picture of the town, taken just before I was pressed, showed the open bag.
it('shows the moment before a key in a picture taken before it, and its answer in one taken after', () => {
  const { events, captures } = godotInputTimeline(parseGamePlaytestRequest({ durationMs: 2000, script: [
    { wait: 500 }, { capture: 'town' }, { key: 'i', down: true }, { capture: 'bag' }, { key: 'i', down: false }, { wait: 500 }, { capture: 'later' },
  ] }));
  const [opened, released] = events as { frame: number }[];
  const [town, bag, later] = captures as [{ frame: number }, { frame: number }, { frame: number }];
  expect(town.frame).toBe(15);
  expect(opened!.frame).toBe(16);
  expect(bag.frame).toBe(16);
  expect(released!.frame).toBe(17);
  expect(later.frame).toBe(30);
});

it('looks at the screen only in the frames that are put beside a picture', () => {
  const script = [{ wait: 500 }, { capture: 'plain' }, { wait: 500 }, { capture: 'bag', compare: 'concept/bag.png' }];
  const recorded = godotInputTimeline(parseGamePlaytestRequest({ durationMs: 2000, script }));
  expect(recorded.events).toEqual([{ frame: 30, look: 1 }]);
  expect(recorded.captures).toEqual([{ frame: 15, label: 'plain' }, { frame: 30, label: 'bag', look: 1 }]);
  // The fast clock takes its pictures itself.
  expect(godotInputTimeline(parseGamePlaytestRequest({ durationMs: 2000, fast: true, script })).events).toEqual([]);
});

it('refuses a project-external working directory before copying any files', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-cwd-'));
  try {
    const game = path.join(scratch, 'original');
    await mkdir(game);
    await expect(prepareGodotPlayback(game, scratch, parseGamePlaytestRequest({}), '..')).rejects.toThrow(/outside the project/);
    expect(await readdir(scratch)).toEqual(['original']);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

// 堕天, 2026-12-29: a replayed click to the right sent the hero up and to the left. The script asked Godot
// for the mouse, which is the one on the user's desk, and nothing in the report said so.
it('says which scripts ask for the real mouse when the replay points and clicks', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-mouse-'));
  try {
    const game = path.join(scratch, 'original');
    await mkdir(path.join(game, 'game'), { recursive: true });
    await mkdir(path.join(game, 'addons', 'tool'), { recursive: true });
    await writeFile(path.join(game, 'project.godot'), 'config_version=5\n');
    await writeFile(path.join(game, 'game', 'player.gd'), 'func aim():\n\treturn get_global_mouse_position()\n');
    await writeFile(path.join(game, 'game', 'bag.gd'), 'func at(event):\n\treturn event.position\n# not get_global_mouse_position()\n');
    await writeFile(path.join(game, 'addons', 'tool', 'dock.gd'), 'var at = get_viewport().get_mouse_position()\n');
    const movies = await Promise.all(['click', 'keys'].map(async name => { const dir = path.join(scratch, name); await mkdir(dir); return dir; }));
    const clicked = await prepareGodotPlayback(game, movies[0]!, parseGamePlaytestRequest({ script: [{ click: [10, 10] }] }));
    expect(clicked.notes).toHaveLength(1);
    expect(clicked.notes[0]).toContain('game/player.gd');
    expect(clicked.notes[0]).toContain('event.position');
    expect(clicked.notes[0]).not.toMatch(/bag\.gd|dock\.gd/);
    const keyed = await prepareGodotPlayback(game, movies[1]!, parseGamePlaytestRequest({ script: [{ key: 'i', press: true }] }));
    expect(keyed.notes).toEqual([]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it('collects only requested captures and refuses damaged or excessive Godot state files', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-state-'));
  try {
    const game = path.join(scratch, 'original');
    await mkdir(game);
    await writeFile(path.join(game, 'project.godot'), 'config_version=5\n');
    const request = parseGamePlaytestRequest({ script: [{ capture: 'start' }, { capture: 'after' }] });
    expect(godotInputTimeline(request).events).toEqual([]);
    const copy = await prepareGodotPlayback(game, scratch, { ...request, assertGenre: 'farming' });
    const [tools] = await readdir(path.join(copy.projectDir, 'addons'));
    const state = path.join(copy.projectDir, 'addons', tools!, 'input.state-1.json');
    expect(await copy.snapshots()).toEqual([]);
    await writeFile(state, '{"score":4}');
    expect(await copy.snapshots()).toEqual([{ step: 'after', state: { score: 4 } }]);
    for (const bad of ['null', '[1]', 'invalid', JSON.stringify({ text: 'x'.repeat(16384) })]) {
      await writeFile(state, bad);
      await expect(copy.snapshots()).rejects.toThrow(/Godot state/);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it.runIf(process.env.PIXO_TEST_GODOT)('replays real Godot input, including a drag and pause, without patching the game', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-'));
  try {
    const game = path.join(scratch, 'original');
    const movie = path.join(scratch, 'recording');
    await Promise.all([mkdir(game), mkdir(movie)]);
    const config = 'config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n[autoload]\nKeep="*res://keep.gd"\n';
    await writeFile(path.join(game, 'project.godot'), config);
    await writeFile(path.join(game, 'keep.gd'), 'extends Node\nfunc _ready():\n    print("existing autoload")\n');
    await writeFile(path.join(game, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n');
    await writeFile(path.join(game, 'main.gd'), `extends Node

var clicks := 0

func openpixo_state() -> Dictionary:
    return {"clicks": clicks, "paused": get_tree().paused}

func _ready():
    process_mode = Node.PROCESS_MODE_ALWAYS
    get_tree().paused = true

func _process(_delta):
    if Input.is_action_pressed("ui_left"):
        print("left polled")

func _input(event):
    if event is InputEventKey:
        print("key ", event.keycode, " ", event.pressed)
        if event.keycode == KEY_LEFT and event.pressed:
            get_tree().paused = false
    if event is InputEventMouseButton:
        if event.pressed:
            clicks += 1
        print("mouse ", event.pressed)
        print("button ", event.button_index, " mask ", event.button_mask)
    if event is InputEventMouseMotion and event.button_mask == MOUSE_BUTTON_MASK_LEFT:
        print("dragged")
`);
    const request = parseGamePlaytestRequest({ durationMs: 1000, script: [
      { capture: 'start' }, { wait: 100 }, { key: 'ArrowLeft', press: true, holdMs: 100 },
      { click: [20, 40] }, { move: [90, 60] }, { drag: { from: [10, 20], to: [30, 60] } },
      { key: 'Control', down: true }, { key: 'a', press: true }, { key: 'Control', down: false },
      { mouseDown: [75, 20] }, { wait: 50 }, { mouseUp: [95, 20] }, { capture: 'after' },
      { mouseDown: [75, 20] }, { click: [60, 20], button: 'right' }, { mouseUp: [95, 20] }, { mouseDown: [75, 20], button: 'right' },
    ] });
    const copy = await prepareGodotPlayback(game, movie, { ...request, assertions: [{ step: 'after', path: 'clicks', op: 'eq', value: 3 }] });
    const run = await godotSmokeRunner(process.env.PIXO_TEST_GODOT!, scratch, copy.projectDir);
    const { stdout, stderr } = await run(['--fixed-fps', '30', '--quit-after', '30']);
    expect(stdout + stderr).not.toMatch(/SCRIPT ERROR|Unknown playtest key/);
    expect(stdout).toContain('existing autoload');
    expect(stdout).toContain('left polled');
    expect(stdout).toContain('key 65 true');
    expect(stdout).toContain('key 65 false');
    // The right button presses beside a held left one, and one still held at the end is let go.
    expect(stdout.match(/button \d mask \d/g)?.slice(-6)).toEqual(['button 1 mask 1', 'button 2 mask 3', 'button 2 mask 1', 'button 1 mask 0', 'button 2 mask 2', 'button 2 mask 0']);
    expect(stdout.match(/mouse true/g)).toHaveLength(6);
    expect(stdout.match(/mouse false/g)).toHaveLength(6);
    expect(stdout).toContain('dragged');
    expect(await copy.completed()).toBe(true);
    expect(await copy.snapshots()).toEqual([
      { step: 'start', state: { clicks: 0, paused: true } },
      { step: 'after', state: { clicks: 3, paused: false } },
    ]);
    expect(await readFile(path.join(game, 'project.godot'), 'utf8')).toBe(config);
    expect((await readdir(game)).sort()).toEqual(['keep.gd', 'main.gd', 'main.tscn', 'project.godot']);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

// 2026-12-29: a game set to fullscreen covered the user's whole screen for every replay, also when its code asked for it,
// and each window took the keyboard. A minimised one records the same picture thirty times over.
it.runIf(process.env.PIXO_TEST_GODOT).each(['gl_compatibility', 'forward_plus'])('records a fullscreen game off the user\'s screen (%s)', { timeout: 120_000 }, async (renderer) => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-window-'));
  try {
    const game = path.join(scratch, 'original'), movie = path.join(scratch, 'recording');
    await Promise.all([mkdir(game), mkdir(movie)]);
    await writeFile(path.join(game, 'project.godot'), `config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n[rendering]\nrenderer/rendering_method="${renderer}"\n[display]\nwindow/size/mode=3\n`);
    await writeFile(path.join(game, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n[node name="Box" type="ColorRect" parent="."]\noffset_right = 60.0\noffset_bottom = 60.0\n');
    await writeFile(path.join(game, 'main.gd'), `extends Node2D
var n := 0
func _process(_delta):
    n += 1
    $Box.position.x = n * 10
    if n == 10:
        get_window().mode = Window.MODE_FULLSCREEN
    elif n != 11:
        print("window ", DisplayServer.window_get_mode(), " ", DisplayServer.window_get_position())
`);
    expect(await godotFillsScreen(game)).toBe(true);
    const { copy } = await copyGodotGame(game, movie);
    const { stdout } = await promisify(execFile)(process.env.PIXO_TEST_GODOT!, godotMovieArgs(['--path', copy], godotMovieFile(movie), 1000),
      { env: { ...process.env, APPDATA: path.join(scratch, 'user') }, windowsHide: true });
    expect(new Set(stdout.match(/window .*/g)?.map(line => line.trim()))).toEqual(new Set(['window 0 (-20000, -20000)']));
    const frames = await godotMovieFrames(movie);
    const pictures = await Promise.all(frames.map(async frame => (await readGodotMovieFrame(movie, frame)).toString('base64')));
    expect(pictures).toHaveLength(30);
    expect(new Set(pictures).size).toBeGreaterThan(25);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

// Godot crops its recording to the project's own size, so a phone window came back as its middle strip.
it.runIf(process.env.PIXO_TEST_GODOT)('records a game whole at another window size', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-size-'));
  try {
    const game = path.join(scratch, 'original'), movie = path.join(scratch, 'recording');
    await Promise.all([mkdir(game), mkdir(movie)]);
    const config = 'config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1920\nwindow/size/viewport_height=1080\nwindow/stretch/mode="canvas_items"\nwindow/stretch/aspect="expand"\n';
    await writeFile(path.join(game, 'project.godot'), config);
    await writeFile(path.join(game, 'main.tscn'), '[gd_scene format=3]\n[node name="Main" type="Node2D"]\n');
    const { copy } = await copyGodotGame(game, movie, '.', { width: 390, height: 844 });
    const argv = godotMovieArgs(['--path', copy], godotMovieFile(movie), 300, { width: 390, height: 844 });
    await promisify(execFile)(process.env.PIXO_TEST_GODOT!, argv, { env: { ...process.env, APPDATA: path.join(scratch, 'user') }, windowsHide: true });
    const frames = await godotMovieFrames(movie);
    expect(await sharp(await readGodotMovieFrame(movie, frames.at(-1)!)).metadata()).toMatchObject({ width: 390, height: 844 });
    expect(await readFile(path.join(game, 'project.godot'), 'utf8')).toBe(config);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

it('omits local secrets, editor state and unrelated output but preserves imported resources', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'pixo-input-copy-'));
  try {
    const game = path.join(scratch, 'original');
    for (const file of ['.env.local', 'export_credentials.cfg', '.godot/editor/layout.cfg', 'build/game.exe',
      'project.godot', '.godot/imported/a.ctex', '.godot/uid_cache.bin', 'level.json', 'override.cfg']) {
      await mkdir(path.dirname(path.join(game, file)), { recursive: true });
      await writeFile(path.join(game, file), 'test');
    }
    const copy = await prepareGodotPlayback(game, scratch, parseGamePlaytestRequest({}));
    // What the replay adds is in a folder of its own.
    expect((await readdir(copy.projectDir)).sort()).toEqual(['.godot', 'addons', 'level.json', 'override.cfg', 'project.godot']);
    expect(await readdir(path.join(copy.projectDir, 'addons'))).toEqual([expect.stringMatching(/^pixo_[0-9a-f]{32}$/)]);
    expect((await readdir(path.join(copy.projectDir, '.godot'))).sort()).toEqual(['imported', 'uid_cache.bin']);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
