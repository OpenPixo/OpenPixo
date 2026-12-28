extends Node
## How menus answer the player. Every button and slider in the game gets this by itself: it
## grows and brightens while it is chosen, dips when pressed, and plays the two sounds below
## once those files exist. The mouse, keys and a gamepad share one look for "chosen", and
## nothing looks chosen until the player points at it or presses a direction.
## Give the game its own numbers, or a painted hover style in the theme.

const GROW := 1.06
const DIP := 0.95
const GLOW := 1.2
const SECONDS := 0.14
const SOUNDS := {
	"move": "res://audio/sfx/ui-move.mp3",
	"press": "res://audio/sfx/ui-press.mp3",
}
const DIRECTIONS: Array[StringName] = [
	&"ui_up", &"ui_down", &"ui_left", &"ui_right", &"ui_focus_next", &"ui_focus_prev",
]

var _by_keys := false # The player last moved through a menu with keys or a gamepad.
var _chosen: Control
var _under_mouse: Control
var _players := {}


func _enter_tree() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	get_tree().node_added.connect(_on_node_added)


func _ready() -> void:
	for sound in SOUNDS:
		if ResourceLoader.exists(SOUNDS[sound]):
			var player := AudioStreamPlayer.new()
			player.stream = load(SOUNDS[sound])
			player.bus = &"SFX"
			add_child(player)
			_players[sound] = player


## Call this when a menu opens. Its rows appear one after another.
func open(menu: Control) -> void:
	var delay := 0.0
	for row in menu.get_children():
		if row is Control and row.visible:
			row.modulate.a = 0.0
			row.create_tween().tween_property(row, "modulate:a", 1.0, SECONDS).set_delay(delay)
			delay += 0.04
	await get_tree().process_frame # The menu has its size now.
	if is_instance_valid(menu) and menu.is_inside_tree():
		menu.pivot_offset = menu.size / 2.0
		menu.scale = Vector2.ONE * 0.94
		var tween := menu.create_tween().set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
		tween.tween_property(menu, "scale", Vector2.ONE, SECONDS * 2.0)


func _on_node_added(node: Node) -> void:
	if not (node is BaseButton or node is Slider) or node.has_meta(&"menu_feel"):
		return
	node.set_meta(&"menu_feel", true)
	node.mouse_entered.connect(_on_mouse_entered.bind(node))
	node.mouse_exited.connect(_on_mouse_exited.bind(node))
	node.focus_entered.connect(_on_focus_entered.bind(node))
	node.focus_exited.connect(_on_focus_exited.bind(node))
	if node is BaseButton:
		node.button_down.connect(_on_button_down.bind(node))
		node.button_up.connect(_on_button_up.bind(node))


func _input(event: InputEvent) -> void:
	if event is InputEventMouse and (event is InputEventMouseButton or event.relative != Vector2.ZERO):
		if _by_keys:
			_by_keys = false
			_choose(_under_mouse)
	elif not _by_keys:
		var direction := DIRECTIONS.any(func(action: StringName) -> bool: return event.is_action_pressed(action))
		if not direction and not event.is_action_pressed(&"ui_accept"):
			return
		_by_keys = true
		var focused := get_viewport().gui_get_focus_owner()
		if focused != null and focused.has_meta(&"menu_feel") and focused != _chosen:
			_choose(focused)
			if direction:
				# The first direction shows what is chosen, the next one moves on from it.
				get_viewport().set_input_as_handled()


func _on_mouse_entered(control: Control) -> void:
	_under_mouse = control
	if _by_keys or (control is BaseButton and control.disabled):
		return
	# In an open menu the keys go on from here. During play a button must not take the keys.
	var focused := get_viewport().gui_get_focus_owner()
	if focused != null and focused.has_meta(&"menu_feel") and control.focus_mode == Control.FOCUS_ALL:
		control.grab_focus()
	_choose(control)
	_play("move")


func _on_mouse_exited(control: Control) -> void:
	if _under_mouse == control:
		_under_mouse = null
	if not _by_keys and _chosen == control:
		_choose(null)


func _on_focus_entered(control: Control) -> void:
	if _by_keys:
		if is_instance_valid(_chosen):
			_play("move")
		_choose(control)


func _on_focus_exited(control: Control) -> void:
	if _by_keys and _chosen == control:
		# Wait to see whether the choice moves on to another button.
		_leave.call_deferred(control)


func _leave(control: Variant) -> void:
	if is_instance_valid(control) and _chosen == control and not control.has_focus():
		_choose(null)


func _on_button_down(button: BaseButton) -> void:
	_play("press")
	_animate(button, DIP, 1.0, SECONDS / 2.0)


func _on_button_up(button: BaseButton) -> void:
	_animate(button, GROW if button == _chosen else 1.0, GLOW if button == _chosen else 1.0)


func _choose(control: Control) -> void:
	if control == _chosen and control != null:
		return
	if is_instance_valid(_chosen):
		if _chosen is Button:
			_chosen.remove_theme_stylebox_override("focus")
		_animate(_chosen, 1.0, 1.0)
	_chosen = control
	if control != null:
		if _by_keys and control is Button:
			# Keys get the hover style of the theme too.
			control.add_theme_stylebox_override("focus", control.get_theme_stylebox("hover"))
		_animate(control, GROW, GLOW)


func _animate(control: Control, grow: float, glow: float, seconds := SECONDS) -> void:
	if not control.has_meta(&"menu_rest"):
		control.set_meta(&"menu_rest", [control.scale, control.modulate])
	var size: Vector2 = control.get_meta(&"menu_rest")[0] * grow
	var color: Color = control.get_meta(&"menu_rest")[1] * glow
	if control.has_meta(&"menu_tween"):
		(control.get_meta(&"menu_tween") as Tween).kill()
	if not control.is_inside_tree():
		control.scale = size
		control.modulate = Color(color, control.modulate.a)
		return
	control.pivot_offset = control.size / 2.0
	var tween := control.create_tween().set_parallel().set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	control.set_meta(&"menu_tween", tween)
	tween.tween_property(control, "scale", size, seconds)
	tween.tween_property(control, "modulate:r", color.r, seconds)
	tween.tween_property(control, "modulate:g", color.g, seconds)
	tween.tween_property(control, "modulate:b", color.b, seconds)


func _play(sound: String) -> void:
	if _players.has(sound):
		_players[sound].play()
