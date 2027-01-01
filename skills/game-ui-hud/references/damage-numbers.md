---
en_name: Damage numbers
zh_name: 伤害数字
---

# Damage numbers

Part of the game-ui-hud skill; read its SKILL.md first. The game's style reference, the confirmed plan and the parent's look rules decide the font and colours. This file decides when numbers appear, how they move and how many there may be. Colours named below are roles (normal, critical, heal, blocked), filled from the game's palette.

## Decide first

| Question | Default |
| --- | --- |
| Should the game show numbers? | Yes when the player compares damage or builds (RPG, survivor-style, loot). No in platformers, puzzle games and horror, where hit feedback is a flash and a sound |
| Whose numbers? | Damage the player deals; damage the player takes only if health is numeric |
| Variants | Normal, critical, heal; add blocked or immune only if the game has them |
| Merge rule | Hits on the same target within about 150 ms add into one number |

You decide size, motion, merging and caps. Ask first with `<question-form>` if numbers would expose values the design hides, or a variant needs a rule the game does not have (crits, resistances).

## Readable at a glance

- **Short life.** 0.5–0.9 s. Rise 20–40 px (at 720p) with ease-out, hold, then fade over the last third. Routine numbers that outlive a second become clutter; a record hit can stay and grow.
- **Pop on spawn.** Start at about 130 % scale and settle to 100 % in 80–120 ms. Criticals start larger (150–180 %), stay a little longer and may shake once.
- **Size encodes importance.** Two or three sizes (normal, big hit, critical) keep a fight readable. Where escalating numbers are the thrill, as in an idle or horde game, let them swell and take over the screen at the peak, then clear.
- **Spread so they do not stack.** Random horizontal offset of ±10–20 px and a slight arc; alternate left and right per target.
- **Outline, always.** A 1–2 px outline or hard shadow from the palette's darkest tone, so the number reads over any background. Tabular figures; no decimals unless damage is fractional and small.
- **Short formats.** 1,250 becomes `1.2K` once numbers pass four digits. Heals get a `+`.
- **Caps.** At most about 30 numbers alive; when the cap is hit, drop the oldest one that is not critical. Survivor-style games often need an option to turn numbers off.
- **Never over the player's own character** or the HUD. Numbers spawn at the target's hit point, not its origin.
- **Reduced motion:** no shake, shorter rise.

## Choose the look

For a tactical duel, set an outlined value beside the hit and let it rise just clear of the target. For a crowded battle, merge repeated ticks per target and reserve the larger pop for a critical hit. Compare both at the same busy moment. Keep the treatment that lets the player identify the target, the important hit and the next threat. Check reduced motion with the same input.

## Build it

Spawn numbers from the event where damage was accepted (after armour and immunity), with the final amount and a variant. Reuse the existing combat event and text pool. If the game already uses the OpenPixo combat module, `applyDamage` returns remaining HP. For a display of health lost, subtract that result from the previous HP. Never apply the hit again to compute the label.

In Phaser 3 and 2D Godot 4 the tested version of all this is one command away. `pixo game hud preview --preset duel --preset crowd --scenario flurry` plays the same hits in both treatments and writes a picture of it. `pixo game hud apply --preset <id>` puts the code and its settings (`hud/damage-numbers.json`) into the game and prints the steps that connect it. Fill font, size and colours from the game's own look. Keep numbers or a pool that the game already has when they do the job. For other engines, or your own version:

- **Godot 4:** a pooled `Label` (or `RichTextLabel` only if you need inline icons) with a `LabelSettings` holding font, outline size and outline colour. Place it in world space under a node that is not affected by the target's flip or scale, or in a `CanvasLayer` at `get_viewport().get_canvas_transform() * world_pos`. Tween `position:y`, `scale` and `modulate:a` in one parallel tween; return to the pool on finish.
- **Phaser 3:** a pool from `this.add.group({ classType: Phaser.GameObjects.Text, maxSize: 40 })` or `BitmapText` for pixel fonts (crisper and cheaper). `group.get(x, y)`, set text and style, then one tween on `y`, `scale` and `alpha` whose `onComplete` calls `group.killAndHide(text)`. In world space so they move with the camera; set `depth` above enemies.
- **Unity 6:** pooled `TextMeshPro` (world) objects from `ObjectPool<T>`; a material preset with outline. Animate in `Update` with gameplay time, or with the project's tween library.
- **Web and Three.js:** keep a fixed-size array (`<= 30`) of active number structs `{ value, x, y, z, age, variant }` and draw them into the in-canvas 2D HUD layer (`ctx.strokeText` + `ctx.fillText` at projected screen coordinates from `vec.project(camera)`, skipping when `vec.z > 1`), never spawning DOM nodes per hit.

## Verify in a playtest

After the parent's `pixo game verify` step, run `pixo game playtest --fast --script <file> --duration 6 --json` on Godot 4 or web. Use the real attack binding and cooldown. Single hits come first and apart, so that each number can be laid beside its own loss. Film one target, then repeat with several.

```json
[
  {"wait": 500},
  {"burst": "damage-pop", "seconds": 1.2, "zoom": 1},
  {"key": "Space", "press": true},
  {"wait": 120},
  {"capture": "first-hit"},
  {"wait": 800},
  {"key": "Space", "press": true},
  {"wait": 800},
  {"key": "Space", "press": true},
  {"wait": 800},
  {"key": "Space", "press": true},
  {"key": "Space", "press": true},
  {"wait": 120},
  {"capture": "repeated-hits"},
  {"wait": 1400},
  {"capture": "cleared"}
]
```

In Phaser and 2D Godot, save that JSON and run `pixo game hud check <file>`: it keeps what was seen, what looks wrong and what nobody saw apart. Repeated mismatches are also in `playtest.watch.numbers`. A quiet report cannot verify merged, abbreviated or simultaneous hits. Compare the accepted hits with the visible total on one target. Check overlap at the smallest target resolution, measure peak pool use against its cap and confirm the labels clear after the last hit. Report anything you could not observe. Test Unity by hand.

## Common mistakes

| Wrong | Right |
| --- | --- |
| Number size grows with damage | Two or three fixed sizes by importance |
| Every tick of damage over time spawns a number | Merge ticks within ~150 ms on one target |
| No outline over a busy background | Outline or hard shadow from the palette |
| Numbers created and destroyed per hit | Pooled objects |
| Numbers in a platformer the plan never asked for | Hit flash and sound instead |
| Damage shown before armour or immunity is applied | Spawn from the accepted-damage event |
