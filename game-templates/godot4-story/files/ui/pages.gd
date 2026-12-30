extends Node
## Nobody answers a page they have not seen. Every page gets this by itself, and there is nothing to call:
##
## - A page that comes up on its own, such as a pick, a level-up or a result, hears no key, button, click or touch
##   until it has been on the screen for SEEN seconds. The finger that was still busy with the game chooses nothing.
## - A page the player opened with a press, such as a pause or a shop, hears the next press at once. Only when that
##   press was one of a run, like blow after blow, it waits too.
## - Only presses are held back. Whoever holds a direction goes on walking, and Input.is_action_pressed() stays true.
##
## A page covers the view, stops the mouse, and has a button or takes input itself. A HUD lets the mouse through, so
## it is none. When one comes up that leaves the game in view, such as a choice at the side, call Pages.opened(control).

## A person needs about 0.25 s to see a new picture, and 0.2 s more to stop a finger that is on its way.
const SEEN := 0.5
## Presses closer together than this, in pixels of the window, are at the same place.
const SAME_PLACE := 40.0
## A page the player asked for is there within this many frames of the press.
const ANSWER_FRAMES := 2
## What steers. Nobody opens a page with it, but it is often pressed just as a page comes up.
const STEERS := [KEY_W, KEY_A, KEY_S, KEY_D, KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT]
const PADS := [JOY_BUTTON_DPAD_UP, JOY_BUTTON_DPAD_DOWN, JOY_BUTTON_DPAD_LEFT, JOY_BUTTON_DPAD_RIGHT]
const TAKES_INPUT: Array[StringName] = [
	&"_input", &"_unhandled_input", &"_unhandled_key_input", &"_shortcut_input", &"_gui_input",
]

var _now := 0.0 # Seconds on the screen. A pause or slow motion does not stop them.
var _timer: SceneTreeTimer
var _left := 1e9
var _shown: Array[Array] = [] # What came into view lately: the node, when, whether the game called it a page, and the press it answers.
var _presses := {} # The last press of each key, button and finger: when, where, whether on a page, whether one of a run.
var _kept := {} # Keys whose press no page heard. Their repeats are not news either.
var _last := {} # The last press that may have opened a page.
var _last_frame := -9
var _catcher := Catcher.new()


func _enter_tree() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_timer = get_tree().create_timer(_left, true, false, true)
	get_tree().node_added.connect(_on_node_added)
	get_tree().root.window_input.connect(_on_window_input)


func _exit_tree() -> void:
	_catcher.free()


func _process(_delta: float) -> void:
	# A frame that took long to load was not seen for that long.
	_now += minf(_left - _timer.time_left, 0.1)
	_left = _timer.time_left
	if _catcher.is_inside_tree():
		_catcher.get_parent().remove_child(_catcher)


## Call this when a page comes up that does not cover the view.
func opened(page: Control) -> void:
	_note(page, true)


func _on_node_added(node: Node) -> void:
	if not (node is Control or node is CanvasLayer):
		return
	if not node.visibility_changed.is_connected(_note):
		node.visibility_changed.connect(_note.bind(node))
	_note(node)


func _note(node: Node, sure := false) -> void:
	# Before the first press of all nobody is in the middle of anything.
	if _presses.is_empty():
		return
	var asked: bool = not sure and Engine.get_process_frames() - _last_frame <= ANSWER_FRAMES and not _last.run
	while not _shown.is_empty() and _now - _shown[0][1] > 1.5:
		_shown.pop_front()
	_shown.append([node, _now, sure, _last if asked else null])


## Whether a page is open that came into view after this moment, on its own or in answer to a press.
func _page_since(when: float, answers_to: Variant = null) -> bool:
	var fresh: Array[Node] = []
	for one in _shown:
		if one[1] >= when and is_same(one[3], answers_to) and is_instance_valid(one[0]) and one[0].is_inside_tree():
			if one[0].is_visible_in_tree() if one[0] is Control else one[0].visible:
				if one[2]:
					return true
				fresh.append(one[0])
	var answers := fresh.filter(func(node: Node) -> bool:
		return node is BaseButton or (node.get_script() != null and TAKES_INPUT.any(node.has_method)))
	return not answers.is_empty() and fresh.any(func(node: Node) -> bool:
		if not node is Control or node.mouse_filter != Control.MOUSE_FILTER_STOP or not _covers_view(node):
			return false
		# What darkens the game often lies beside the buttons, not around them.
		var page := node.get_parent()
		return answers.any(func(answer: Node) -> bool: return answer == page or page.is_ancestor_of(answer)))


func _covers_view(control: Control) -> bool:
	var part := (control.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, control.size)).size / control.get_viewport_rect().size
	return part.x > 0.9 and part.y > 0.9


## The window tells of an event before any node hears it.
func _on_window_input(event: InputEvent) -> void:
	var pointer := event is InputEventMouseButton or event is InputEventScreenTouch
	if not (pointer or event is InputEventKey or event is InputEventJoypadButton):
		return
	var which := str(event.get_class(), event.get(&"keycode"), event.get(&"physical_keycode"), event.get(&"button_index"))
	var before: Dictionary = _presses.get(which, {})
	if event.is_pressed():
		var unseen := _now - SEEN
		if event.is_echo():
			_kept[which] = _kept.get(which, false) or _page_since(minf(unseen, before.get("at", unseen)))
		else:
			_kept[which] = _page_since(unseen)
			var place: Vector2 = event.position if pointer else Vector2.ZERO
			# Whoever opens and closes pages with the same key is not striking.
			var on_page := not _last.is_empty() and _page_since(_last.at, _last)
			if on_page:
				_last.on_page = true
			var run: bool = before.get("at", -9.0) > unseen and not before.on_page and place.distance_to(before.place) < SAME_PLACE
			_presses[which] = { "at": _now, "place": place, "on_page": on_page, "run": run }
		if _kept[which]:
			get_tree().root.add_child(_catcher)
			return
	if event is InputEventKey and (event.keycode in STEERS or event.physical_keycode in STEERS):
		return
	if not _presses.has(which) or (event is InputEventJoypadButton and event.button_index in PADS):
		return
	# A button answers when it is let go.
	if (event.is_pressed() and not event.is_echo()) or (event.is_released() and (pointer or event.is_action(&"ui_accept"))):
		_last = _presses[which]
		_last_frame = Engine.get_process_frames()


## The last node in the tree hears an event before all others, so it can keep it from them.
class Catcher extends Node:
	func _init() -> void:
		process_mode = Node.PROCESS_MODE_ALWAYS

	func _input(_event: InputEvent) -> void:
		get_viewport().set_input_as_handled()
		get_parent().remove_child(self)
