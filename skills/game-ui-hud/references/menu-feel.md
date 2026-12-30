---
en_name: How menus answer
zh_name: 菜单手感
---

# How menus answer

A menu that only swaps a colour feels dead, however well it is painted. The aim is that the player feels each choice: when it is reached, when it is pressed and when it does its work. How that looks belongs to this game. Paper flips, steel rings, a slime wobbles, a quiet story barely breathes.

Everything below is a starting point. Drop, change or go beyond it where the game is better for it.

## Things to play with

- **Reached:** the piece grows, lifts, leans, brightens or wakes its icon; a painted pointer or glow lands on it; the scene behind reacts.
- **Pressed:** it gives way, then springs back; a flash, a burst or a sound for the big steps.
- **Refused:** it shakes, sounds dull, or lights up the reason.
- **Screens:** a panel unfolds, slides or drops in and its rows follow; leaving is quicker than arriving.
- **Numbers:** they count, bump or fly to where they belong.

Movement of about a tenth of a second for a choice and up to a third for a screen usually feels quick. A page the player asked for takes input from its first frame, so its opening never gets in the way. One that comes up on its own takes it once the player has seen it.

A thin rectangle around the choice is what engines and browsers draw when nobody designed one. Use a frame when it is this game's own.

## Engine notes

- **Godot 4, OpenPixo starter:** the autoload `ui/menu_feel.gd` gives every `BaseButton` and `Slider` a plain version of this with the mouse, keys and a gamepad. Change its numbers, replace it for a screen that deserves more, or remove it.
- **Godot 4:** `Button` and `TextureButton` bring pointing, pressing and focus with them; a screen painted in `_draw()` has to do all three itself. Set `pivot_offset` before scaling. A container sets the position of its children, so move the container or tween `scale`. The theme's `focus` style is the default rectangle.
- **Phaser 3:** tween the container that holds a button's art and text, and stop its old tween first.
- **Unity 6:** the pointer and select handlers with `Time.unscaledDeltaTime`, so that it also moves while paused.
- **Three.js and plain canvas:** keep one value from 0 to 1 per button and ease it toward its target every frame.

## Look at it

Replay it and look at frames at rest, with a button reached and with it pressed. At play size a stranger should see at a glance what is chosen.
