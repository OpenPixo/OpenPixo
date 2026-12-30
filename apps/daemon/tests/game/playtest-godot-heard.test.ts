import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameListener, gameHeardLines, type EngineProfile } from '@openpixo/contracts';
import { playtestGame } from '../../src/game/playtest.js';
import { readGodotHeard, wavSamples } from '../../src/game/playtest-godot-heard.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';

let root: string, projectDir: string, artifactDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-heard-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** A tone as a WAV file. `peak` in dB under the top. */
const tone = (peak: number, seconds: number, { hz = 997, rate = 44_100, channels = 1 } = {}): Buffer => {
  const count = Math.round(rate * seconds), wav = Buffer.alloc(44 + count * channels * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * channels * 2, 28); wav.writeUInt16LE(channels * 2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(count * channels * 2, 40);
  for (let i = 0; i < count; i++) for (let channel = 0; channel < channels; channel++) wav.writeInt16LE(Math.round(10 ** (peak / 20) * Math.sin(2 * Math.PI * hz * i / rate) * 32_767), 44 + (i * channels + channel) * 2);
  return wav;
};

describe('what the listener left behind', () => {
  const NAME = 'pixo_input_x', LOOP = 1;
  const read = async (notes: unknown[], files: unknown[], unheard: string[] = []) => {
    await writeFile(path.join(projectDir, NAME + '.heard.jsonl'), notes.map(note => typeof note === 'string' ? note : JSON.stringify(note)).join('\n') + '\n');
    await writeFile(path.join(projectDir, NAME + '.heard.json'), JSON.stringify({ files, unheard }));
    return readGodotHeard(projectDir, NAME, new GameListener({ width: 1280, height: 720 }), 20_000);
  };
  const music = [['h'], ['k', 1, 'theme.wav', 0], ['a', 1, 1, 0, -1, 0, 1, LOOP], ['v', 1, 0, 0.5]];

  it('measures the files of the game itself', async () => {
    await writeFile(path.join(projectDir, 'theme.wav'), tone(-20, 5, { channels: 2 })); await writeFile(path.join(projectDir, 'blow.wav'), tone(-20, 0.5));
    const heard = await read([...music.slice(0, 3), ['v', 1, 0, 0.1], ['k', 2, 'blow.wav', 0], ...[4, 8, 12].flatMap(at => [['a', at, 2, at * 1000, at * 1000 + 500, 0, 1, 0], ['v', at, at * 1000, 1]])], [[1, 5, ['res://theme.wav']], [2, 0.5, ['res://blow.wav']]], ['horn.ogg']);
    expect(heard).toMatchObject({ sounds: [{ name: 'blow.wav', times: 3 }], music: [{ name: 'theme.wav', loud: -40 }], over: [{ name: 'blow.wav', times: 3 }], unheard: ['horn.ogg'] });
    expect(heard!.over[0]!.by).toBeGreaterThanOrEqual(19); expect(heard!.over[0]!.by).toBeLessThanOrEqual(21);
  });
  it('counts what is too loud together', async () => {
    await writeFile(path.join(projectDir, 'theme.wav'), tone(-1, 5, { channels: 2 }));
    const heard = await read([...music.slice(0, 3), ['v', 1, 0, 0.9], ['k', 2, 'blow.wav', 0], ['a', 2, 1, 5000, 9000, 0, 1, 0], ['v', 2, 5000, 0.9]], [[1, 5, ['res://theme.wav']]]);
    expect(heard!.clips).toMatchObject({ atMs: 5000, sounds: ['theme.wav'] });
  });
  it('turns a sound up as Godot does while it imports it', async () => {
    await writeFile(path.join(projectDir, 'theme.wav'), tone(-20, 5, { channels: 2 })); await writeFile(path.join(projectDir, 'theme.wav.import'), '[params]\n\nedit/normalize=true\n');
    expect((await read(music, [[1, 5, ['res://theme.wav']]]))!.music).toEqual([{ name: 'theme.wav', loud: -6 }]);
  });
  it('opens nothing outside the game and no other kind of file, and only says less then', async () => {
    await writeFile(path.join(root, 'secret.wav'), tone(-20, 5)); await writeFile(path.join(projectDir, 'list.wav'), 'ffconcat version 1.0\nfile ../secret.wav\n'); await writeFile(path.join(projectDir, 'note.txt'), 'x');
    for (const file of ['res://../secret.wav', path.join(root, 'secret.wav'), 'res://list.wav', 'res://note.txt', 'res://gone.ogg', 'http://127.0.0.1/a.wav', 7]) {
      expect(await read(music, [[1, 5, [file]]])).toMatchObject({ music: [{ name: 'theme.wav', loud: null }], loud: null });
    }
  });
  it('says nothing when it could not listen, or could not write down all of it', async () => {
    expect(await read([], [])).toBeUndefined(); expect(await read(music.slice(1), [])).toBeUndefined(); expect(await read([...music, 'full'], [])).toBeUndefined();
    expect(await read([['h'], ['x']], [])).toBeUndefined(); expect(await read([['h']], [])).toMatchObject({ sounds: [], music: [] });
  });
  it('reads the samples of every speaker', () => {
    const wav = Buffer.alloc(12 + 24 + 8 + 16); wav.write('RIFF', 0); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(3, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(22_050, 24); wav.write('data', 36); wav.writeUInt32LE(0xffffffff, 40);
    [0.25, -0.5, 0.75, -1].forEach((value, i) => wav.writeFloatLE(value, 44 + i * 4));
    expect(wavSamples(wav)).toEqual({ rate: 22_050, channels: [Float32Array.from([0.25, 0.75]), Float32Array.from([-0.5, -1])] });
    for (const broken of [Buffer.alloc(0), Buffer.from('nothing at all to hear'), wav.subarray(0, 40)]) expect(wavSamples(broken)).toBeNull();
  });
});

const profile: EngineProfile = { detectorVersion: 1, engine: 'godot', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', commands: { run: { argv: ['godot', '--path', '.'], cwd: '.', timeoutMs: 60_000 } }, tools: [], detectedAt: 0 };
const IDLE = 'extends RefCounted\nfunc play(_state: Dictionary, _ms: int) -> Dictionary:\n    return {}\n';
/** The start of every game here: its files, its music, and a state that counts. */
const GAME = `extends Node2D
var clock := 0.0
var told := {"hp": 100, "ended": 0, "dropped": 0}
func _file(name: String) -> AudioStream:
    if ResourceLoader.has_cached("res://" + name):
        return load("res://" + name)
    var stream := AudioStreamWAV.load_from_file("res://" + name)
    stream.take_over_path("res://" + name)
    kept.append(stream)
    return stream
var kept := []
func _voice(name: String, bus := "Master") -> AudioStreamPlayer:
    var voice := AudioStreamPlayer.new()
    voice.stream = _file(name) if name != "" else null
    voice.bus = bus
    voice.finished.connect(func(): told.ended += 1)
    add_child(voice)
    return voice
func _music(bus := "Master") -> AudioStreamPlayer:
    var music := _voice("theme.wav", bus)
    music.stream.loop_mode = AudioStreamWAV.LOOP_FORWARD
    music.stream.loop_end = int(music.stream.get_length() * music.stream.mix_rate)
    music.volume_db = -6
    music.play()
    return music
func openpixo_state() -> Dictionary:
    return told
`;
/** Calls `on_beat(n)` once a second from the first second on. */
const BEAT = `var beats := 0
func _process(delta: float) -> void:
    clock += delta
    if clock >= beats + 1:
        beats += 1
        on_beat(beats)
`;
const play = async (main: string, request: object = {}) => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Heard"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=640\nwindow/size/viewport_height=360\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'theme.wav'), tone(-20, 4, { channels: 2 }));
  for (const name of ['blow', 'step-1', 'step-2', 'horn', 'bell']) await writeFile(path.join(projectDir, name + '.wav'), tone(-20, name === 'horn' || name === 'bell' ? 2 : 0.4));
  await writeFile(path.join(projectDir, 'idle.gd'), IDLE); await writeFile(path.join(projectDir, 'main.gd'), GAME + main);
  const result = await playtestGame({ profile, projectDir, artifactDir, request: { fast: true, durationMs: 20_500, player: 'idle.gd', ...request }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
  expect(result.steps[0]!.message ?? '').toBe(''); expect(result.playtest.pageErrors).toEqual([]);
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  return result.playtest;
};
const real = it.runIf(process.env.PIXO_TEST_GODOT), slow = { timeout: 120_000 };

/** Two voices that a game picks from when they are free. */
const POOL = BEAT + `var pool := []
func _ready() -> void:
    _music()
    for i in 2:
        pool.append(_voice("blow.wav"))
func on_beat(n: int) -> void:
    told.hp -= 1
    for voice in pool:
        if not voice.playing:
            voice.play()
            return
    told.dropped += 1
`;
real('ends the sounds of a Godot game by the clock of the game, watched or not', slow, async () => {
  const watched = await play(POOL), { heard } = watched.watch!;
  expect(watched.states!.at(-1)!.state).toMatchObject({ hp: 80, ended: 20, dropped: 0 });
  expect(heard).toMatchObject({ sounds: [{ name: 'blow.wav', times: 20 }], music: [{ name: 'theme.wav', loud: -26 }], silent: [], repeats: [], unheard: [] }); expect(heard).not.toHaveProperty('hush'); expect(heard).not.toHaveProperty('hidden');
  expect(gameHeardLines(heard!)).toEqual([expect.stringMatching(/^Sound: blow\.wav x20\. Goes on and on: theme\.wav \(-26 LUFS\)\. The round as a whole: -2[2-4] LUFS\.$/)]);
  const alone = await play(POOL, { player: undefined }); expect(alone).not.toHaveProperty('watch'); expect(alone.states).toEqual(watched.states);
  // It left nothing in the project.
  expect((await readdir(projectDir)).filter(name => /pixo|heard|sound-/.test(name))).toEqual([]);
});
real('names what a Godot game does without a sound', slow, async () => {
  const { heard } = (await play(BEAT + 'func _ready() -> void:\n    _music()\n    kept.append(_file("horn.wav"))\nfunc on_beat(n: int) -> void:\n    told.hp -= 1\n    if n == 3:\n        _voice("blow.wav").play()\n')).watch!;
  expect(heard).toMatchObject({ sounds: [{ name: 'blow.wav', times: 1 }], silent: [{ what: 'hp fell', times: 20, silent: 19 }], unheard: ['horn.wav'] });
});
real('counts sounds that begin together, begin anew, are held, and take their player with them', slow, async () => {
  const { watch, states } = await play(BEAT + `var many: AudioStreamPlayer
var again: AudioStreamPlayer
func _ready() -> void:
    process_mode = Node.PROCESS_MODE_ALWAYS
    _music()
    many = _voice("bell.wav")
    many.max_polyphony = 4
    again = _voice("horn.wav")
    again.process_mode = Node.PROCESS_MODE_PAUSABLE
func on_beat(n: int) -> void:
    # Two seconds long as well, but each of these goes on beside the next.
    if n <= 3:
        many.play()
    # Begun anew after a second: three starts, one end.
    if n in [5, 6, 7]:
        again.play()
    # Held for five seconds in the middle, and it still is one sound.
    if n == 11:
        again.play()
    if n == 12 or n == 17:
        get_tree().paused = n == 12
    # Made for one blow and gone with it.
    if n <= 10:
        var once := _voice("blow.wav")
        once.finished.connect(once.queue_free)
        once.play()
`);
  expect(watch!.heard!.sounds).toEqual([{ name: 'blow.wav', times: 10 }, { name: 'horn.wav', times: 4 }, { name: 'bell.wav', times: 3 }]);
  expect(states!.at(-1)!.state).toMatchObject({ ended: 3 + 10 + 2 });
});
real('tells a silent bus from a missing sound, and what cannot be told', slow, async () => {
  const quiet = await play(BEAT + `var effect: AudioStreamPlayer
func _ready() -> void:
    AudioServer.add_bus()
    AudioServer.set_bus_name(1, "SFX")
    AudioServer.set_bus_mute(1, true)
    _music()
    effect = _voice("blow.wav", "SFX")
func on_beat(n: int) -> void:
    told.hp -= 1
    effect.play()
`);
  expect(quiet.watch!.heard).toMatchObject({ sounds: [], silent: [], muted: 0, off: [{ name: 'SFX', times: 20 }] });
  const turned = await play(BEAT + 'var effect: AudioStreamPlayer\nfunc _ready() -> void:\n    _music()\n    effect = _voice("blow.wav")\n    effect.volume_db = -80\nfunc on_beat(n: int) -> void:\n    told.hp -= 1\n    effect.play()\n');
  expect(turned.watch!.heard).toMatchObject({ sounds: [], silent: [], muted: 0, off: [{ name: '', times: 20 }] });
  const hidden = await play(BEAT + `var effect: AudioStreamPlayer
func _ready() -> void:
    _voice("blow.wav").play()
    effect = _voice("")
    effect.stream = AudioStreamPolyphonic.new()
    effect.play()
func on_beat(n: int) -> void:
    told.hp -= 1
    effect.get_stream_playback().play_stream(_file("horn.wav"))
`);
  expect(hidden.watch!.heard).toMatchObject({ sounds: [{ name: 'blow.wav', times: 1 }], silent: [], unheard: [], hidden: true }); expect(hidden.watch!.heard).not.toHaveProperty('hush');
});
real('follows a game into its next scene', slow, async () => {
  await writeFile(path.join(projectDir, 'next.gd'), 'extends "res://main.gd"\nfunc _ready() -> void:\n    told.hp = 50\nfunc on_beat(n: int) -> void:\n    told.hp -= 1\n    _voice("horn.wav").play()\n');
  await writeFile(path.join(projectDir, 'next.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://next.gd" id="1"]\n[node name="Next" type="Node2D"]\nscript = ExtResource("1")\n');
  const { heard } = (await play(BEAT + 'func _ready() -> void:\n    _music()\nfunc on_beat(n: int) -> void:\n    told.hp -= 1\n    _voice("blow.wav").play()\n    if n == 8:\n        get_tree().change_scene_to_file("res://next.tscn")\n')).watch!;
  // The music stopped with the first scene. The last blow began in the frame in which that scene went, so nobody heard it.
  expect(heard).toMatchObject({ sounds: [{ name: 'horn.wav', times: 12 }, { name: 'blow.wav', times: 7 }], music: [{ name: 'theme.wav' }], silent: [] }); expect(heard).not.toHaveProperty('off');
});
real('names several takes as one sound, and measures one that is made in code', slow, async () => {
  const { heard } = (await play(BEAT + `var steps: AudioStreamPlayer
func _ready() -> void:
    _music().volume_db = -24
    steps = _voice("")
    var takes := AudioStreamRandomizer.new()
    takes.add_stream(-1, _file("step-1.wav"))
    takes.add_stream(-1, _file("step-2.wav"))
    steps.stream = takes
func _beep() -> AudioStreamWAV:
    var stream := AudioStreamWAV.new()
    var data := PackedByteArray()
    data.resize(44100)
    for i in 22050:
        data.encode_s16(i * 2, int(3276 * sin(TAU * 997 * i / 44100.0)))
    stream.format = AudioStreamWAV.FORMAT_16_BITS
    stream.mix_rate = 44100
    stream.data = data
    return stream
func on_beat(n: int) -> void:
    told.hp -= 1
    if n % 2:
        steps.play()
    else:
        var once := _voice("")
        once.stream = _beep()
        once.play()
`)).watch!;
  expect(heard).toMatchObject({ sounds: [{ name: 'step-1.wav or 1 more', times: 10 }, { name: 'sound 3 made in code', times: 10 }], silent: [], unheard: [] });
  expect(heard!.loud).not.toBeNull(); expect(heard!.over.map(({ by }) => Math.round(by / 10))).toEqual([2, 2]);
});
real('hears a sound of a place only from near, and one that is too loud', slow, async () => {
  const { heard } = (await play(BEAT + `var near: AudioStreamPlayer2D
var far: AudioStreamPlayer2D
func _place(name: String, x: float) -> AudioStreamPlayer2D:
    var voice := AudioStreamPlayer2D.new()
    voice.stream = _file(name)
    voice.max_distance = 1000
    voice.position = Vector2(320 + x, 180)
    add_child(voice)
    return voice
func _ready() -> void:
    _music().volume_db = 18
    near = _place("blow.wav", 100)
    far = _place("horn.wav", 1200)
    near.volume_db = 20
    var river := _place("theme.wav", 9000)
    river.play()
func on_beat(n: int) -> void:
    near.play()
    far.play()
    if n == 15:
        get_tree().root.find_children("*", "AudioStreamPlayer2D", true, false)[2].position.x = 400
`)).watch!;
  expect(heard!.sounds).toEqual([{ name: 'blow.wav', times: 20 }]); expect(heard!.muted).toBe(0); expect(heard).not.toHaveProperty('off'); expect(heard!.clips).toBeDefined();
});
