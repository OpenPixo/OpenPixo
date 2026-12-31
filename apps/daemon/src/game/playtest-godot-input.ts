import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, lstat, open, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_ASSERTION_LIMITS, GAME_PLAYTEST_LIMITS, GAME_VIEWPORT_DEFAULT, gameBurstOf, gamePlaytestHostSteps, isGameSnapshot,
  isGameBlindPlayer, type GameDrawing, type GamePlaytestButton, type GamePlaytestPoint, type GameSnapshot, type GameViewport, type ParsedGamePlaytestRequest } from '@openpixo/contracts';
import { copyGameFiles } from './project-copy.js';
import { addGodotEye, GODOT_LOOK, readGodotDrawing } from './playtest-godot-drawing.js';
import { addGodotDrawn } from './playtest-godot-drawn.js';
import { GODOT_FAST_CLOCK, godotFastSchedule, godotRealClockNotes, readGodotFastRound, watchesGodotRound } from './playtest-godot-fast.js';
import { addGodotHider } from './playtest-godot-hidden.js';
import { GODOT_MOVIE_FPS, GODOT_MOVIE_SETTINGS } from './playtest-godot-movie.js';
import { addGodotLooker } from './playtest-godot-look.js';
import { addGodotWatcher } from './playtest-godot-watch.js';
import { addGodotListener } from './playtest-godot-heard.js';
import { addGodotBlindPlayer } from './playtest-godot-blind.js';
import { godotWindowKeeper, godotWindowSettings } from './playtest-godot-window.js';
export { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';

const frameAt = (ms: number) => Math.round(ms * GODOT_MOVIE_FPS / 1000);
type PointerKind = 'move' | 'down' | 'up';
type InputEvent = { frame: number; key: string; down: boolean } | { frame: number; kind: PointerKind; point: GamePlaytestPoint; button?: GamePlaytestButton }
  | { frame: number; snapshot: number } | { frame: number; look: number };
type Capture = { frame: number; label?: string; look?: number };

/** Translate the shared, validated script onto MovieMaker's simulation clock. No wall-clock sleeps. */
export function godotInputTimeline(request: ParsedGamePlaytestRequest) {
  const events: InputEvent[] = [], captures: Capture[] = [];
  const end = Math.ceil(request.durationMs * GODOT_MOVIE_FPS / 1000) - 1;
  let elapsed = 0, lastInput = 0, lastCapture = -1;
  // A recorded frame shows what its own input did, so input written after a capture waits for the next frame.
  const frame = () => lastInput = Math.min(end, Math.max(frameAt(elapsed), lastCapture + 1));
  const captureFrame = () => lastCapture = Math.min(end, Math.max(frameAt(elapsed), lastInput));
  const mouse = (kind: PointerKind, point: GamePlaytestPoint, which?: GamePlaytestButton) => { events.push({ frame: frame(), kind, point, ...(which ? { button: which } : {}) }); };
  const button = (kind: 'down' | 'up', point: GamePlaytestPoint, which?: GamePlaytestButton) => {
    mouse('move', point);
    mouse(kind, point, which);
  };
  for (const step of gamePlaytestHostSteps(request.script)) {
    if ('wait' in step) elapsed += step.wait;
    else if ('picture' in step) captures.push({ frame: captureFrame(), label: step.picture });
    else if ('capture' in step) {
      const at = captureFrame();
      if (request.assertGenre || request.assertions?.length) events.push({ frame: at, snapshot: captures.length });
      // Seen beside a picture, a screen is measured too.
      const look = step.compare ? { look: captures.length } : {};
      if ('look' in look && !request.fast) events.push({ frame: at, look: look.look });
      captures.push({ frame: at, label: step.capture, ...look });
    } else if ('key' in step) {
      events.push({ frame: frame(), key: step.key, down: 'down' in step ? step.down : true });
      if ('press' in step) {
        elapsed += step.holdMs ?? 80;
        events.push({ frame: frame(), key: step.key, down: false });
      }
    } else if ('move' in step) mouse('move', step.move);
    else if ('mouseDown' in step) button('down', step.mouseDown, step.button);
    else if ('mouseUp' in step) button('up', step.mouseUp, step.button);
    else if ('click' in step) {
      button('down', step.click, step.button);
      mouse('up', step.click, step.button);
    } else if ('drag' in step) {
      const { from, to, durationMs = 300 } = step.drag;
      const first = frame();
      button('down', from);
      elapsed += durationMs;
      const last = frame();
      for (let i = first + 1; i < last; i++) {
        const t = (i - first) / (last - first);
        events.push({ frame: i, kind: 'move', point: [from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])] });
      }
      button('up', to);
    }
  }
  // Whoever plays after the script starts behind its last picture.
  return { events, captures, end, scriptEnd: Math.min(end, Math.max(frameAt(elapsed), lastInput, lastCapture + 1)), viewport: request.viewport ?? GAME_VIEWPORT_DEFAULT };
}

/** The frames to show out of `count`. Named shots take priority over sampling. Repeated labels at the same instant each get an artifact. */
export function godotFrameSamples(count: number, request: ParsedGamePlaytestRequest) {
  const { captures } = godotInputTimeline(request);
  const last = count - 1;
  const shots = captures.filter(shot => shot.frame <= last);
  // The pictures of a burst become one image, so they take no room from the frames of the report.
  const filmed = shots.filter(shot => gameBurstOf(shot.label)).length;
  const occupied = new Set(shots.filter(shot => !gameBurstOf(shot.label)).map(shot => shot.frame));
  // Keep the last visible frame even if earlier periodic shots fill the limit.
  const add = (frame: number) => {
    if (occupied.has(frame) || shots.length - filmed >= GAME_PLAYTEST_LIMITS.frames) return;
    occupied.add(frame);
    shots.push({ frame });
  };
  add(last);
  for (let at = 0; at < request.durationMs && frameAt(at) < last; at += request.captureIntervalMs) add(frameAt(at));
  return shots.sort((a, b) => a.frame - b.frame).map(shot => ({ ...shot, atMs: shot.frame * 1000 / GODOT_MOVIE_FPS }));
}

export function godotMovieSamples<Frame>(files: readonly Frame[], request: ParsedGamePlaytestRequest) {
  return godotFrameSamples(files.length, request).map(({ frame, atMs, label }) => ({ file: files[frame]!, atMs, label }));
}

// A scripted run is ephemeral. Preserve the project's autoloads, override.cfg, imported
// assets and UID cache.
const GODOT_CACHE = new Set(['imported', 'uid_cache.bin', 'global_script_class_cache.cfg', 'extension_list.cfg', 'scene_groups_cache.cfg', 'mono']);
export function skipInGodotCopy(name: string, relativeDir: string, isDirectory: boolean): boolean {
  if (['export_credentials.cfg', 'export_presets.cfg', 'desktop.ini', 'thumbs.db'].includes(name)) return true;
  if (name.startsWith('.') && !['.godot', '.import', '.gdignore'].includes(name)) return true;
  if (!relativeDir && isDirectory && ['build', 'dist', 'exports', 'export'].includes(name)) return true;
  return relativeDir === '.godot' && !GODOT_CACHE.has(name);
}

// A project can write arbitrary files into its copy. Limit reads even if a file changes
// after inspecting its metadata and never use a label or game-supplied path as a filename.
export async function readPlaybackBytes(dir: string, name: string, maxBytes: number): Promise<Buffer | null> {
  const file = path.join(dir, name);
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || info.isSymbolicLink() || info.size > maxBytes || (await realpath(dir)) !== dir) {
    throw new Error('Unsafe or oversized Godot state file');
  }
  const reader = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await reader.read(buffer);
    if (bytesRead !== info.size) throw new Error('Godot state changed during capture');
    return buffer.subarray(0, bytesRead);
  } finally { await reader.close(); }
}
const readPlaybackFile = async (dir: string, name: string, maxBytes: number): Promise<string | null> =>
  (await readPlaybackBytes(dir, name, maxBytes))?.toString('utf8') ?? null;

/** The game's own scripts in which `pattern` occurs. */
export async function scriptsWith(copy: string, pattern: RegExp): Promise<string[]> {
  const scripts = (await readdir(copy, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.gd'))
    .map(entry => path.relative(copy, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter(name => !name.startsWith('addons/') && !name.startsWith('.')).sort();
  const found: string[] = [];
  for (const name of scripts) if (pattern.test(await readFile(path.join(copy, name), 'utf8'))) found.push(name);
  return found;
}

const READS_REAL_MOUSE = /^[^#\n]*\bget_(?:global_|local_)?mouse_position\s*\(/m;
/**
 * Godot answers these calls with the mouse on the user's desk. A replay cannot set that without
 * moving it, so the game aims somewhere else than the script says while every step "passes".
 */
async function realMouseNotes(copy: string): Promise<string[]> {
  const reading = await scriptsWith(copy, READS_REAL_MOUSE);
  return reading.length ? [`${reading.slice(0, 8).join(', ')} ${reading.length > 1 ? 'ask' : 'asks'} Godot where the mouse is. In a replay that is the real mouse of this computer, not the place this script points at. Keep the \`event.position\` of the last InputEventMouse instead; \`get_canvas_transform().affine_inverse() * position\` turns it into a place in the world.`] : [];
}

/** Whether the game opens maximised or fullscreen, so that only a private copy stays out of the user's way. */
export async function godotFillsScreen(projectDir: string, cwd = '.'): Promise<boolean> {
  const config = await readFile(path.join(projectDir, cwd, 'project.godot'), 'utf8').catch(() => '');
  return /^window\/size\/mode=[234]\s*$/m.test(config);
}

/**
 * A private copy that records well. Godot crops its recording to the size in the project's settings,
 * whatever window it was given, so another window size goes into the copy's settings as well.
 */
export async function copyGodotGame(projectDir: string, movieDir: string, cwd = '.', viewport?: GameViewport, recorded = true) {
  const root = await realpath(projectDir);
  const source = await realpath(path.resolve(root, cwd));
  const relative = path.relative(root, source);
  if (path.isAbsolute(cwd) || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
    throw new Error('Engine command cwd is outside the project');
  }
  const copy = path.join(await realpath(movieDir), 'game');
  await copyGameFiles(source, copy, { label: 'Godot recordings', skip: skipInGodotCopy });
  const config = path.join(copy, 'project.godot');
  if (!(await lstat(config)).isFile()) throw new Error('Missing project.godot in playtest copy');
  const keeper = 'pixo_window_' + randomUUID().replaceAll('-', '');
  await writeFile(path.join(copy, keeper + '.gd'), godotWindowKeeper(recorded), { flag: 'wx' });
  await appendFile(config, GODOT_MOVIE_SETTINGS + godotWindowSettings(recorded) + (viewport
    ? `window/size/window_width_override=${viewport.width}\nwindow/size/window_height_override=${viewport.height}\n` : '')
    + `\n[autoload]\n${keeper}="*res://${keeper}.gd"\n`);
  return { copy, config };
}

/** `realMs` ends a run on the fast clock before the whole command is cut off. */
export async function prepareGodotPlayback(projectDir: string, movieDir: string, request: ParsedGamePlaytestRequest, cwd = '.', options: { realMs?: number } = {}) {
  const { copy, config } = await copyGodotGame(projectDir, movieDir, cwd, request.viewport, !request.fast);
  const id = randomUUID().replaceAll('-', '');
  const name = 'pixo_input_' + id;
  const { captures, scriptEnd, ...schedule } = godotInputTimeline(request);
  const fast = request.fast ? godotFastSchedule(request, scriptEnd, options.realMs) : undefined;
  if (fast && isGameBlindPlayer(request.player)) fast.player = await addGodotBlindPlayer(copy, name, request.player);
  const notes = fast || schedule.events.some(event => 'kind' in event) ? await realMouseNotes(copy) : [];
  if (fast) notes.push(...await godotRealClockNotes(copy));
  if (request.viewport && !fast && /^window\/stretch\/mode="viewport"\s*$/m.test(await readFile(config, 'utf8'))) {
    notes.push('This game draws at its own size (window/stretch/mode="viewport"), so the recording has that size and not the one asked for.');
  }
  await writeFile(path.join(copy, name + '.json'), JSON.stringify({ ...schedule, ownScript: (request.script.length > 0 || request.player !== undefined) && !request.preset, ...fast, snapshotBytes: GAME_ASSERTION_LIMITS.snapshotBytes }), { flag: 'wx' });
  if (captures.some(({ look }) => look !== undefined)) await addGodotEye(copy, name);
  if (fast) await addGodotListener(copy, name);
  if (fast && (request.player || watchesGodotRound(request))) await addGodotWatcher(copy, name);
  if (fast && watchesGodotRound(request)) await Promise.all([addGodotLooker(copy, name), addGodotDrawn(copy, name), addGodotHider(copy, name)]);
  await writeFile(path.join(copy, name + '.gd'), GODOT_INPUT_HANDS + GODOT_LOOK + (fast ? GODOT_FAST_CLOCK : GODOT_RECORDED_CLOCK), { flag: 'wx' });
  await appendFile(config, '\n[autoload]\nPixoInput' + id + '="*res://' + name + '.gd"\n');
  return {
    projectDir: copy,
    /** What the reader of the report has to know about this replay. */
    notes,
    completed: async () => (await readPlaybackFile(copy, name + '.done', 2)) === 'ok',
    /** What each picture that is compared shows, by its name. A game that paints everything itself has none. */
    drawings: async (): Promise<Map<string, GameDrawing>> => {
      const seen = new Map<string, GameDrawing>();
      for (const { label, look } of captures) {
        const drawing = look === undefined ? null : await readGodotDrawing(copy, `${name}.look-${look}.json`);
        if (label && drawing) seen.set(label, drawing);
      }
      return seen;
    },
    /** What a run on the fast clock wrote down, also when it ended early. */
    round: () => readGodotFastRound(copy, name, request),
    snapshots: async (): Promise<GameSnapshot[]> => {
      const result: GameSnapshot[] = [];
      if (!request.assertGenre && !request.assertions?.length) return result;
      for (const [index, capture] of captures.entries()) {
        const text = await readPlaybackFile(copy, name + '.state-' + index + '.json', GAME_ASSERTION_LIMITS.snapshotBytes);
        if (text === null) continue;
        let state: unknown;
        try { state = JSON.parse(text); } catch { throw new Error('Invalid Godot state JSON'); }
        const snapshot = { step: capture.label, state };
        if (!isGameSnapshot(snapshot)) throw new Error('Invalid Godot state snapshot');
        result.push(snapshot);
      }
      return result;
    },
  };
}

// Static driver. No request, project text or user-controlled path becomes executable GDScript.
// Input.parse_input_event drives both InputMap polling and scene/UI event receivers.
const GODOT_INPUT_HANDS = `extends Node

var schedule: Dictionary
var tick := 0
var cursor := 0
var stem: String
var held := {}
var pressed := 0 # MOUSE_BUTTON_MASK_* of the buttons held
var pointer := Vector2.ZERO

func _ready() -> void:
    process_mode = Node.PROCESS_MODE_ALWAYS
    process_priority = -10000
    stem = get_script().resource_path.get_basename()
    schedule = JSON.parse_string(FileAccess.get_file_as_string(stem + ".json"))
    # The starters' title screen skips itself in a recording. Someone's own script starts where a player does.
    if schedule.ownScript:
        get_tree().set_meta("replays_script", true)
    else:
        get_tree().set_meta("replays_preset", true)

func _send(event: InputEventWithModifiers) -> void:
    event.shift_pressed = held.has("Shift")
    event.alt_pressed = held.has("Alt")
    event.ctrl_pressed = held.has("Control")
    Input.parse_input_event(event)
    Input.flush_buffered_events()

func _key(id: String, down: bool) -> void:
    var key := InputEventKey.new()
    var code := OS.find_keycode_from_string("Ctrl" if id == "Control" else id.trim_prefix("Arrow").to_upper())
    if code == KEY_NONE:
        push_error("Unknown playtest key " + id)
        return
    if down:
        held[id] = true
    else:
        held.erase(id)
    key.keycode = code
    key.physical_keycode = code
    key.pressed = down
    if down and id.length() == 1:
        key.unicode = (id.to_upper() if held.has("Shift") else id.to_lower()).unicode_at(0)
    elif down and id == "Space":
        key.unicode = 32
    _send(key)

func _mouse(kind: String, position: Vector2, index := MOUSE_BUTTON_LEFT) -> void:
    var event: InputEventMouse
    if kind == "move":
        var motion := InputEventMouseMotion.new()
        motion.relative = position - pointer
        event = motion
    else:
        var button := InputEventMouseButton.new()
        button.button_index = index
        button.pressed = kind == "down"
        pressed = pressed | (1 << (index - 1)) if button.pressed else pressed & ~(1 << (index - 1))
        event = button
    pointer = position
    event.position = pointer
    event.global_position = pointer
    event.button_mask = pressed
    _send(event)

# Optional project API: the current scene exposes openpixo_state() -> Dictionary.
# Serialize immediately so later mutations cannot change a previous capture.
func _snapshot(index: int) -> void:
    var scene := get_tree().current_scene
    if scene == null or not scene.has_method("openpixo_state"):
        return
    var state: Variant = scene.call("openpixo_state")
    if not state is Dictionary:
        push_error("openpixo_state() must return a Dictionary")
        return
    var text := JSON.stringify(state)
    if text.to_utf8_buffer().size() > schedule.snapshotBytes:
        push_error("Godot state exceeds the snapshot size limit")
        return
    var output := FileAccess.open(stem + ".state-" + str(index) + ".json", FileAccess.WRITE)
    output.store_string(text)
    output.close()

# What the current frame shows, for a picture that is put beside its target.
func _look(index: int) -> void:
    _write_look(stem + "_eye.gd", stem + ".look-" + str(index) + ".json")

func _follow_script() -> void:
    var events: Array = schedule.events
    while cursor < events.size() and events[cursor].frame <= tick:
        var item: Dictionary = events[cursor]
        cursor += 1
        if item.has("snapshot"):
            _snapshot(int(item.snapshot))
        elif item.has("look"):
            # The game has yet to work out this frame.
            RenderingServer.frame_pre_draw.connect(_look.bind(int(item.look)), CONNECT_ONE_SHOT)
        elif item.has("key"):
            _key(item.key, item.down)
        else:
            var screen := Vector2(get_window().size)
            var source := Vector2(schedule.viewport.width, schedule.viewport.height)
            _mouse(item.kind, Vector2(item.point[0], item.point[1]) * screen / source,
                MOUSE_BUTTON_RIGHT if item.get("button") == "right" else MOUSE_BUTTON_LEFT)

func _let_go() -> void:
    for id in held.keys():
        _key(id, false)
    for index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT]:
        if pressed & (1 << (index - 1)):
            _mouse("up", pointer, index)
`;

/** Every frame goes into Godot's recording. */
const GODOT_RECORDED_CLOCK = `
func _process(_delta: float) -> void:
    _follow_script()
    if tick >= schedule.end:
        set_process(false)
        _let_go()
        var done := FileAccess.open(stem + ".done", FileAccess.WRITE)
        done.store_string("ok")
        done.close()
    tick += 1
`;
