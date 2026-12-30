import { GAME_BURST, GAME_FREEZE_MS, GAME_FREEZE_START_MS, GAME_LOOK_LIMITS, GAME_PLAYTEST_LIMITS, GAME_VIEWPORT_DEFAULT, GameListener, GameWatcher, gameBurstTimes, gameFastStateFields, gamePlaytestFreezes, isGameBlindPlayer, parseGameBurst, type GameFastState, type GameLookNotes,
  type GameHeardReport, type GamePlaytestBurst, type GamePlaytestFreeze, type GamePlaytestPoint, type GameWatchReport, type ParsedGamePlaytestRequest } from '@openpixo/contracts';
import { readGodotBlindRound } from './playtest-godot-blind.js';
import { godotFrameSamples, readPlaybackBytes, scriptsWith } from './playtest-godot-input.js';
import { readGodotHeard } from './playtest-godot-heard.js';
import { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';
import { readGodotLook } from './playtest-godot-look.js';
import { readGodotWalk } from './playtest-godot-walk.js';
import { readGodotWatch } from './playtest-godot-watch.js';

/**
 * A Godot game on its own clock, as fast as this PC can work it out.
 *
 * With a fixed frame rate and no recording Godot does not wait for real time, and a minimised window
 * draws only when it is asked to. Measured 2026-12-29: nine thousand frames, five minutes of play, in 1.8 s.
 * Before that a replay ended after 30 s, so nobody could see a whole round of a Godot game. An agent that had
 * to show a ten-minute trip (堕天) first built a second save system into the game to carry one replay into the next.
 */

/** Game time between two questions to the player, as in a web game: a quick person's reaction. */
const THINK_FRAMES = GODOT_MOVIE_FPS / 10;
/** Drawn before each picture. Particles and shaders move only in frames that are drawn. */
const SEEN_FRAMES = GODOT_MOVIE_FPS;
const ROUND_BYTES = 1024 * 1024;
const PICTURE_BYTES = 20 * 1024 * 1024;

export interface GodotFastRound {
  durationMs: number;
  /** Ended where it should: at the asked game time, or because the player said it was done. */
  completed: boolean;
  played: boolean;
  problem?: string;
  states: GameFastState[];
  frames: { atMs: number; label?: string; picture: Buffer }[];
  /** The moments the player asked to film. */
  bursts: GamePlaytestBurst[];
  /** When one frame took so much real time that a player sees the game hang. */
  freezes: GamePlaytestFreeze[];
  /** What a walk wrote down. Its pictures are among the frames. */
  walk?: string;
  /** What the round looked like beside what counted in it. */
  watch?: GameWatchReport;
  /** Measures what the round sounded like. It takes a second or two, so the pictures are saved meanwhile. Never fails. */
  hear?: () => Promise<GameHeardReport | undefined>;
  /** Where its pictures could show a line that nobody means. */
  look?: GameLookNotes;
}

/** A round nobody plays has nothing to compare, and a walk makes its own notes. */
export const watchesGodotRound = (request: ParsedGamePlaytestRequest): boolean => !request.walk && (request.player !== undefined || request.script.length > 0);

const lastFrame = (request: ParsedGamePlaytestRequest) => Math.ceil(request.durationMs * GODOT_MOVIE_FPS / 1000);

/** What the driver needs beside the input script. */
export function godotFastSchedule(request: ParsedGamePlaytestRequest, scriptEnd: number, realMs = 100_000) {
  const scripted = request.script.flatMap(step => 'burst' in step ? [step.burst] : []);
  return {
    shots: godotFrameSamples(lastFrame(request), request).map(({ frame, label, look }) => ({ frame, ...(label ? { label } : {}), ...(look === undefined ? {} : { look }) })),
    // When the pictures of a player's burst are due, in thousandths of its length.
    film: { shares: gameBurstTimes({ seconds: 1 }), seconds: GAME_BURST.seconds, shortest: GAME_BURST.minSeconds, longest: GAME_BURST.maxSeconds, zoom: GAME_BURST.maxZoom,
      scripted, most: GAME_BURST.perPlaytest - scripted.length },
    seen: SEEN_FRAMES, think: THINK_FRAMES, scriptEnd, realMs, player: request.player ?? '', walk: request.walk === true, health: request.health ?? '', watch: watchesGodotRound(request),
    // One that sees nothing presses in vain by design.
    aims: !isGameBlindPlayer(request.player),
    sample: Math.round(Math.max(1000, request.durationMs / 12) * GODOT_MOVIE_FPS / 1000),
  };
}

export function godotFastArgs(argv: string[], durationMs: number, viewport?: { width: number; height: number }): string[] {
  if (argv.some(arg => ['--headless', '--no-window', '--write-movie', '--fixed-fps', '--quit-after'].includes(arg))) throw new Error('A Godot playtest cannot use headless or conflicting movie flags');
  // The driver ends the run. The frame limit is only for a game in which it never started.
  return [...argv, ...(viewport ? ['--resolution', `${viewport.width}x${viewport.height}`] : []), '--audio-driver', 'Dummy', '--disable-vsync',
    '--fixed-fps', String(GODOT_MOVIE_FPS), '--quit-after', String(Math.ceil(durationMs * GODOT_MOVIE_FPS / 1000) + 3 * GODOT_MOVIE_FPS)];
}

/** Rules that ask the computer for the time do not run faster with the game. */
export async function godotRealClockNotes(copy: string): Promise<string[]> {
  const reading = await scriptsWith(copy, /^[^#\n]*\bTime\s*\.\s*get_(?:ticks_[mu]sec|unix_time_from_system)\s*\(/m);
  return reading.length ? [`${reading.slice(0, 8).join(', ')} ${reading.length > 1 ? 'read' : 'reads'} the computer's clock (Time.get_ticks_msec and the like). It hardly moves while a whole round is played in seconds, so whatever is counted with it does not happen in time. Add up \`delta\` or use a Timer for the rules of the game.`] : [];
}

export async function readGodotFastRound(copy: string, name: string, request: ParsedGamePlaytestRequest): Promise<GodotFastRound | null> {
  const text = await readPlaybackBytes(copy, name + '.round.json', ROUND_BYTES);
  if (!text) return null;
  const value = JSON.parse(text.toString('utf8')) as { frame?: unknown; done?: unknown; played?: unknown; problem?: unknown; shots?: unknown; states?: unknown; bursts?: unknown; stalls?: unknown };
  const atMs = (frame: unknown): number => {
    if (typeof frame !== 'number' || !Number.isFinite(frame) || frame < 0) throw new Error('Invalid Godot round');
    return Math.min(request.durationMs, Math.round(frame * 1000 / GODOT_MOVIE_FPS));
  };
  if (!Array.isArray(value.shots) || !Array.isArray(value.states) || value.states.length > GAME_PLAYTEST_LIMITS.fastStates) throw new Error('Invalid Godot round');
  const frames: GodotFastRound['frames'] = [];
  for (const [index, shot] of (value.shots as { frame?: unknown; label?: unknown }[]).slice(0, GAME_PLAYTEST_LIMITS.pictures).entries()) {
    const picture = await readPlaybackBytes(copy, `${name}.shot-${index}.jpg`, PICTURE_BYTES);
    const label = typeof shot?.label === 'string' && /^[\w-]{1,64}(?:#\d{1,2})?$/.test(shot.label) ? shot.label : undefined;
    if (picture) frames.push({ atMs: atMs(shot?.frame), picture, ...(label ? { label } : {}) });
  }
  // The driver has checked them already. The file lies in the game's own folder, so they are checked again.
  const wrong = (why: string): never => { throw new Error(`Invalid Godot round: ${why}`); };
  const point = (at: unknown): GamePlaytestPoint => Array.isArray(at) && at.length === 2 && at.every(Number.isFinite) ? [Number(at[0]), Number(at[1])] : wrong('a burst has no place');
  const bursts = Array.isArray(value.bursts) ? value.bursts.slice(0, GAME_BURST.perPlaytest).map(item => parseGameBurst(item as Record<string, unknown>, point, wrong)) : [];
  const stalls = Array.isArray(value.stalls) ? (value.stalls as unknown[]).filter((item): item is [number, number] => Array.isArray(item) && item.length === 2 && item.every(Number.isFinite)) : [];
  const walked = request.walk ? await readGodotWalk(copy, name, PICTURE_BYTES) : null;
  frames.push(...(walked?.pictures ?? []).map(({ label, picture }) => ({ atMs: 0, label, picture })));
  const watcher = watchesGodotRound(request) ? new GameWatcher(request.viewport ?? GAME_VIEWPORT_DEFAULT) : null;
  const notes = watcher ? await readGodotWatch(copy, name) : [];
  watcher?.add(notes);
  if (watcher && isGameBlindPlayer(request.player)) watcher.round = await readGodotBlindRound(copy, name) ?? undefined;
  const look = watcher && await readGodotLook(copy, name, atMs);
  const hear = () => {
    const listener = new GameListener(request.viewport ?? GAME_VIEWPORT_DEFAULT); listener.add(notes);
    for (const { burst, moment, seconds = GAME_BURST.seconds } of bursts) { const first = frames.find(({ label }) => label === `${burst}#1`); if (first) listener.film(moment, first.atMs, seconds); }
    return readGodotHeard(copy, name, listener, atMs(value.frame));
  };
  return {
    ...(walked ? { walk: walked.walk } : {}), ...(watcher ? { watch: watcher.report(), hear } : {}), ...(look ? { look } : {}),
    durationMs: atMs(value.frame), completed: value.done === true, played: value.played === true, frames, bursts,
    freezes: gamePlaytestFreezes(stalls.map(([frame, ms]) => ({ atMs: atMs(frame), ms })), GAME_FREEZE_START_MS.fast),
    ...(typeof value.problem === 'string' && value.problem ? { problem: value.problem.slice(0, GAME_PLAYTEST_LIMITS.messageLength) } : {}),
    states: (value.states as { frame?: unknown; state?: unknown }[]).map(item => ({ atMs: atMs(item?.frame), state: gameFastStateFields(item?.state) })),
  };
}

/** Follows the helpers of the input driver. `tick` is the frame that is about to be worked out. */
export const GODOT_FAST_CLOCK = `
const LONG_KEYS := ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "Enter", "Escape", "Tab", "Backspace", "Shift", "Control", "Alt"]
var shots := []
var filmed := []
var states := []
var stalls := []
var rested := 0
var releases := []
var wanted := {}
var player: Object
var walker: Object
var watcher: Object
var looker: Object
var listener: Object
# The frame a picture was just taken of.
var pictured := -1
# How many arguments its play() takes: the third is what a player sees.
var takes := 2
var played := false
var finished := false
var problem := ""

func _process(_delta: float) -> void:
    if finished:
        return
    # Everything since the last call was the game's own work: one whole frame of it.
    var spent := Time.get_ticks_msec() - rested
    if rested > 0 and spent >= ${GAME_FREEZE_MS} and stalls.size() < 200:
        stalls.append([maxi(0, tick - 1), spent])
    _drive()
    rested = Time.get_ticks_msec()

func _drive() -> void:
    # The frame before this one is complete now: show it.
    if shots.size() < schedule.shots.size():
        var next: int = schedule.shots[shots.size()].frame
        if tick > next - schedule.seen:
            RenderingServer.force_draw(false, 1.0 / ${GODOT_MOVIE_FPS})
        while shots.size() < schedule.shots.size() and int(schedule.shots[shots.size()].frame) < tick:
            var shot: Dictionary = schedule.shots[shots.size()]
            _picture(tick - 1, shot.get("label", ""))
            if shot.has("look"):
                _look(int(shot.look))
    if tick > schedule.end:
        return _finish(true)
    if Time.get_ticks_msec() > schedule.realMs:
        return _finish(false)
    _listen()
    if schedule.watch or schedule.player != "":
        _watch()
    if schedule.watch:
        _look_for_lines()
    if tick > 0 and tick % int(schedule.sample) == 0:
        _note_state(tick)
    played = played or (cursor < schedule.events.size() and schedule.events[cursor].frame <= tick and not schedule.events[cursor].has("snapshot"))
    if schedule.watch:
        _note_script()
    _follow_script()
    _release_due()
    if (schedule.player != "" or schedule.walk) and tick >= schedule.scriptEnd and (tick - int(schedule.scriptEnd)) % int(schedule.think) == 0:
        _ask_player()
    if not finished:
        tick += 1

func _ms() -> int:
    return int(tick * 1000.0 / ${GODOT_MOVIE_FPS})

func _listen() -> void:
    if listener == null:
        listener = load(stem + "_heard.gd").new()
        if schedule.watch:
            listener.output = FileAccess.open(stem + ".heard.jsonl", FileAccess.WRITE)
        listener.begin(get_tree())
    listener.hear(int(maxi(0, tick - 1) * 1000.0 / ${GODOT_MOVIE_FPS}))

func _watch() -> void:
    if watcher == null:
        watcher = load(stem + "_watch.gd").new()
        watcher.root = get_tree().root
        watcher.window = Vector2(schedule.viewport.width, schedule.viewport.height)
        if schedule.watch:
            watcher.output = FileAccess.open(stem + ".watch.jsonl", FileAccess.WRITE)
    watcher.now = _ms()
    if schedule.watch:
        watcher.look(tick, _ms(), _state)
        if tick % int(schedule.think) == 0:
            _look_for_hero()

# The walker knows what is drawn, and nobody asks it to walk.
var seer: Object
func _look_for_hero() -> void:
    if seer == null:
        seer = load(stem + "_walk.gd").new()
        seer.root = get_tree().root
        seer.fine = 32
        seer.hider = load(stem + "_hidden.gd").new()
        seer.hider.root = seer.root
    seer.now = _ms()
    var lost: Variant = seer.hider.follow(seer._places(), _ms())
    if lost != null:
        watcher._say(["h"] + lost)

# Nothing has moved since the last frame was drawn, so what stands where now is what its picture shows.
func _look_for_lines() -> void:
    var asks := tick > 0 and tick % ${GAME_LOOK_LIMITS.everyMs * GODOT_MOVIE_FPS / 1000} == 0
    if pictured < 0 and not asks:
        return
    if looker == null:
        looker = load(stem + "_look.gd").new()
        looker.watcher = watcher
    if watcher.seen_at != _ms():
        watcher.see(_ms())
    if pictured >= 0:
        looker.see(pictured, true)
    elif looker.wants(tick - 1) != "":
        RenderingServer.force_draw(false, 1.0 / ${GODOT_MOVIE_FPS})
        schedule.shots.insert(shots.size(), {"frame": tick - 1})
        _picture(tick - 1, "pixo-look#" + str(looker.asked))
        looker.see(tick - 1, true)
    pictured = -1

# What the script is about to do. A key held for longer is a way to walk, not a wish of its own.
func _note_script() -> void:
    var next := cursor
    while next < schedule.events.size() and schedule.events[next].frame <= tick:
        var item: Dictionary = schedule.events[next]
        next += 1
        if item.get("kind") == "down":
            watcher.input(_ms(), "click", Vector2(item.point[0], item.point[1]))
        elif item.has("key") and item.down and schedule.events.slice(next, next + 8).any(func(other): return other.get("key") == item.key and not other.down and other.frame - item.frame <= 6):
            watcher.input(_ms(), "press", item.key)

func _state() -> Dictionary:
    var scene := get_tree().current_scene
    if scene == null or not scene.has_method("openpixo_state"):
        return {}
    var state: Variant = scene.call("openpixo_state")
    return state if state is Dictionary else {}

func _note_state(frame: int) -> void:
    if states.size() >= ${GAME_PLAYTEST_LIMITS.fastStates}:
        return
    var plain := {}
    var state := _state()
    for key in state:
        var value: Variant = state[key]
        if value == null or value is bool or value is int or value is float:
            plain[str(key)] = value
        elif value is String or value is StringName:
            plain[str(key)] = str(value).left(80)
    if not plain.is_empty():
        states.append({"frame": frame, "state": plain})
    _write(false)

func _picture(frame: int, label := "") -> void:
    if label != "" and (not label.contains("#") or label.ends_with("#1")):
        _note_state(frame)
    var image := get_viewport().get_texture().get_image()
    if image == null or image.save_jpg(stem + ".shot-" + str(shots.size()) + ".jpg", 0.9) != OK:
        push_error("The picture at " + _clock(frame) + " could not be taken")
    shots.append({"frame": frame, "label": label} if label != "" else {"frame": frame})
    pictured = frame
    _write(false)

# The player asks again and again while the moment lasts, so a name counts once.
func _film(wish: Dictionary) -> void:
    var id := str(wish.burst)
    if filmed.size() >= int(schedule.film.most) or id in schedule.film.scripted or filmed.any(func(other): return other.burst == id):
        return
    var burst := {"burst": id}
    if not RegEx.create_from_string("^[A-Za-z0-9_-]{1,64}$").search(id):
        return _stop("it named a burst " + id + ". A name has letters, digits, _ and -")
    for limits in [["seconds", schedule.film.shortest, schedule.film.longest], ["zoom", 1.0, schedule.film.zoom]]:
        var value: Variant = wish.get(limits[0])
        if value == null:
            continue
        if not (value is int or value is float) or value < limits[1] or value > limits[2]:
            return _stop("%s of a burst goes from %s to %s" % limits)
        burst[limits[0]] = value
    if wish.get("around") != null:
        var at: Variant = _place(wish.around)
        if at == null:
            return _stop("it films around " + str(wish.around) + ", outside the window")
        burst["around"] = [wish.around[0], wish.around[1]]
    if wish.get("moment") != null:
        burst["moment"] = wish.moment
    filmed.append(burst)
    var place := shots.size()
    for index in schedule.film.shares.size():
        var due := tick + roundi(float(schedule.film.shares[index]) * float(burst.get("seconds", schedule.film.seconds)) * ${GODOT_MOVIE_FPS} / 1000.0)
        if due >= int(schedule.end):
            return
        while place < schedule.shots.size() and int(schedule.shots[place].frame) <= due:
            place += 1
        schedule.shots.insert(place, {"frame": due, "label": id + "#" + str(index + 1)})

func _clock(frame: int) -> String:
    var seconds := frame / ${GODOT_MOVIE_FPS}
    return "%d:%02d" % [seconds / 60, seconds % 60]

func _write(done: bool) -> void:
    var output := FileAccess.open(stem + ".round.json", FileAccess.WRITE)
    if output:
        output.store_string(JSON.stringify({"frame": tick, "done": done, "played": played, "problem": problem, "shots": shots, "states": states, "bursts": filmed, "stalls": stalls}))
        output.close()

func _finish(done: bool) -> void:
    finished = true
    # Where it stopped early is the picture that matters most.
    if tick <= schedule.end:
        RenderingServer.force_draw(false, 1.0 / ${GODOT_MOVIE_FPS})
        if shots.filter(func(shot): return not str(shot.get("label", "")).contains("#")).size() >= ${GAME_PLAYTEST_LIMITS.frames}:
            shots.pop_back()
        _picture(tick)
    _note_state(tick)
    _let_go()
    _write(done)
    _write_walk()
    if watcher:
        watcher.output = null
    if schedule.watch and watcher and pictured >= 0:
        _look_for_lines()
    if looker:
        looker.write(stem + ".look.json")
    if listener:
        listener.write(stem)
    if player is Node:
        player.free()
    get_tree().quit()

func _exit_tree() -> void:
    if not finished:
        problem = "The game closed itself at " + _clock(tick) + "."
        _write(false)
        _write_walk()
        if listener:
            listener.write(stem)

func _write_walk() -> void:
    if player and not schedule.aims:
        var told := FileAccess.open(stem + ".blind.json", FileAccess.WRITE)
        if told:
            told.store_string(JSON.stringify(player.report()))
            told.close()
    var output := FileAccess.open(stem + ".walk.json", FileAccess.WRITE) if walker else null
    if output:
        output.store_string(JSON.stringify(walker.written()))
        output.close()

func _stop(why: String) -> void:
    problem = "The player " + str(schedule.player) + " stopped at " + _clock(tick) + ": " + why + "."
    _finish(false)

func _release_due() -> void:
    for item in releases.duplicate():
        if item.frame <= tick:
            releases.erase(item)
            if item.has("key"):
                _key(item.key, false)
            else:
                _mouse("up", item.point, item.button)

func _key_name(value: Variant) -> String:
    var id := str(value)
    if id.length() == 4 and id.begins_with("Key"):
        id = id.right(1).to_lower()
    elif id.length() == 6 and id.begins_with("Digit"):
        id = id.right(1)
    var letter := id.length() == 1 and (id.is_valid_int() or id.to_lower() != id.to_upper())
    return id if letter or id in LONG_KEYS else ""

# Null when it is no place in the window.
func _place(value: Variant) -> Variant:
    if not (value is Vector2 or value is Vector2i or (value is Array and value.size() == 2 and (value[0] is int or value[0] is float) and (value[1] is int or value[1] is float))):
        return null
    var at := Vector2(value[0], value[1])
    if not Rect2(0, 0, schedule.viewport.width, schedule.viewport.height).has_point(at):
        return null
    return at * Vector2(get_window().size) / Vector2(schedule.viewport.width, schedule.viewport.height)

func _ask_player() -> void:
    if player == null and schedule.player != "":
        var script: Variant = load("res://" + str(schedule.player))
        if not script is GDScript or not script.can_instantiate():
            return _stop("it has an error and could not be loaded")
        player = script.new()
        if not player.has_method("play"):
            return _stop("it has no function play(state: Dictionary, ms: int) -> Dictionary")
        for method in player.get_method_list():
            if method.name == "play":
                takes = method.args.size()
        # What the script left down is the player's now, to keep or to let go.
        for id in held:
            wanted[id] = true
    if schedule.walk and walker == null:
        walker = load(stem + "_walk.gd").new()
        walker.root = get_tree().root
        walker.hider = load(stem + "_hidden.gd").new()
        walker.hider.root = walker.root
        walker.helper = player
        walker.seen_by_helper = watcher if takes > 2 else null
        walker.health = schedule.health
        for id in held:
            wanted[id] = true
    var wish: Variant = (walker if walker else player).callv("play", [_state(), _ms()] + ([watcher] if takes > 2 and not walker else []))
    if wish == null:
        wish = {}
    if not wish is Dictionary:
        return _stop("play() has to return a Dictionary such as {\\"hold\\": [\\"D\\"], \\"click\\": [640, 360]}")
    if wish.get("reload") == true:
        return _stop("it asked for a reload, which only web games take. End this playtest there and play on in a second one with --keep-saves")
    if walker and wish.get("view") != null:
        RenderingServer.force_draw(false, 1.0 / ${GODOT_MOVIE_FPS})
        var image := get_viewport().get_texture().get_image()
        if image:
            image.save_jpg(stem + "." + str(wish.view).replace("#", "-") + ".jpg", 0.9)
    if wish.get("burst") != null:
        _film(wish)
        if finished:
            return
    var hold := {}
    for value in wish.get("hold", []):
        var id := _key_name(value)
        if id == "":
            return _stop("it asked for the key " + str(value) + ". Use playtest key names such as D, ArrowUp, Space or Enter")
        hold[id] = true
    for id in wanted.keys():
        if not hold.has(id):
            _key(id, false)
    for id in hold:
        if not wanted.has(id):
            played = true
            _key(id, true)
    wanted = hold
    var button := MOUSE_BUTTON_RIGHT if wish.get("button") == "right" else MOUSE_BUTTON_LEFT
    for kind in ["move", "click"]:
        if wish.get(kind) == null:
            continue
        var at: Variant = _place(wish[kind])
        if at == null:
            return _stop("it pointed at " + str(wish[kind]) + ", outside the " + str(int(schedule.viewport.width)) + "x" + str(int(schedule.viewport.height)) + " window")
        played = true
        _mouse("move", at)
        if kind == "click":
            if schedule.watch and schedule.aims:
                watcher.input(_ms(), "click", Vector2(wish.click[0], wish.click[1]))
            _mouse("down", at, button)
            releases.append({"frame": tick + 2, "point": at, "button": button})
    if wish.get("press") != null:
        var id := _key_name(wish.press)
        if id == "":
            return _stop("it asked for the key " + str(wish.press) + ". Use playtest key names such as D, ArrowUp, Space or Enter")
        if not held.has(id):
            played = true
            if schedule.watch and schedule.aims:
                watcher.input(_ms(), "press", id)
            _key(id, true)
            releases.append({"frame": tick + 2, "key": id})
    if wish.get("done") == true:
        _finish(true)
`;
