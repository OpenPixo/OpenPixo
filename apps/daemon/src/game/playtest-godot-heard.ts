import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_HEARD_FLAGS, GAME_HEARD_NOTES, GAME_HEARD_STEP_MS, measureGameSound, mixGameSounds, type GameHeardReport, type GameListener, type GameSoundSamples } from '@openpixo/contracts';
import { runFfmpeg } from '../assets/ops/audio.js';
import { readPlaybackBytes } from './playtest-godot-input.js';
import { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';

/**
 * Writes down which sounds a Godot game plays during a fast playtest and how loud each one is, in the notes that `game-heard-page.ts`
 * makes for web games: change both together. What they mean is worked out in `game-heard.ts`.
 *
 * Godot mixes sound in real time also with its silent driver, whatever the clock of the game does. In a round of five minutes that
 * takes two seconds a blow of half a second would never end: a game with eight players for its effects would find all of them busy
 * after the eighth and drop every other sound, and one that waits for `finished` would wait for minutes. So a sound ends when it
 * is due on the clock of the game, in every fast round, also when nobody listens.
 *
 * It looks at the players in the tree once a frame, so it does not matter which language the game is written in. The audio files are
 * measured outside the game when the round is over.
 */
const NOTE_BYTES = 16 * 1024 * 1024;
const GODOT_LISTENER = `extends RefCounted

const FRAME := 1.0 / ${GODOT_MOVIE_FPS}
const LOOP := ${GAME_HEARD_FLAGS.loop}
const LIMITED := ${GAME_HEARD_FLAGS.limited}
const AGAIN := ${GAME_HEARD_FLAGS.again}
const VARIED := ${GAME_HEARD_FLAGS.varied}
# A game can make another sound for every shot. More than these are not told apart.
const MOST := 256
# Music in several pieces. Godot 4.3 has them, so an older one must not read their names as types.
const SETS := {"AudioStreamPlaylist": ["stream_count", "get_list_stream"], "AudioStreamSynchronized": ["stream_count", "get_sync_stream"], "AudioStreamInteractive": ["clip_count", "get_clip_stream"]}
var tree: SceneTree
# Takes the notes. Null when nobody listens: then the sounds only follow the clock.
var output: FileAccess
var written := 0
var players := {}
var videos := []
var kinds := {}
var known := {}
var ids := 0
var limited := false
var silenced := ""
var hidden := false
var buses := {}

func begin(of: SceneTree) -> void:
    tree = of
    # In an older Godot a player does not say what it plays.
    if not ClassDB.class_has_method("AudioStreamPlayer", "has_stream_playback"):
        output = null
        return
    for type in ["AudioStreamPlayer", "AudioStreamPlayer2D", "AudioStreamPlayer3D", "VideoStreamPlayer"]:
        for node in tree.root.find_children("*", type, true, false):
            _meet(node)
    tree.node_added.connect(_meet)
    # A sound engine of its own plays without any of these nodes.
    if ["FmodServer", "FMODStudio", "Wwise", "AkSoundEngine"].any(func(name): return Engine.has_singleton(name) or ClassDB.class_exists(name)):
        output = null
    _note(["h"])

func _note(note: Array) -> void:
    if output:
        var line := JSON.stringify(note)
        written += line.length() + 1
        # Half of what was played would make silences that are none.
        if written > ${NOTE_BYTES}:
            line = "full"
        output.store_line(line)
        if line == "full":
            output = null

func _meet(node: Node) -> void:
    if node is AudioStreamPlayer or node is AudioStreamPlayer2D or node is AudioStreamPlayer3D:
        if not players.has(node.get_instance_id()):
            players[node.get_instance_id()] = {"node": node, "last": 0, "due": 0, "voices": []}
    elif node is VideoStreamPlayer:
        videos.append(node)

# One frame of the game is over. \`ms\` is when it began.
func hear(ms: int) -> void:
    buses.clear()
    for id in players.keys():
        var one: Dictionary = players[id]
        var node = one.node
        if not is_instance_valid(node):
            for voice in one.voices:
                _end(voice, ms)
            players.erase(id)
        elif node.has_stream_playback() or one.due > 0 or not one.voices.is_empty():
            _follow(one, node, ms)
    if not hidden and not videos.is_empty():
        videos = videos.filter(func(video): return is_instance_valid(video))
        if videos.any(func(video): return video.is_playing() and video.volume > 0.001):
            _hide()

# Something plays that nobody can name from outside.
func _hide() -> void:
    if not hidden:
        hidden = true
        _note(["x"])

func _follow(one: Dictionary, node: Node, ms: int) -> void:
    if not node.has_stream_playback():
        # The game stopped it.
        for voice in one.voices:
            _end(voice, ms)
        one.voices = []
        if one.due > 0 and node.can_process():
            one.due -= 1
            node.finished.emit()
        return
    var held: bool = node.stream_paused
    var latest: int = node.get_stream_playback().get_instance_id()
    var fresh: bool = latest != one.last
    var rate: float = node.pitch_scale * AudioServer.playback_speed_scale
    var over := 0
    for voice in one.voices.duplicate():
        if not voice.held:
            voice.at += FRAME * rate
        if voice.held != held:
            voice.held = held
            if held:
                _end(voice, ms)
            else:
                # It goes on where it was held.
                _start(voice, node, ms, AGAIN)
        if held:
            continue
        if voice.at >= voice.kind.length and not _loops(voice.kind.stream):
            # When it really was over, and a little before a next one that starts in this very frame.
            _end(voice, ms - 2 - int((voice.at - voice.kind.length) / maxf(rate, 0.01) * 1000))
            one.voices.erase(voice)
            over += 1
        else:
            _listen(voice, node, ms)
    if fresh:
        one.last = latest
        var kind := _kind(node.stream)
        var from: float = node.get_playback_position()
        # A player that is given another sound stops all it played.
        while not one.voices.is_empty() and (one.voices.size() >= node.max_polyphony or not is_same(one.voices[0].kind, kind)):
            # A sound that begins anew is a second one, unless the game only went to another place in it.
            var before: Dictionary = one.voices.pop_front()
            _end(before, ms if is_same(before.kind, kind) and from > 0.05 else ms - 2)
        if kind.is_empty():
            _hide()
        else:
            var voice := {"kind": kind, "at": from, "held": held}
            one.voices.append(voice)
            _start(voice, node, ms, 0)
    if not held and not node.playing:
        # The PC was slower than the game, so Godot came to the end first and tells the game itself.
        for voice in one.voices:
            _end(voice, ms + int(maxf(0, voice.kind.length - voice.at) / maxf(rate, 0.01) * 1000))
        one.voices = []
    elif over > 0 and not (fresh and node.max_polyphony == 1):
        if one.voices.is_empty() and not fresh:
            node.stop()
        one.due += over
    # A player that stands still with the game tells it when the game goes on.
    while one.due > 0 and is_instance_valid(node) and node.can_process():
        one.due -= 1
        node.finished.emit()

func _start(voice: Dictionary, node: Node, ms: int, flags: int) -> void:
    voice.id = 0
    if output == null:
        return
    var gain := _gain(node)
    # Too far away to be heard. It starts for the player when it comes near.
    if gain <= 0.001 and silenced == "" and node.volume_db > -60 and not node is AudioStreamPlayer:
        return
    ids += 1
    voice.id = ids
    voice.from = ms
    voice.next = ms
    voice.gain = -1.0
    var rate: float = node.pitch_scale * AudioServer.playback_speed_scale
    var loops := _loops(voice.kind.stream)
    _note(["a", ids, voice.kind.id, ms, -1, snappedf(voice.at, 0.001), snappedf(rate, 0.001), flags | voice.kind.flags | (LOOP if loops else 0) | (LIMITED if limited else 0)])
    # Music that waits at zero for its part is no setting.
    if silenced != "" or node.volume_db <= -60 and not loops:
        _note(["b", ids, silenced])
    _heard(voice, ms, gain)

func _listen(voice: Dictionary, node: Node, ms: int) -> void:
    if voice.id == 0:
        _start(voice, node, ms, 0)
    elif output and ms >= voice.next:
        _heard(voice, ms, _gain(node))

func _heard(voice: Dictionary, ms: int, gain: float) -> void:
    if voice.gain < 0 or absf(gain - voice.gain) > voice.gain * 0.03:
        voice.gain = gain
        _note(["v", voice.id, ms, snappedf(gain, 0.001)])
    # A blow swells and fades within a moment, music slowly.
    voice.next = ms if ms - voice.from < 400 else ms + ${GAME_HEARD_STEP_MS} - 1

func _end(voice: Dictionary, ms: int) -> void:
    if voice.id > 0:
        _note(["z", voice.id, ms])

# ---- What plays

func _loops(stream: AudioStream) -> bool:
    if stream is AudioStreamWAV:
        return stream.loop_mode != AudioStreamWAV.LOOP_DISABLED
    if stream is AudioStreamRandomizer:
        return _parts(stream).any(_loops)
    return stream.get("loop") == true or SETS.has(stream.get_class())

func _parts(stream: AudioStream) -> Array:
    var way: Array = ["streams_count", "get_stream"] if stream is AudioStreamRandomizer else SETS.get(stream.get_class(), [])
    if way.is_empty():
        return [stream]
    return range(stream.get(way[0])).map(func(i): return stream.call(way[1], i)).filter(func(part): return part != null)

# Empty when it cannot be told what this plays, as with an AudioStreamPolyphonic.
func _kind(stream: AudioStream) -> Dictionary:
    if stream == null:
        return {}
    var key := stream.get_instance_id()
    if known.has(key):
        return known[key]
    var parts := _parts(stream)
    var length := 0.0
    for part in parts:
        length = maxf(length, part.get_length())
    if parts.is_empty() or length <= 0.0:
        known[key] = {}
        return {}
    # Some games make the same sound anew for every shot.
    var id := stream.resource_path
    if id == "":
        id = str(key)
        if stream is AudioStreamWAV:
            id = "made %d" % hash([stream.data, stream.mix_rate, stream.loop_mode])
        elif stream is AudioStreamMP3:
            id = "made %d" % hash([stream.data, stream.loop])
    if not kinds.has(id):
        if kinds.size() >= MOST:
            return {}
        var name := _title(stream if stream.resource_path != "" or parts.size() == 1 and parts[0] == stream else parts[0])
        if stream.resource_path == "" and parts.size() > 1:
            name += " or %d more" % (parts.size() - 1)
        # Which of its files it took, and how high, stays its secret.
        var varied: bool = stream is AudioStreamRandomizer and (parts.size() > 1 or stream.random_pitch >= 1.1)
        kinds[id] = {"id": kinds.size() + 1, "stream": stream, "length": length, "flags": VARIED if varied else 0, "parts": parts}
        _note(["k", kinds[id].id, name.left(80), 0])
    known[key] = kinds[id]
    return kinds[id]

func _title(stream: AudioStream) -> String:
    if stream.resource_path.contains("::"):
        return stream.resource_name if stream.resource_name != "" else "a sound inside " + stream.resource_path.get_slice("::", 0).get_file()
    if stream.resource_path != "":
        return stream.resource_path.get_file()
    return stream.resource_name if stream.resource_name != "" else "sound %d made in code" % (kinds.size() + 1)

# ---- How loud it reaches the player, as Godot works it out itself

func _gain(node: Node) -> float:
    var gain := db_to_linear(node.volume_db)
    if node is AudioStreamPlayer2D:
        gain = _flat(node, gain)
    elif node is AudioStreamPlayer3D:
        gain = _deep(node)
    return gain * _bus(node.bus)

func _listens(node: Node, deep: bool) -> Viewport:
    var own: Viewport = node.get_viewport()
    if own == null:
        return null
    for view in [own, tree.root]:
        if view == null or not (view.audio_listener_enable_3d if deep else view.audio_listener_enable_2d):
            continue
        if view == own or (view.find_world_3d() == own.find_world_3d() if deep else view.find_world_2d() == own.find_world_2d()):
            return view
    return null

func _flat(node: AudioStreamPlayer2D, gain: float) -> float:
    var view := _listens(node, false)
    if view == null:
        return 0.0
    var size := view.get_visible_rect().size
    var by := view.global_canvas_transform * view.canvas_transform
    var ear := view.get_audio_listener_2d()
    var at := ear.global_position if ear else by.affine_inverse() * (size * 0.5)
    var away := node.global_position.distance_to(at)
    if away > node.max_distance:
        return 0.0
    var aside := (by * node.global_position - size * 0.5).x if ear == null else ((node.global_position - at).rotated(-ear.global_rotation) * by.get_scale()).x
    var strength: float = ProjectSettings.get_setting("audio/general/2d_panning_strength", 0.5)
    var right := clampf(clampf(aside / size.x, -1, 1) * node.panning_strength * strength * 0.5 + 0.5, 0, 1)
    return gain * pow(1.0 - away / node.max_distance, node.attenuation) * sqrt((right * right + (1 - right) * (1 - right)) / 2)

func _deep(node: AudioStreamPlayer3D) -> float:
    var view := _listens(node, true)
    if view == null or view.get_camera_3d() == null:
        return 0.0
    var ear: Node3D = view.get_audio_listener_3d() if view.get_audio_listener_3d() else view.get_camera_3d()
    var away := ear.global_position.distance_to(node.global_position)
    if node.max_distance > 0 and away > node.max_distance:
        return 0.0
    var part := away / node.unit_size
    var db: float = node.volume_db
    match node.attenuation_model:
        AudioStreamPlayer3D.ATTENUATION_INVERSE_DISTANCE:
            db += linear_to_db(1.0 / (part + 0.00001))
        AudioStreamPlayer3D.ATTENUATION_INVERSE_SQUARE_DISTANCE:
            db += linear_to_db(1.0 / (part * part + 0.00001))
        AudioStreamPlayer3D.ATTENUATION_LOGARITHMIC:
            db += -20.0 * log(part + 0.00001)
    # Both speakers share it out between them.
    return db_to_linear(minf(db, node.max_db)) * (maxf(0, 1.0 - away / node.max_distance) if node.max_distance > 0 else 1.0) * sqrt(0.5)

# The way over the buses. One of them that lets nothing through is named: that is a setting, and no fault of the sound.
func _bus(bus: StringName) -> float:
    if not buses.has(bus):
        buses[bus] = _way(maxi(0, AudioServer.get_bus_index(bus)))
    limited = buses[bus].limited
    silenced = buses[bus].silenced
    return buses[bus].gain

func _way(index: int) -> Dictionary:
    var way := {"gain": 1.0, "limited": false, "silenced": "" if _solo(index) else AudioServer.get_bus_name(index)}
    while true:
        var level := 0.0 if AudioServer.is_bus_mute(index) else db_to_linear(AudioServer.get_bus_volume_db(index))
        if not AudioServer.is_bus_bypassing_effects(index):
            for i in AudioServer.get_bus_effect_count(index):
                var effect := AudioServer.get_bus_effect(index, i)
                if not AudioServer.is_bus_effect_enabled(index, i):
                    continue
                if effect is AudioEffectAmplify:
                    level *= db_to_linear(effect.volume_db)
                elif effect.is_class("AudioEffectHardLimiter") or effect.is_class("AudioEffectLimiter") or effect is AudioEffectCompressor:
                    way.limited = true
        if level <= 0.001 and way.silenced == "":
            way.silenced = AudioServer.get_bus_name(index)
        way.gain *= level
        if index == 0:
            break
        index = maxi(0, AudioServer.get_bus_index(AudioServer.get_bus_send(index)))
    if way.silenced != "":
        way.gain = 0.0
    return way

# While a bus plays alone, only that one is heard and what it goes through.
func _solo(index: int) -> bool:
    var alone := false
    for bus in AudioServer.bus_count:
        var at := bus
        while AudioServer.is_bus_solo(bus):
            alone = true
            if at == index:
                return true
            if at == 0:
                break
            at = maxi(0, AudioServer.get_bus_index(AudioServer.get_bus_send(at)))
    return not alone

# ---- For whoever measures the files when the round is over

func write(stem: String) -> void:
    if output == null:
        return
    output = null
    var files := []
    var played := {}
    for id in kinds:
        var kind: Dictionary = kinds[id]
        var sources := []
        for part in kind.parts:
            played[part.resource_path] = true
            var file: String = part.resource_path
            if file.get_extension().to_lower() not in ["ogg", "mp3", "wav"] or file.contains("::"):
                file = "%s.sound-%d-%d" % [stem, kind.id, sources.size()]
                if part is AudioStreamWAV and part.save_to_wav(file + ".wav") == OK:
                    file += ".wav"
                elif part is AudioStreamMP3 and not part.data.is_empty():
                    file += ".mp3"
                    var copy := FileAccess.open(file, FileAccess.WRITE)
                    copy.store_buffer(part.data)
                    copy.close()
            sources.append(file)
        # What plays several files one after the other or together is as loud as nobody knows.
        files.append([kind.id, kind.length, sources if kind.stream is AudioStreamRandomizer or sources.size() == 1 else []])
    var unheard := []
    _unheard("res://", played, unheard)
    var told := FileAccess.open(stem + ".heard.json", FileAccess.WRITE)
    if told:
        told.store_string(JSON.stringify({"files": files, "unheard": unheard}))
        told.close()

# Files the game still holds and never played.
func _unheard(folder: String, played: Dictionary, found: Array) -> void:
    if FileAccess.file_exists(folder.path_join(".gdignore")):
        return
    for file in DirAccess.get_files_at(folder):
        if file.get_extension().to_lower() in ["ogg", "mp3", "wav"] and not played.has(folder.path_join(file)) and ResourceLoader.has_cached(folder.path_join(file)):
            found.append(file)
    for inner in DirAccess.get_directories_at(folder):
        if not inner.begins_with(".") and inner != "addons":
            _unheard(folder.path_join(inner), played, found)
`;

/** Puts the listener beside the input driver, which loads it by this name. */
export async function addGodotListener(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_heard.gd'), GODOT_LISTENER, { flag: 'wx' });
}

/** How long a file is listened to, as on a page, and from which length on half of its samples are enough. */
const LONGEST_S = 200, LONG_S = 20;
const FILE_BYTES = 64 * 1024 * 1024, LIST_BYTES = 4 * 1024 * 1024;
/** Starting FFmpeg takes longer than most files do, so one call reads many. Windows takes no longer command. */
const AT_ONCE = 32;
/** By the ending and not by what is inside: a playlist with the name of a song must not open other files. */
const DEMUXERS: Record<string, string> = { '.ogg': 'ogg', '.mp3': 'mp3', '.wav': 'wav' };

/** Takes the samples out of a WAV file of 32-bit floats, as FFmpeg writes it. */
export function wavSamples(wav: Buffer): GameSoundSamples | null {
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF') return null;
  let channels = 0, rate = 0;
  for (let at = 12; at + 8 <= wav.length;) {
    const what = wav.toString('latin1', at, at + 4), size = wav.readUInt32LE(at + 4), from = at + 8;
    if (what === 'fmt ' && from + 16 <= wav.length) { channels = wav.readUInt16LE(from + 2); rate = wav.readUInt32LE(from + 4); }
    if (what === 'data') {
      if (channels < 1 || channels > 8 || rate < 1) return null;
      const count = Math.floor((Math.min(wav.length, from + size) - from) / 4 / channels), all = new Float32Array(wav.buffer.slice(wav.byteOffset + from, wav.byteOffset + from + count * channels * 4));
      const split = Array.from({ length: channels }, () => new Float32Array(count));
      for (let i = 0, next = 0; i < count; i++) for (let channel = 0; channel < channels; channel++) split[channel]![i] = all[next++]!;
      return { rate, channels: split };
    }
    at = from + size + size % 2;
  }
  return null;
}

/** A file of the game, and where its samples go. */
interface Source { file: string; demuxer: string; long: boolean; out: string; samples?: GameSoundSamples }

async function sourceOf(copy: string, named: unknown, seconds: number, out: string): Promise<Source | null> {
  if (typeof named !== 'string' || !named.startsWith('res://')) return null;
  const file = path.resolve(copy, named.slice('res://'.length)), demuxer = DEMUXERS[path.extname(file).toLowerCase()];
  const info = demuxer && file.startsWith(copy + path.sep) ? await lstat(file).catch(() => null) : null;
  return demuxer && info?.isFile() && info.size <= FILE_BYTES && (await realpath(file)).startsWith(copy + path.sep) ? { file, demuxer, long: seconds > LONG_S, out } : null;
}

/** Fills in the samples. A file without them could not be read. That is no fault of the playtest: the report then says less. */
async function decode(sources: Source[], until: number): Promise<void> {
  if (!sources.length || Date.now() > until) return;
  try {
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', ...sources.flatMap(({ file, demuxer }) => ['-f', demuxer, '-t', String(LONGEST_S), '-i', path.toNamespacedPath(file)]),
      ...sources.flatMap(({ long, out }, i) => ['-map', `${i}:a:0`, '-ar', long ? '22050' : '44100', '-c:a', 'pcm_f32le', '-f', 'wav', path.toNamespacedPath(out)])]);
  } catch {
    // One that is broken must not take the others with it.
    const half = Math.ceil(sources.length / 2);
    if (sources.length > 1) await Promise.all([sources.slice(0, half), sources.slice(half)].map(some => decode(some.map(source => Object.assign(source, { out: source.out + 'x' })), until)));
    return;
  }
  for (const source of sources) {
    const samples = wavSamples(await readFile(source.out).catch(() => Buffer.alloc(0))); if (!samples) continue;
    // Godot can turn a sound up while it imports it, so that its highest sample reaches the top.
    if (source.demuxer === 'wav' && /^edit\/normalize=true\s*$/m.test(await readFile(source.file + '.import', 'utf8').catch(() => ''))) {
      let top = 0; for (const channel of samples.channels) for (const value of channel) top = Math.max(top, Math.abs(value));
      if (top > 0) for (const channel of samples.channels) for (let i = 0; i < channel.length; i++) channel[i]! /= top;
    }
    source.samples = samples;
  }
}

/** What a player heard in a round. Undefined when that cannot be told: then nothing is said about its sound. */
export const readGodotHeard = (copy: string, name: string, listener: GameListener, durationMs: number): Promise<GameHeardReport | undefined> => heardIn(copy, name, listener, durationMs).catch(() => undefined);
async function heardIn(copy: string, name: string, listener: GameListener, durationMs: number): Promise<GameHeardReport | undefined> {
  const notes = (await readPlaybackBytes(copy, name + '.heard.jsonl', NOTE_BYTES + 1024 * 1024).catch(() => null))?.toString('utf8').split('\n').filter(Boolean) ?? [];
  // What was not written to its end is no JSON, and then nothing is told.
  listener.add(notes.map(line => JSON.parse(line) as unknown));
  if (!listener.listening) return undefined;
  const told = JSON.parse((await readPlaybackBytes(copy, name + '.heard.json', LIST_BYTES))?.toString('utf8') ?? '{}') as { files?: unknown; unheard?: unknown };
  const waiting = (Array.isArray(told.files) ? told.files as unknown[] : []).filter((item): item is [number, number, unknown[]] => Array.isArray(item) && Number.isInteger(item[0]) && Number.isFinite(item[1]) && Array.isArray(item[2]));
  const root = await realpath(copy), kinds: { id: number; seconds: number; sources: (Source | null)[] }[] = [];
  for (const [id, seconds, named] of waiting) kinds.push({ id, seconds, sources: await Promise.all(named.map((one, i) => sourceOf(root, one, seconds, path.join(root, `${name}.heard-${id}-${i}`)))) });
  // The music takes the longest, so the effects do not wait for it.
  const all = kinds.flatMap(({ sources }) => sources).filter(source => source !== null), groups: Source[][] = [], until = Date.now() + GAME_HEARD_NOTES.measureMs;
  for (const some of [all.filter(({ long }) => long), all.filter(({ long }) => !long)]) for (let i = 0; i < some.length; i += AT_ONCE) groups.push(some.slice(i, i + AT_ONCE));
  await Promise.all(groups.map(group => decode(group, until)));
  const samples = new Map<number, GameSoundSamples>(), files = kinds.map(({ id, seconds, sources }) => {
    const takes = sources.flatMap(source => source?.samples ?? []), whole = takes.length === sources.length;
    // Which of several takes was played is not known, so they are not put together with others.
    if (whole && takes.length === 1) samples.set(id, takes[0]!);
    const { tops, levels } = measureGameSound(whole ? takes : []); return [id, seconds, tops, levels];
  });
  listener.files({ files, unheard: told.unheard });
  listener.mixed(mixGameSounds(listener.crowded(durationMs), samples));
  const heard = listener.report(durationMs);
  return heard.hidden && !heard.sounds.length && !heard.music.length && !heard.off ? undefined : heard;
}
