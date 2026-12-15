---
en_name: Pickup and reward feedback
zh_name: 拾取与奖励反馈
---

# Pickup and reward feedback

Part of the game-feel-juice skill; read its SKILL.md first, including "Choose the layer" and the engine section. The game's style reference and the confirmed plan decide the sprites, particles and colours. This file decides how collecting, levelling up and opening something feels: the order of the cues and their timing.

## Decide first

Choose cues for the reward being changed. Use the relevant rows as timing examples.

| Tier | Examples | Cues | Total time |
| --- | --- | --- | --- |
| Small | Coin, XP gem, ammo | Pop or flyaway, one short sound, counter tick | 150–300 ms |
| Medium | Heart, key, power-up | Above, plus a burst of a few particles and the counter pop | 300–600 ms |
| Big | Level-up, chest, boss reward, new ability | Brief slow-down or hit-stop, a flash, a sound sting, a panel or name | 0.8–2 s, then control returns |

You decide the tiers, timings and cue choices. Ask first with `<question-form>` if a change affects what a reward gives, adds magnet or auto-collect behaviour the plan did not have, or adds a reward screen that pauses play.

## Readable at a glance

- **The value arrives where the player looks for it.** A pickup flies to its HUD counter (200–400 ms, ease-in-out), and the counter pops when it lands, not when the item was touched.
- **Instant acknowledgement.** The item can react immediately to input. If a grant needs server confirmation, show a pending cue and reserve the success effect and balance change for confirmation.
- **Pitch rising in streaks.** For quick runs of small pickups, raise each sound's pitch a semitone (up to about an octave) and reset after about half a second without pickups. It makes a streak audible without louder sounds.
- **Magnet range is honest.** If pickups drift to the player, start the drift at a visible distance and accelerate; they never escape once moving.
- **Big rewards.** In pausable solo play, try 100–300 ms of slow motion before the reward's name or panel. In live multiplayer keep the shared simulation running and use local effects. Require a fresh press for a choice so held input cannot pick by accident.
- **Do not drown the HUD.** Counters merge rapid increases into one rolling number rather than one pop per item.
- **Reduced motion and flashes.** Flashes cover no more than the reward's area, never full-screen strobing; the option for reduced motion removes slow-motion and screen shake from rewards.

## Build it

Fire the success effect once per confirmed grant. Read the current total after an interrupted animation or a screen change. Never add the reward in the animation callback. The local examples below assume that the interaction itself authorizes the grant.

- **Godot 4:** on the pickup's `body_entered`, apply the value, disable its collision with `set_deferred`, then tween a pooled sprite from `get_global_transform_with_canvas().origin` to the HUD counter's screen position in the UI `CanvasLayer`; on finish, emit the counter's pop. Rising pitch with `AudioStreamPlayer.pitch_scale = pow(2.0, streak / 12.0)`. Particles with a one-shot `GPUParticles2D` or `CPUParticles2D` (`one_shot = true`, `emitting = true`).
- **Phaser 3:** create one reusable `this.pickupEmitter = this.add.particles(0, 0, key, { emitting: false })` once in `create()` (never inside the overlap callback!). On overlap, apply the value and `disableBody(true, true)`, call `this.pickupEmitter.explode(8, x, y)`, convert world coordinates to HUD screen coordinates with `cam.x + (x - cam.worldView.x) * cam.zoom` and `cam.y + (y - cam.worldView.y) * cam.zoom`, tween a pooled HUD icon to the counter, and play rising pitch with `this.sound.play('coin', { detune: Math.min(streak, 12) * 100 })`.
- **Unity 6:** on trigger, apply the value, disable the collider, convert with `Camera.WorldToScreenPoint` into the HUD canvas and tween a pooled UI image; `AudioSource.pitch = Mathf.Pow(2f, streak / 12f)`. A `ParticleSystem.Emit(count)` on a pooled system for bursts. Hit-stop for big rewards through the project's single time owner (see the parent skill).

## Verify in a playtest

After the parent's `pixo game verify` step, replay the affected reward. For a flying pickup, capture during the flight and after it lands.

```json
[
  {"wait": 500},
  {"key": "ArrowRight", "press": true, "holdMs": 700},
  {"capture": "collecting"},
  {"wait": 300},
  {"capture": "counter-landed"}
]
```

Check the counter against the gameplay value after a fast streak and after leaving and returning mid-effect. For online rewards, test a rejected grant and a duplicate confirmation. Expect no false success and no double credit. Check timing and audio in play. Replay the script on Godot 4 or web. Test Unity by hand.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Value added only when the flight lands | Credit the confirmed grant once and let the display catch up |
| Every coin has particles, shake and a flash | Cues by tier; small rewards stay small |
| Pickups that slip away from the magnet | Accelerate toward the player and never escape |
| An upgrade panel accepts the held attack button | Wait for release and a fresh press |
| Full-screen white flash on level-up | Flash within the reward's area, from the palette |
| Auto-collect added because it "feels better" | Ask; collection range is game design |
