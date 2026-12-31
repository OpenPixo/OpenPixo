---
name: game-feel-juice
en_name: Game feel and impact feedback
zh_name: 游戏手感与打击反馈
description: "Make jackpots, rare finds, big combos, level-ups, hits and boss kills land in Godot 4, Unity 6, Phaser 3, Three.js or a plain web game: build-up, burst, shake, hit-stop, particles, camera and counting numbers. Use when first building these moments as well as when polishing them; not for changing combat or movement rules without a request."
en_description: "Make jackpots, rare finds, big combos, level-ups, hits and boss kills land in Godot 4, Unity 6, Phaser 3, Three.js or a plain web game: build-up, burst, shake, hit-stop, particles, camera and counting numbers. Use when first building these moments as well as when polishing them; not for changing combat or movement rules without a request."
zh_description: "让 Godot 4、Unity 6、Phaser 3、Three.js 或普通网页游戏里的大奖、稀有掉落、大连击、升级、命中和击败首领真正有爽感：蓄势、爆发、震屏、顿帧、粒子、镜头与数字滚动。首次制作这些时刻和后期打磨时都适用；未经需求不改变战斗或移动规则。"
triggers:
  - game feel
  - game juice
  - hit-stop
  - game screen shake
  - squash and stretch
  - Cinemachine impulse
  - 游戏手感
  - 打击感
  - 游戏震屏
  - pickup feedback
  - 拾取反馈
  - jackpot
  - rare drop
  - 大奖
  - 爽感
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
  example_prompt: Make heavy hits land with hit-stop, camera shake and squash-and-stretch, and give the finishing blow a much bigger payoff.
  example_prompt_i18n:
    zh-CN: 用顿帧、震屏和挤压拉伸让重击更有分量，并让终结一击的反馈明显更强。
---

# Game feel and impact feedback

Set the strength of the feedback from the game's fantasy. A cosy farm wants a soft nudge; a brawler, a slot machine or a merge jackpot wants a moment the player talks about. Work on the cue the user asked for, within the project's engine and version, camera, pause and event architecture.

Every number in this skill is an example that shows the units and the API. Pick this game's own values and tune them in play.

## Quick path

1. Find the one-time event: landed, damage accepted or pickup consumed. Keep gameplay rules authoritative.
2. Name what the player should feel and rank the moment against the others in the game: routine, strong or peak. Contrast is what makes a peak land, so keep routine cues light and let the peak use everything the style allows.
3. Start a strong or peak moment bolder than feels safe, play it, then pull back to where it still reads. A timid first pass tends to stay timid.
4. Apply visual changes to a presentation child and route camera and time effects through their existing owners.
5. Retain or add an intensity or reduced-motion control for the affected motion; compare enabled, disabled and repeated events.
6. Run `pixo game verify --steps check --json` for Godot, `--steps check,build` for Unity or `--steps build` for Phaser, then play the action at normal speed. Then film it with a `burst` in `pixo game playtest` where supported: a single still cannot show whether it hits. `game-feel-review`, when listed, says how to film and judge it.

Add `--project <id>` when `PIXO_PROJECT_ID` is absent. Inspect exposed values with `pixo game tuning list --json` only when source tuning helps the task.

## Focused design jobs

When the task is one of these, also read the file named here before building. It adds the method for that job; the game's style reference and the confirmed plan still decide the sprites, particles and colours.

| Job | Read |
| --- | --- |
| Pickups, counters, level-ups, chests, jackpots and other reward moments | [references/reward-moments.md](references/reward-moments.md) |
| What one sees fly, burst, glow or linger: blows, explosions, spells, shots | The `game-effects` skill, when listed |

## Choose the layer

| Need | Start with | Keep stable |
| --- | --- | --- |
| Landing or impact weight | Child visual pose and brief dust | Capsule, body, collider and movement distance |
| An ordinary hit | The one who was hit answers first: flash, flinch pose, a short push along the blow. Then spark and sound where the two meet | Who was hit and for how much; crowds stay readable when many are hit at once |
| Damage timing | One owner for stops and slowdowns | Pause, attack authority and network simulation |
| Readable direction or impact | Camera displacement or static cue | Camera base tracking and aim |
| Collection reward | A cue sized to its rank; reuse the sound and emitter | Pickup count and collision semantics |
| Peak moment: jackpot, evolution, boss kill | Several layers in sequence: build-up, hold, burst, aftermath, with painted art when the style is painted | Readable result and control returning on time |
| Pixel-art camera | Intentional integer snapping or smooth subpixel policy | Actual display scale; inspect shimmer in motion |

A landing event is an airborne → grounded edge, not every grounded tick. Trigger after authoritative acceptance so blocked hits do not produce successful-hit feedback.

## Godot 4.3: an owned pose tween

This fragment belongs on the existing actor. `Visual` holds only presentation:

```gdscript
@onready var visual: Node2D = $Visual
@onready var rest_scale: Vector2 = visual.scale
@export_range(0.0, 1.0) var feedback_intensity: float = 1.0
var pose_tween: Tween

func landing_feedback() -> void:
	if pose_tween != null and pose_tween.is_valid():
		pose_tween.kill()
	visual.scale = rest_scale * Vector2(1.0 + 0.15 * feedback_intensity, 1.0 - 0.15 * feedback_intensity)
	pose_tween = create_tween().set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	pose_tween.tween_property(visual, "scale", rest_scale, 0.12)
```

Use a pivot at the feet. Kill only the tween owning this property; restore the captured rest transform on interruption. Shake should add a transient offset to the camera owner's current base, then return to zero. Other look-ahead code must not fight it. [Tween 4.3](https://docs.godotengine.org/en/4.3/classes/class_tween.html) uses `create_tween()` rather than a Tween node.

## Hit-stop, only when applicable

Reuse an existing time coordinator. For a small single-player game with no competing time-scale owner, this near-freeze example uses a wall-clock deadline so slowdown cannot prevent its own expiry:

```gdscript
extends Node
@export var max_stop: float = 0.4 # Safety limit: set it to this game's longest stop.
var deadline_ms: int = 0
var previous_scale: float = 1.0

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS

func request_hit_stop(seconds: float) -> void:
	if seconds <= 0.0 or get_tree().paused:
		return
	if deadline_ms == 0:
		previous_scale = Engine.time_scale
		Engine.time_scale = minf(previous_scale, 0.05)
	deadline_ms = maxi(deadline_ms, Time.get_ticks_msec() + int(minf(seconds, max_stop) * 1000.0))

func _process(_delta: float) -> void:
	if deadline_ms > 0 and Time.get_ticks_msec() >= deadline_ms:
		Engine.time_scale = previous_scale
		deadline_ms = 0

func _exit_tree() -> void:
	if deadline_ms > 0:
		Engine.time_scale = previous_scale
```

Merge overlapping requests. Rapid hits read best with very short stops (about 30–60 ms); a finishing blow or jackpot can hold for several times that. Bullet time and replays need reason-based coordination instead of this independent owner. [Engine.time_scale 4.3](https://docs.godotengine.org/en/4.3/classes/class_engine.html) does not change audio playback speed; choose audio and menu timing deliberately. Global time scaling is unsuitable for freezing only one online peer's simulation.

## Phaser 3 & Three.js anchors

- `this.cameras.main.shake(durationMs, intensity)` takes milliseconds and a fraction of the viewport: at 1280 px wide, `0.004` moves up to about 5 px and `0.02` about 26 px. Choose the pair per moment. Keep HUD in its own zoom-1 Scene so `cameras.main.shake` never shakes HUD text.
- Keep Arcade physics on an unscaled body or container; tween scale on a visual child (or restore unscaled `setSize` immediately) so squash-and-stretch never alters collision dimensions.
- Create one reusable emitter per effect in `create()` and trigger `explode`. Use the game's own particle art; the generated `'fx-pixel'` below is only a stand-in so the call never fails on a missing texture:

```ts
if (!this.textures.exists('fx-pixel')) {
  const g = this.make.graphics({ x: 0, y: 0 }, false);
  g.fillStyle(0xffffff, 1).fillRect(0, 0, 4, 4).generateTexture('fx-pixel', 4, 4);
  g.destroy();
}
this.hitEmitter = this.add.particles(0, 0, 'fx-pixel', {
  emitting: false, lifespan: 180, speed: { min: 40, max: 110 },
  scale: { start: 1.2, end: 0 }, alpha: { start: 0.9, end: 0 },
});
```

- **Pause-safe Phaser hit-stop (never call `this.scene.pause()` + `this.time.delayedCall`, which freezes the scene clock and deadlocks forever!):** pause only Arcade physics against `performance.now()`:

```ts
private hitStopUntil = 0;
private readonly maxStopMs = 400; // Safety limit: set it to this game's longest stop.

requestHitStop(ms: number): void {
  if (this.userPaused || ms <= 0) return;
  this.hitStopUntil = Math.max(this.hitStopUntil, performance.now() + Math.min(ms, this.maxStopMs));
  this.physics.world.pause();
}

// At the top of update():
if (this.hitStopUntil > 0) {
  if (performance.now() < this.hitStopUntil) return;
  this.hitStopUntil = 0;
  if (!this.userPaused) this.physics.world.resume();
}
```

- In Godot 4, if using a one-shot timer instead of the deadline node above, pass `ignore_time_scale = true`: `await get_tree().create_timer(seconds, false, false, true).timeout`. In Three.js, gate the simulation step with `hitStopLeft > 0` while still rendering the camera shake offset.

## Unity 6: one owner for time, a child for the pose

Unity has no pause separate from time scale, so a menu and a hit-stop both want `Time.timeScale`. If each saves and restores it, the later restore unpauses the game. Route both through one owner, or extend the one the project has:

```csharp
using UnityEngine;

public sealed class GameClock : MonoBehaviour
{
    [SerializeField] private float maxStop = 0.4f; // Safety limit: set it to this game's longest stop.
    private float stopUntil;
    public bool Paused { get; private set; }

    public void SetPaused(bool paused) { Paused = paused; Apply(); }

    public void RequestHitStop(float seconds)
    {
        if (Paused || seconds <= 0f) return;
        stopUntil = Mathf.Max(stopUntil, Time.unscaledTime + Mathf.Min(seconds, maxStop));
        Apply();
    }

    private void Update()
    {
        if (stopUntil > 0f && Time.unscaledTime >= stopUntil) { stopUntil = 0f; Apply(); }
    }

    private void Apply() => Time.timeScale = Paused ? 0f : stopUntil > 0f ? 0.05f : 1f;

    // timeScale is static: a scene load does not reset it.
    private void OnDestroy() => Time.timeScale = 1f;
}
```

Overlapping requests merge into one deadline. A slow-motion mode becomes another reason inside `Apply`, not a second writer.

- `FixedUpdate` slows with time scale and stops at 0. Set the Rigidbody's Interpolate so a near-freeze does not look like a stutter. Audio ignores time scale, so decide what the hit sound does.
- These keep moving during a stop only if told to: Animator `updateMode = UnscaledTime`, particle `main.useUnscaledTime`, and tweens through the library's unscaled option. Coroutines waiting on `WaitForSeconds` freeze at 0; use `WaitForSecondsRealtime` for anything that ends a stop.
- Squash a child `Visual`, never the Rigidbody root: scaling the root scales its colliders. Use a bottom sprite pivot, or the pose slides off the ground. Ease with the project's tween library if installed, otherwise an owned coroutine. Stop the previous one on a repeat, and restore the captured rest scale in `OnDisable`, because a disabled object's coroutine never finishes.
- With Cinemachine, the Brain overwrites the camera transform every frame, so moving it directly does nothing. Use `CinemachineImpulseSource.GenerateImpulse(force)` with a `CinemachineImpulseListener` on the camera, scaled by the intensity setting, and skip the call at zero. Check `manifest.json` first: Cinemachine 3 and later use `Unity.Cinemachine` and `CinemachineCamera`; 2.x uses `Cinemachine` and `CinemachineVirtualCamera`.
- Without Cinemachine, shake a child of the camera rig and write a fresh `localPosition` each `LateUpdate`, returning to zero. A Screen Space - Overlay canvas does not shake with the camera.
- Keep one particle system per effect with Play On Awake off, then move it and call `Emit(count)`. Instantiating a prefab per hit allocates and hitches; `UnityEngine.Pool.ObjectPool<T>` covers effects that need their own objects.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Add shake to last frame's shaken offset | Combine a fresh transient offset with the owned base; accumulation drifts |
| Set time scale to zero and wait on a scaled timer | Use the existing unscaled clock or time coordinator so recovery can occur |
| One resume timer per hit | Merge requests; an older timer must not end a newer stop |
| Create emitters each frame | Reuse a bounded emitter triggered by accepted events |
| Draw an effect as large as its source file | Size it to its cause and to the body it hits; an effect that covers both hides the hit |
| Every event gets the same strength | Rank the moments; the strongest cue belongs to the rarest one |
| Disable all cues for reduced motion | Remove motion while retaining readable static and audio feedback |

## Done when

- [ ] The strongest moment is clearly the strongest when played beside a routine one, and matches what the player should feel.
- [ ] Repeated events, pause during hit-stop and restart during an effect restore intended scale, camera offset and timing.
- [ ] Intensity zero removes affected motion, including an in-progress effect; gameplay remains readable.
- [ ] Relevant verify command above passes; record the chosen duration, amplitude and observed interaction.
- [ ] `pixo game playtest --duration 10 --json` can capture supported Godot or web output, but a still image cannot establish timing or restoration. Unity capture is unsupported: play it in the Editor or a player build.
