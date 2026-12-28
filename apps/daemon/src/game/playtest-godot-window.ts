/**
 * Keeps the window of a replay off the user's screen and out of their typing. It goes into a private copy only.
 *
 * Godot has no option for this. A fullscreen game covered the whole screen in every replay, and each new window
 * took the keyboard from whatever the user was writing (2026-12-29). Minimised is no answer for a recording:
 * Godot does not draw a minimised window, so every recorded picture is the same. A recorded window is moved
 * away instead. On the fast clock nothing is drawn but the pictures the driver asks for, so it stays minimised.
 */
export const godotWindowSettings = (recorded: boolean): string =>
  `\n[display]\nwindow/size/mode=${recorded ? 0 : 1}\nwindow/size/no_focus=true\n`;

/** The game's own code may ask for fullscreen or another place at any time. */
export const godotWindowKeeper = (recorded: boolean): string => `extends Node

const MODE := DisplayServer.${recorded ? 'WINDOW_MODE_WINDOWED' : 'WINDOW_MODE_MINIMIZED'}
const AWAY := Vector2i(-20000, -20000)

func _init() -> void:
    process_mode = Node.PROCESS_MODE_ALWAYS
    process_priority = -20000
    _keep()

func _process(_delta: float) -> void:
    _keep()

func _keep() -> void:
    if DisplayServer.get_name() == "headless":
        return
    if DisplayServer.window_get_mode() != MODE:
        DisplayServer.window_set_mode(MODE)
${recorded ? `    if DisplayServer.window_get_position() != AWAY:
        DisplayServer.window_set_position(AWAY)
` : ''}`;
