---
name: sprite-animation-pipeline
en_name: Sprite animation pipeline
zh_name: 精灵动画流水线
description: Give a character the same size and footing in every animation, and make, cut, align, export and time sprite frames in Godot 4, Unity 6 or Phaser 3; not for skeletal rigs.
en_description: Give a character the same size and footing in every animation, and make, cut, align, export and time sprite frames in Godot 4, Unity 6 or Phaser 3; not for skeletal rigs.
zh_description: 让角色在每个动作里大小一致、脚底不飘，并在 Godot 4、Unity 6 或 Phaser 3 中制作、切分、对齐、导出精灵帧和调整时长；不用于骨骼绑定。
triggers:
  - sprite animation pipeline
  - spriteframes
  - animatedsprite2d
  - sprite atlas animation
  - Unity sprite animation
  - 精灵动画流水线
  - 精灵图集动画
  - character changes size
  - 角色忽大忽小
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - phaser
  category: game-assets
  example_prompt: Align the hero idle, run and attack frames onto a shared baseline, export a spritesheet, and wire directional animations without hitbox drift.
  example_prompt_i18n:
    zh-CN: 将主角待机、奔跑和攻击序列帧对齐到同一脚底基线，导出精灵表并接入方向动画且不带动碰撞框偏移。
---

# Sprite animation pipeline

Import ordered frames or sheets into Godot 4, Unity 6 or Phaser 3. Fix animation timing, atlas references and pivots.
Project conventions, installed versions, architecture, art style and explicit user choices take precedence.
Keep a working sheet and format when the task only changes timing; slicing and repacking are optional.
This workflow wires ordered frames, sprite sheets, recipe outputs (`sprite-walk/idle/attack/cast/hit/death-8dir` and `sprite-walk/idle/jump/attack-side`), Workshop sprite packs (`assets/packs/`), or `media generate --sheet <C>x<R> --frames` outputs into Godot 4, Unity 6 or Phaser 3. (For pre-rigged OpenPixo Animated Characters use `pixo character sample|mine|install`; for talking visual-novel portraits use `pixo motion list|install`.)

## Quick path

1. Frames you order with `media generate --sheet <C>x<R> --frames --clips <state,...> --fps <n>` arrive measured, aligned and joined into the sheet the engine loads: go on at 3. For any others, inspect the sheet or frames with `pixo asset info <path> --json` and `pixo asset frames check <frames...> --json` (plus `pixo look` (text-only runs; otherwise open the image yourself) on the sheet).
2. For frames that are not joined yet, prefer `pixo asset export-spritesheet` (`--format godot`, `--format phaser`, or `--format aseprite`) over `asset pack` when building character clips: `export-spritesheet` preserves uniform cells, named animations, FPS, and `--no-loop` one-shots without nested-path frame keys.
3. Integrate on a bottom-centered visual anchor (`setOrigin(0.5, 1)` / `offset`) while keeping gameplay collision hitboxes fixed in size and grounded.
4. Run `pixo game verify --steps check,build,run --screenshot --json` (or `--steps check` on Godot/Unity) and `pixo game playtest`, checking `playtest.overview.path` with `pixo look` (text-only runs; otherwise open the image yourself).

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.

## One character, one size in every state

An image model draws the same person at another size in every sheet, so the hero shrinks as it starts to walk and jumps when it hits. The host measures the drawing and copies the size; there is no need to scale by eye or in the engine.

```sh
# 1. The idle comes first. Its frames (hero-idle-1.png, hero-idle-2.png, …) are the measure for every other state.
pixo media generate --project "$PIXO_PROJECT_ID" --surface image --model <model-id> --output public/assets/hero/hero-idle-sheet.png --sheet 2x2 --frames --clips idle --fps 6 --size 128x128 --image public/assets/hero/hero.png --prompt "<idle, frame by frame>"
# 2. A new state that already fits.
pixo media generate … --output public/assets/hero/hero-walk-sheet.png --sheet 4x2 --frames --clips walk --fps 10 --size 128x128 --image public/assets/hero/hero.png --match public/assets/hero/hero-idle-1.png,public/assets/hero/hero-idle-2.png --prompt "<walk, frame by frame>"
# 3. Frames you already have, without a new picture.
pixo asset frames align <walk frames in order...> --match <idle frames, comma-separated> --out public/assets/hero-walk --json
# 4. Are they right? summary.issues says it in a sentence per problem. A sheet from step 1 or 2 says it in file.note and file.warnings.
pixo asset frames check <walk frames in order...> --match <idle frames, comma-separated> --json
```

- The idle has to be right first: every other state takes its size.
- When both sets show the same directions, give one idle frame per cell in the same order. They are then compared pair by pair.
- The canvas becomes the idle's, or larger when a pose needs the room. Draw every frame at its own size from the bottom centre. Forcing one display size brings the fault back.
- A crouch or a jump may be shorter than the idle. The painted surface is compared, not the height.

## A blow the player can read

A blow drawn as one wind-up picture and one hit picture jumps between two stills, however good they are. Eight consecutive moments read as one movement, and a 4x4 sheet holds two such blows for the price of one image. Its frames are drawn 313 pixels high, so that is for figures up to about 300 pixels tall on the screen. A larger one gets a sheet for each blow: `4x2` is drawn 512 pixels high, `2x2` 627. A big fighter from a 4x4 sheet stands there blurred beside its sharp surroundings.

```sh
pixo media generate … --output public/assets/robot/robot-blows-sheet.png --sheet 4x4 --frames --clips jab,kick --no-loop --fps 12 --size 320x320 --image <design> --match <idle frame> --prompt "Side view, facing left. Cells 1 to 8, one straight jab: guard; weight back; fist drawn back to the shoulder; step in with the fist still behind; the punch at full speed with a straight smear; contact at full reach; arm coming back; straightening up. Cells 9 to 16, one high kick: …"
```

- Say where the weight and the weapon are in every cell. The smear belongs in the one picture at full speed.
- Each blow gets its own pictures. Two blows that share a wind-up look the same until it is too late to answer.
- The rules own the time and the pictures share it out: the wind-up pictures over the warning, ending on the one that shows what is coming, the smear and contact in a few hundredths of a second, the rest over the recovery. A fixed frame rate drifts away from the moment the blow counts.

```gdscript
# Pictures 0-2 wind up, 3-5 strike, 6-7 recover. part runs from 0 to 1 within the phase.
const PICTURES := { "windup": [0, 3], "strike": [3, 3], "recover": [6, 2] }
func blow_picture(phase: String, part: float) -> int:
	var run: Array = PICTURES[phase]
	return run[0] + mini(int(part * run[1]), run[1] - 1)
```

The same three numbers work in Phaser with `sprite.setFrame(first + Math.min(Math.floor(part * count), count - 1))`. A picture that has to wait, such as a long wind-up, stays alive on the visual child: a slow lean, a trembling weapon, a step of the body into the blow. `game-feel-juice` has the answer of the one who is hit.

## Several directions on one sheet

A sheet holds up to 16 frames, so a character seen from above does not need a picture for each of its eight directions. `--sheet 4x4 --frames` takes four directions of four frames; eight frames a direction fit two to a sheet. The figure keeps its size and dress better between directions drawn together than between separate pictures.

- Name the cells of every direction, how the body is seen, and add an arrow: "4 facings with 4 consecutive frames each, row-major order. Cells 1 through 4: west, strict left profile ←. Cells 5 through 8: northwest, three-quarter back facing away upper left ↖. Cells 9 through 12: north, rear view, back only ↑. …"
- Then the poses once: "Repeat these consecutive poses in every direction: 1 relax, 2 shoulders lift, 3 weight rocks, 4 settle. Uniform proportions, consistent scale, feet bottom center."
- A character that looks the same from both sides needs five directions; draw the other three mirrored. A shield, a one-handed weapon or an eye patch changes hands in a mirror, so give such a character all eight.
- Look at the `overview` before you go on: two rows may show the same direction, or a row the wrong one.

## Recipe & multi-direction rules (critical)

- **8-direction recipes (`sprite-*-8dir`):** rows already contain distinct drawn directions (`south`, `south-east`, `east`, `north-east`, `north`, `north-west`, `west`, `south-west` — check the adopted `.json`/`.tres` clip names!). **Never set `flipX = true` when playing a `west` / `walk-left` clip** that already faces left—mirroring a left-facing row makes the character moonwalk backward! Map velocity `(vx, vy)` to 8 octants (`Math.round(Math.atan2(vy, vx) / (Math.PI / 4))`) only while speed `> 10` so stopping keeps the last `idle-<dir>`.
- **Side-attack wide frames (`sprite-attack-side`):** wide weapon swings place the body a quarter-cell back from the weapon tip; anchor the body's feet (or apply facing-dependent X offset on a visual child) so swinging never teleports the physics collider!
- **Phaser `setOrigin(0.5, 1)` hitbox alignment:** `player.setSize(bodyW, bodyH).setOffset((frameW - bodyW) / 2, frameH - bodyH)` in **unscaled frame pixels** keeps feet planted on tiles across idle, run and jump.

## Choose the smallest format change

| Input or request | Choose | Preserve |
| --- | --- | --- |
| Working regular sheet, timing-only change | Existing SpriteFrames, Unity clip or Phaser sheet | Frame ranges, texture key, shared baseline |
| Regular grid needs separate frames | `pixo asset slice --cell WxH` or `--grid CxR` with an input path | Margin, spacing and expected coverage |
| Frames wobble, slide or differ in size | `pixo asset frames check`, then `frames align` | Input order, one scale for every frame |
| A character is another size in another state | `frames align --match <idle frames>`, as above | The idle's size |
| Frames to order for the engine | `--clips <state,...> --fps <n>` on the `--sheet --frames` call | One clip per equal run of cells; `--no-loop` for a one-shot; `file.sheet.clips.files` are what the engine loads |
| Frames you already have to the sheet the engine loads | `export-spritesheet <frames...> --columns <n> --fps <n> --out <asset root>` | Play order; `--no-loop` for a one-shot |
| Ordered PNGs for Godot | `pack --format godot-tres` | Input order; keep PNG and TRES together |
| Ordered PNGs for Phaser | `pack --format texturepacker-json` | Input order, actual descriptor keys |
| Sheet or frames for Unity | Import as Sprite and slice in Unity; `pack` has no Unity output | Pivot, Pixels Per Unit, existing `.meta` |
| Trimmed frames with custom pivots | Existing metadata-aware pipeline | Trim offsets and pivots; image-only packing cannot recover them |

Record only relevant contract fields: canvas and cell size, row-major order, clip ranges, FPS, frame holds, looping and the baseline for feet.
Equal-sized canvases with a shared anchor avoid frame-to-frame wobble; opaque bounds are not the pivot.

## Slicing and packing anchors

```sh
pixo asset slice public/assets/player.png --cell 32x32 --out public/assets/player-frames --dry-run --json
pixo asset slice public/assets/player.png --cell 32x32 --out public/assets/player-frames --json
pixo asset pack sprites/run/frame-0000.png sprites/run/frame-0001.png --format godot-tres --padding 1 --out sprites/run-godot --json
pixo asset pack public/sprites/run/frame-0000.png public/sprites/run/frame-0001.png --format texturepacker-json --padding 1 --out public/atlases/run --json
```

Files the game loads belong in its art folder. Without `--out` they land in `derived/`, which is for tries and may be cleared.
Use the slice report's returned PNG paths; the two-frame pack commands only illustrate ordering.
`--grid` requires exact division after margin and spacing; `--cell` may leave incomplete edge cells unused.
Check full coverage and frame count. Deliberately exclude empty cells and frames from other clips.
Read `results`, `extraOutputs`, `reportPath`, failures and `originalsPreserved`; existing destinations are skipped.

Packer facts:
- Stem derives from the first input and retains its relative directories beneath `--out`; read paths rather than guessing.
- Outputs are `<stem>.atlas.png` plus `.atlas.tres` or `.atlas.json`.
- Packing may rearrange spatial placement but descriptors preserve input order.
- No rotation, trim, edge extrusion, clip naming or custom pivots are generated.
- Padding is transparent separation, not duplicated edge pixels.

## Check and align frames

```sh
pixo asset frames check public/assets/hero/hero-run-1.png public/assets/hero/hero-run-2.png public/assets/hero/hero-run-3.png --json
pixo asset frames align public/assets/hero/hero-run-*.png --canvas 64x64 --padding 1 --out public/assets/hero-run --json
```

Pass frames in play order (a shell glob sorts `-10` before `-2`; list them when there are ten or more).
`frames check` writes no images. Per frame, `results[].detail` has the drawn `bounds`, `bottomGap` (rows under the feet), `feetX` (centre of the lowest rows), `empty` and `touchesEdge`.
`summary` judges the set: `baselineSpreadPx` (feet bobbing), `feetXSpreadPx` (the body sliding sideways; steps and a swung weapon do not count), `heightDriftPercent`, `emptyFrames`, `edgeFrames` and one plain sentence per problem in `issues`; `ok` is true when there are none.
A crouch, squash or jump changes height on purpose; the same pose at different heights is model drift.

`frames align` writes each frame to `<out>/<input path>.png` on one canvas: feet on one line `padding` above the bottom, the body held still over the centre line while legs and weapon move, one scale for all so a crouch stays shorter than a stand.
`--canvas WxH` scales every frame by the same factor to fit; without it the canvas is the smallest that holds them all.
`--match <finished frames, comma-separated>` draws the character as large as in another state of it: see "One character, one size in every state".
`--match-height` first scales each drawing to the median height, for drift only. `--filter nearest` keeps pixel art crisp.
Its `summary` re-checks the aligned frames. Existing outputs are skipped, as with every asset operation.

## Godot 4: SpriteFrames timing

`godot-tres` emits SpriteFrames format=3 with a looping `default` clip at 5 FPS.
Keep PNG and TRES together; the texture reference is relative. Import new images via `pixo game verify --steps check --json`.

After substituting the reported path, this adapts an actual four-frame clip:

```gdscript
func configure_run(sprite: AnimatedSprite2D) -> void:
    var packed := load("res://sprites/run/run.atlas.tres") as SpriteFrames
    if packed == null or packed.get_frame_count(&"default") != 4:
        push_error("Expected four run frames")
        return
    var frames := packed.duplicate() as SpriteFrames
    frames.rename_animation(&"default", &"run")
    frames.set_animation_speed(&"run", 10.0)
    frames.set_animation_loop(&"run", true)
    frames.set_frame(&"run", 0, frames.get_frame_texture(&"run", 0), 2.0)
    sprite.sprite_frames = frames
    sprite.centered = true
    sprite.offset = Vector2(0, -16) # Example: bottom-center anchor on a 32px canvas.
    sprite.play(&"run")
```

Frame duration `2.0` means twice the normal frame duration, not two seconds.
Use the agreed baseline for offset; keep CharacterBody2D and CollisionShape2D stable.
One-shot clips need loop=false; connect `animation_finished` once and gate the transition by the active animation.
Reference: [Godot 4.3 SpriteFrames](https://docs.godotengine.org/en/4.3/classes/class_spriteframes.html).

## Phaser 3: sheet or atlas timing

```ts
// preload(), for an actual 32px sheet:
this.load.spritesheet('player', 'assets/player.png', { frameWidth: 32, frameHeight: 32 });
// create(), with the project's real run range:
if (!this.anims.exists('player-run')) {
  this.anims.create({ key: 'player-run',
    frames: this.anims.generateFrameNumbers('player', { start: 2, end: 5 }),
    frameRate: 10, repeat: -1 });
}
player.setOrigin(0.5, 1).play('player-run', true);
```

Vite public assets load without `public/` in the URL.
For atlases, `this.load.atlas(key, pngUrl, jsonUrl)` loads the returned pair.
TexturePacker hash keys are the input project-relative paths; read them or `getFrameNames()`.
Use an explicit ordered list when names do not encode order.

```ts
// orderedNames comes from the reviewed descriptor/clip list.
this.anims.create({ key: 'hero-run', frameRate: 10, repeat: -1,
  frames: orderedNames.map((frame, index) => ({
    key: 'hero-atlas', frame, duration: index === 0 ? 100 : 0,
  })),
}); // At 10 FPS, 100 extra ms holds the first frame for 200 ms total.
```

Guard global animation creation with `this.anims.exists` as above; keys survive Scene restarts.
`repeat: 0` plays once; use an owned one-shot completion listener.
Changing origin affects body placement; inspect size and offset rather than moving collision to hide a bad pivot.
Reference: [Phaser 3.90 animation types](https://docs.phaser.io/api-documentation/3.90.0/typedef/types-animations).

## Unity 6: importer, clip and Animator

Unity reads neither `godot-tres` nor TexturePacker JSON without an extra package. Put the sheet under `Assets/`, then set Texture Type Sprite, Sprite Mode Multiple and the real Pixels Per Unit. For pixel art, add Point filter and no compression. Slice by cell size in the Sprite Editor, with a shared pivot such as Bottom. Scripted slicing goes through `ISpriteEditorDataProvider` from `SpriteDataProviderFactories`; `TextureImporter.spritesheet` is the old path. `com.unity.2d.aseprite` imports `.aseprite` files directly, with clips, when the art starts there.

Clips can be made by selecting sprites and dropping them in the Animation window, or from a script when there are many. This Editor-only example builds a four-frame looping clip and holds the first frame:

```csharp
using System;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

public static class HeroClips
{
    [MenuItem("Tools/Create Hero Run Clip")]
    public static void CreateRun()
    {
        const float frame = 0.1f; // 10 FPS.
        // LoadAllAssetsAtPath has no promised order, and hero_10 sorts before hero_2 as text.
        var sprites = AssetDatabase.LoadAllAssetsAtPath("Assets/Art/hero.png").OfType<Sprite>()
            .OrderBy(sprite => int.Parse(Regex.Match(sprite.name, @"\d+$").Value))
            .Skip(2).Take(4).ToArray();
        if (sprites.Length != 4) throw new InvalidOperationException("Expected four run frames");
        var keys = sprites.Select((sprite, index) => new ObjectReferenceKeyframe {
            time = index == 0 ? 0f : (index + 1) * frame, value = sprite,
        }).ToArray();
        var clip = new AnimationClip { frameRate = 1f / frame };
        AnimationUtility.SetObjectReferenceCurve(clip,
            EditorCurveBinding.PPtrCurve("", typeof(SpriteRenderer), "m_Sprite"), keys);
        var settings = AnimationUtility.GetAnimationClipSettings(clip);
        settings.loopTime = true;
        settings.stopTime = (sprites.Length + 1) * frame;
        AnimationUtility.SetAnimationClipSettings(clip, settings);
        AssetDatabase.CreateAsset(clip, "Assets/Animations/hero_run.anim");
    }
}
```

Key times are seconds, so a hold is a wider gap between keys. Set `stopTime` so the last frame gets its full length.

- In the Animator, sprite transitions usually want Has Exit Time off and Transition Duration 0, or the next pose arrives late.
- `animator.Play(hash)` leaves a state that is already playing alone, so calling it every update is safe. Replaying a one-shot needs `Play(hash, 0, 0f)`. Hash names once with `Animator.StringToHash`.
- Detect a one-shot's end with an Animation Event, or check `normalizedTime >= 1` while `IsInTransition(0)` is false and the state hash matches. A transition can otherwise report the old state.
- Put the Animator and SpriteRenderer on a child, with the Rigidbody2D and collider on the root, and turn Apply Root Motion off. `flipX` does not flip colliders or child objects, and it mirrors about the pivot, so an off-center pivot jumps.
- Tight sprite meshes can clip effects drawn over the frame; use Full Rect when a shader samples beyond the outline.
- A Sprite Atlas batches separately imported frames. Give it padding, and turn off Tight Packing and Allow Rotation for pixel art.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Sort unpadded filenames lexicographically | Explicit order; frame-10 otherwise precedes frame-2 |
| Trim each frame independently | Keep canvas or valid offsets so feet stay planted |
| Guess packed basenames | Read descriptor keys and returned output paths |
| Use the same duration unit in every engine | Godot uses relative multipliers, Phaser frame duration adds milliseconds, Unity keys are seconds |
| Call `play(key)` every update | `play(key, true)` avoids restarting an already active clip |
| Let visual clip speed change damage or physics implicitly | Keep gameplay timing authoritative unless explicitly coupled |

## Done when

- [ ] Actual frame count, frame order, clip timing, looping and one-shot behavior match the request.
- [ ] Feet, pivots and the character's size remain stable through transitions between idle and run, mirroring and restart; `pixo asset frames check --match <idle frames>` reports `ok` for each state, or its remaining issues are deliberate.
- [ ] Atlas references and load paths are real; visual changes preserve collision behavior.
- [ ] Watch complete loops and one-shot completion in a `pixo game playtest` that triggers them (or the Editor on Unity); a still image cannot prove timing. Report tested timings and unresolved issues.
- [ ] Inspect `pixo game verify --steps check,build,run --screenshot --json`, including resource errors and skipped steps.
