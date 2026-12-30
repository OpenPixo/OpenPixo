---
name: sfx-and-music-integration
en_name: SFX and music integration
zh_name: 音效与音乐接入
description: Find music and sound effects in OpenPixo's free sound library, integrate them or other game audio, and fix voices, ducking, loops, saved mix preferences or browser unlock in Godot 4, Unity 6, Phaser 3 or Three.js.
en_description: Find music and sound effects in OpenPixo's free sound library, integrate them or other game audio, and fix voices, ducking, loops, saved mix preferences or browser unlock in Godot 4, Unity 6, Phaser 3 or Three.js.
zh_description: 从 OpenPixo 免费音效库挑选音乐和音效，在 Godot 4、Unity 6、Phaser 3 或 Three.js 中接入游戏音频，修复声部、闪避、无缝循环、混音偏好与浏览器解锁。
triggers:
  - sound library
  - game music
  - rhythm game
  - sound effects
  - game audio integration
  - audio buses
  - music ducking
  - web audio unlock
  - Unity AudioMixer
  - 游戏音频接入
  - 音效库
  - 背景音乐
  - 音乐闪避
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: Wire looping OGG background music with browser gesture unlock, pooled pitch-varied SFX with a 60 ms cooldown, and saved volume sliders.
  example_prompt_i18n:
    zh-CN: 接入带浏览器手势解锁的无缝循环 OGG 背景音乐、带 60 毫秒冷却和音高微调的音效池，以及持久化音量滑块。
---

# SFX and music integration

Find music and sound effects for a game, wire audio into Godot 4, Unity 6 or Phaser 3 gameplay, or fix voices, loops, clipping and browser silence.
Project conventions, installed versions, architecture, audio ownership and explicit user choices take precedence.
Use the current audio and settings service. A clip fix does not require a new manager, asset-generation call or complete mix redesign.

## Quick path

0. If the game needs a sound or track it does not have, search the [sound library](#openpixo-sound-library) first. Do not synthesize sound in code or generate it before that.
1. Locate the real audio files and events; inspect `pixo asset info <path> --json` (duration, format). Identify which playback events can be verified in this runtime.
2. Reproduce the issue: first gesture, busy encounter, loop boundary, mute or restart.
3. Choose the relevant branch below; derive new files only when preparation is actually needed.
4. Wire playback to the accepted gameplay event, preserving user gain separately from ducking and per-clip gain.
5. Run `pixo game verify --steps check,build,run --json` and inspect loader and runtime logs, then listen to the affected cases when playback can be heard. If listening is unavailable, play a round of a web or Godot game with `pixo game playtest --fast --player <file>` and [mix by its `Sound:` notes](#mix-by-the-notes). Label what they do not cover unverified and give a targeted listening check.

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.
On Unity the `run` step is skipped, so `check,build` is the useful set and listening happens in the Editor or a player.

## Choose the smallest audio change

| Need | Choose | Acceptance |
| --- | --- | --- |
| Rapid repeated SFX | Bounded voices, rules for priority and dropping cues, optional cooldown | Important cues remain audible; no unbounded overlaps |
| Less repetition | Small variation in pitch or rate, or clip selection that avoids repeats | Cue remains recognizable; no critical timing drift |
| Dialogue over music | Temporary duck multiplier with attack and release | Current user preference restores, even after overlaps |
| Spatial world cue | Godot AudioStreamPlayer2D, Unity AudioSource with Spatial Blend above 0, or the project's spatial service | Position and attenuation match gameplay |
| Seamless ambience | Authored seam or reviewed crossfade derivative | Listen through two boundaries in the exported target |
| Browser initially silent | Gesture and unlock path owned by Phaser or the engine | Fresh browser session starts sound after input |
| New Game resets volume | Separate settings storage from progression | Mute and volume survive restart and new progress |

Effective gain combines saved user preference, per-clip gain and temporary ducking.
Reserve mix headroom; several individually clean sounds can clip when summed.

## Format, mix & preparation rules

- **Never use `.mp3` for looping music or ambience** in any engine (Phaser, Godot, Unity, Web): MP3 encoders pad frame boundaries with silence, causing an audible click/gap every loop! Convert loops to `.ogg` (Vorbis) or `.wav`.
- **Starting mix & cooldowns:** BGM `0.35–0.45`, SFX `0.3–0.6` by how loud the file itself is (library effects differ by more than 10 dB), with `±4%` pitch jitter and a `60 ms` per-cue cooldown (`performance.now() - lastPlayedMs >= 60`) so simultaneous hits never clip, UI hover/click `0.45`.
- **Where new audio comes from:** the [sound library](#openpixo-sound-library) first. Generate only what it lacks, or what the user asks to have made: the recipes `bgm-loop`, `sound-effect`, `ui-sfx-pack` and `npc-voice-lines` spend credits, on an approved Art Card in ask mode. Workshop asset packs hold images and models, not audio.

```sh
pixo asset audio trim audio/raw_hit.wav --silence-threshold -40 --out derived/audio --json
pixo asset audio normalize public/assets/jump.wav public/assets/coin.wav --lufs -16 --out derived/audio --json
pixo asset audio loop audio/ambience.wav --crossfade-ms 60 --out derived/ambience-loop --json
pixo asset audio convert derived/ambience-loop/audio/ambience.wav --format ogg --out public/audio --json
```

`audio normalize`, `audio trim` and `audio loop` emit `.wav` under `<out>/<input-rel-dir>/`—always read `results[].output` from the JSON report and run `audio convert --format ogg` for web/Godot loops. On Godot 4, set `(stream as AudioStreamOggVorbis).loop = true` when loading an OGG loop in code; on Phaser 3, guard `if (this.cache.audio.exists(key))` before `this.sound.play(key)` so an absent optional clip never crashes gameplay!

### Mix by the notes

The `Sound:` notes of a fast playtest measure the files at the volume the game plays them with.

- What sounds all the time (jumps, hits, pickups, clicks) sits 0–10 dB over the music. Far above that the music is gone. Change the files that stand out one by one, not all effects at once.
- The rare big moment may stand 15 dB over it, best with the music ducked. If it is no louder than the rest, the rest is too loud.
- Being hurt, winning and losing each deserve a sound of their own that the player can tell from the noise of the fight.
- A file that comes more than twice a second wears out: rotate takes, let the pitch rise with a chain, or play it only for the first of a group.

### Games played to their music

- Whoever presses on the note they hear is right. In every mode, also at the end of a long run, notes and music are still together.
- Use a real track with a steady beat, not music made in code: `pixo sound beats <track>` writes `<track>.beats.json` with the second of every beat (`beats`), how strongly each is struck (`accents`, 0 to 1) and how loud the music is there (`loudness`), and says when a track is not steady. Convert the track to OGG first and measure that file.
- Everything reads the time from the music itself, never from frames or a second count of the tempo: `context.currentTime` minus the start in a browser (less `context.outputLatency`), in Godot `get_playback_position() + AudioServer.get_time_since_last_mix() - AudioServer.get_output_latency()`. For a faster mode play the same track faster and scale its beats with it.
- What is special in the game falls on what is special in the music: a big note on a strong beat, a rest where the music rests, more to do where it swells.
- A press that is off says which way, too early or too late, where the player is looking.
- When the window loses the focus the music and the game stop together.
- The test player that reads the notes from the state always hits. Let one press on `beats.json` alone, up to the end of the longest mode, and see that it is judged perfect.

## OpenPixo sound library

About 200 music tracks, by kind of game, genre and mood, and about 800 sound effects, by style, category, group, feel and length, the ones on openpixo.com/audio. Adding them costs nothing but needs the user signed in to OpenPixo. The user can also browse them in the app: 生成 → 音效库.

```sh
pixo sound filters --json                                   # every style, genre, mood, category, group and feel key
pixo sound search footsteps --kind sfx --style cartoon --max-seconds 1 --json
pixo sound search rain --kind sfx --loop --json             # seamless loops only
pixo sound search --kind music --style horror --mood tense --json
pixo sound add character-step-grass-1 character-step-grass-2 --json
pixo sound add ui-soft-tap --folder src/assets/sounds --json   # where this game already keeps audio
pixo sound beats public/assets/audio/music/<track>.ogg --json   # the second of every beat
```

- Words match titles in English and Chinese, ids and every filter label, so `雨`, `rain` and `weather` all work. A filter takes the key `filters` prints. Another word is refused with the list of keys.
- `add` takes up to 20 ids and puts each MP3 in the engine's usual audio folder unless `--folder` names another:

  | Engine | Music | Sound effects |
  | --- | --- | --- |
  | Phaser, three.js, plain web | `public/assets/audio/music/` (load `assets/audio/music/…`) | `public/assets/audio/sfx/` |
  | Godot | `audio/music/` | `audio/sfx/` |
  | Unity | `Assets/Audio/Music/` | `Assets/Audio/SFX/` |
  | Unreal | `Content/Audio/Music/` (import before use) | `Content/Audio/SFX/` |
  | RPG Maker | `audio/bgm/` | `audio/se/` |
  | Others | `assets/audio/music/` | `assets/audio/sfx/` |

- Each folder gets a `sound-library.json` that records every added file's id, title and download address. Keep it with the files. A file already there from an earlier add is left as it is.
- `"notice": "signed-out"` means nothing was added: tell the user once that signing in to OpenPixo gives the game free music and sound effects, then fall back for this turn.
- Everything is MP3. Convert a loop or ambience to OGG with `pixo asset audio convert <file> --format ogg --out <folder> --json` before looping it (see below). RPG Maker MV and MZ read only OGG and M4A, so convert every file there.
- Several takes of common sounds exist (`-2` to `-4`, footsteps `-1` to `-4`): add two or three and rotate them instead of pitch-shifting one.
- Not every file has been listened to. Choose by title and filters, then list what you added and where it plays so the user can listen.
- OpenPixo has not published usage terms for the library yet. Do not promise any; if the user asks, point them to https://openpixo.com/terms.

## Godot 4: buses and owned voices

Use the project's buses (commonly Master, Music, SFX and UI) and assign players deliberately.
Persistent music belongs in the existing persistent owner; level emitters belong to their scene.
Three child AudioStreamPlayers with bus SFX give independent pitches; this fragment assumes `voices`, `jump_stream` and a separate audio RNG:

```gdscript
func play_jump() -> void:
    if jump_stream == null:
        return
    for voice in voices:
        if not voice.playing:
            voice.stream = jump_stream
            voice.pitch_scale = rng.randf_range(0.96, 1.04)
            voice.volume_db = -8.0
            voice.play()
            return
    # All voices busy: drop this low-priority cue.
```

Trigger once on accepted jump, not each tick while held.
Use separate players when active voices need independent pitch; random audio must not consume layout or gameplay RNG.

```gdscript
func set_bus_gain(bus_name: StringName, gain: float) -> void:
    var index := AudioServer.get_bus_index(bus_name)
    if index < 0:
        push_error("Missing audio bus: " + String(bus_name))
        return
    gain = clampf(gain, 0.0, 1.0)
    AudioServer.set_bus_mute(index, gain == 0.0)
    AudioServer.set_bus_volume_db(index, linear_to_db(maxf(gain, 0.0001)))
```

For sidechain ducking, AudioEffectCompressor on Music can use `sidechain = "SFX"`.
Tune attack, release and ratio by listening. For dialogue ownership, a player-level multiplier plus a count or tokens prevents one speaker ending another's duck.
Keep saved Music bus preference independent. Configure looping on the actual AudioStream and import format. Test the export.
Decide whether UI sound continues during pause.

## Phaser 3: unlock, groups and cleanup

Preload using the project's URL convention, for example `this.load.audio('jump', 'assets/jump.wav')`.
Phaser owns browser unlock; start from a visible Start gesture or wait on `this.sound`'s `unlocked` event.
Keep gameplay usable if audio is disabled or unavailable.

Phaser has no Godot-style named buses. Use the existing group, service or owned sound list.
For a preloaded scene-owned music clip, narrow away disabled-audio stubs before gain control:

```ts
const music = this.sound.add('music', { loop: true, volume: 0 });
if (music instanceof Phaser.Sound.WebAudioSound ||
    music instanceof Phaser.Sound.HTML5AudioSound) {
  const mix = { preference: 0.6, duck: 1 };
  const applyGain = (): void => { music.setVolume(mix.preference * mix.duck); };
  const start = (): void => { applyGain(); if (!music.isPlaying) music.play(); };
  if (this.sound.locked) this.sound.once('unlocked', start);
  else start();
  // Settings change preference; duck tweens change duck; both call applyGain.
  this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    this.sound.off('unlocked', start);
    this.tweens.killTweensOf(mix);
    music.destroy();
  });
}
```

An owned tween can target `mix.duck` (for example 0.35 then 1) with `onUpdate: applyGain`; kill a prior tween before replacing it.
If music persists across Scenes, move ownership and cleanup to the existing persistent service instead.
At an accepted jump, `this.sound.play('jump', { volume: 0.3, rate: Phaser.Math.FloatBetween(0.96, 1.04) })` gives modest variation.
Add a voice limit or cooldown when bursts require it. Rate changes affect duration and are unsuitable for sample-precise music scheduling.

## Unity 6: mixer groups and owned voices

Use the project's AudioMixer groups (commonly Master, Music, SFX and UI) and set each `AudioSource.outputAudioMixerGroup`. Persistent music belongs on the existing persistent owner; on a reload, a second `DontDestroyOnLoad` copy plays a second loop unless the owner checks for one.

Child sources give independent pitch, because `PlayOneShot` shares its source's pitch and `Stop` ends every shot on that source. This uses its own `System.Random`, so audio never advances a seeded `UnityEngine.Random` stream:

```csharp
using UnityEngine;
using UnityEngine.Audio;

public sealed class SfxVoices : MonoBehaviour
{
    [SerializeField] private AudioSource[] voices; // SFX group, Play On Awake off.
    [SerializeField] private AudioClip jump;
    [SerializeField] private AudioMixer mixer;
    private readonly System.Random rng = new System.Random();

    public void PlayJump()
    {
        if (jump == null) return;
        foreach (var voice in voices)
        {
            if (voice.isPlaying) continue;
            voice.clip = jump;
            voice.pitch = 0.96f + (float)rng.NextDouble() * 0.08f;
            voice.volume = 0.4f;
            voice.Play();
            return;
        }
        // All voices busy: drop this low-priority cue.
    }

    // Call from Start or later. "MusicVolume" is an exposed parameter, not a group name.
    public void SetGroupGain(string exposedName, float gain)
    {
        var decibels = gain <= 0.0001f ? -80f : Mathf.Log10(Mathf.Min(gain, 1f)) * 20f;
        if (!mixer.SetFloat(exposedName, decibels)) Debug.LogError("Not exposed: " + exposedName);
    }
}
```

- A slider's linear value needs that log conversion; a mixer's volume is in decibels.
- `SetFloat` takes an exposed parameter away from snapshots. Keep user gain on one exposed parameter and ducking on another, or duck with a Send into a Duck Volume effect on the Music group, which leaves the saved preference alone. Tune threshold, attack and release by listening.
- Time scale does not affect audio, so a paused game keeps playing sound. `AudioListener.pause = true` stops it, and a source with `ignoreListenerPause` keeps UI clicks audible. Decide this per sound.
- Import settings: Decompress On Load for short frequent SFX, Compressed In Memory for medium clips, Streaming for long music. Check overrides for mobile.
- Set looping on the source. MP3 can add a gap at the seam, so prefer WAV or Vorbis, and listen in a build. Sample-accurate stems use `PlayScheduled(AudioSettings.dspTime + lead)`.
- `Max Real Voices` in Project Settings caps audible sources. `AudioSource.priority` decides who drops, and a lower number survives.
- Unity 6's Audio Random Container is an `AudioResource` you assign to `AudioSource.resource`. It handles clip choice, avoiding repeats, and pitch and volume variation with no script.
- `AudioSource.PlayClipAtPoint` makes a temporary object with no mixer group, so it ignores the player's SFX volume. A scene also needs exactly one AudioListener.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Save the ducked volume as user preference | Persist preference independently; compute effective gain |
| One dialogue end unducks all speakers | Track active owners or tokens |
| Restart creates another music loop | Clean up scene-owned sounds and listeners, or use one persistent owner |
| Crossfade guarantees a rhythmic seam | Listen to the exported format; padding or phase can still be wrong |
| Screenshot proves audio works | Record listening and first-gesture tests separately |

## Done when

- [ ] First-gesture unlock, frequent cues and overlapping voices behave as intended.
- [ ] Mute during ducking stays muted; current volume survives pause, restart and New Game as required.
- [ ] Report what was heard in the target runtime, separately from event and log checks.
- [ ] Each `Sound:` note of a fast playtest is fixed or meant.
- [ ] For anything unheard, give a short listening test at the relevant moment (first click, busy mix, loop boundary or pause).
- [ ] Inspect `pixo game verify --steps check,build,run --json`; report skipped checks and loader errors.
