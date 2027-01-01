# SPDX-License-Identifier: Apache-2.0
class_name PixoLabels
extends Node2D
## Numbers that say what a hit did. The game tells each hit once, with the health before and after it. Nothing in here
## changes the game, reads the computer's clock or draws lots, so a fight runs the same with the numbers and without them.
##
##     var numbers := PixoLabels.new()
##     world.add_child(numbers)                   # beside the figures
##     numbers.setup(null, func(target): return figures[target].position + Vector2(0, -60) if figures.has(target) else null)
##
##     # once, where the game has accepted a hit and changed the health
##     numbers.push({ "id": blow, "target": "guard", "kind": "normal", "hp_before": before, "hp_after": hp })
##     numbers.reset()                            # for a new round in the same scene
##     numbers.report()                           # for openpixo_state(): "active 1/24 peak 3 dropped 0 moved 0 lost 7 healed 0"
##
## `kind` is "normal", "critical" or "heal". The first argument of `setup` is a Dictionary of settings, or null for
## damage-numbers.json beside this file. The second says where the number of a target stands, such as above its head, in the
## places of the node that this one is a child of. It is asked when a hit is told. Null means that the target is gone, then its
## last place counts.
##
## The numbers add up `delta`, so they stand still in a pause and follow Engine.time_scale. They stand in the world and keep
## their size in the window when the camera zooms.

## The settings that a file leaves out.
const DEFAULTS := {
	"shows": "hp-lost", "mergeMs": 0, "lifetimeMs": 700, "maxVisible": 24, "risePx": 24, "spreadPx": 26, "popMs": 100, "popScale": 1.3,
	"criticalScale": 1.5, "compactFrom": 10000, "reducedMotion": false,
}
## A hit this far outside of the window, as a part of it, still shows its number at the edge. Farther away nobody asks for it.
const BESIDE := 1.0 / 8.0
## Room for the outline at the edge of the window.
const EDGE := 3.0

## Null is the font of the project. Where that has none, it is Godot's own in bold.
var font: Font
var font_size := 24
var outline_size := 10
var colours := { "normal": Color("fff6df"), "critical": Color("ffc145"), "heal": Color("8ff0a4"), "outline": Color("15131f") }
## For a game that counts the time of its fights itself: func() gives its milliseconds.
var clock := Callable()
## The settings in use. `numbers.style.reducedMotion = true` works at once.
var style: Dictionary:
	get:
		return _state.style

var _state := PixoLabelsState.new(DEFAULTS)
var _at := Callable()
var _ms := 0.0
var _moved := 0
## By the key of a number: where it stands, the label that shows it, and whether it had to be moved.
var _shown := {}
## The last place of each target.
var _places := {}
var _free: Array[Label] = []
var _looks := { "normal": LabelSettings.new(), "critical": LabelSettings.new(), "heal": LabelSettings.new() }
var _unlit := CanvasItemMaterial.new()


func _init() -> void:
	z_index = 100
	# After the rest of the game, so that the hits and the camera of this frame are in its picture.
	process_priority = 1000
	# A dark place must not darken them.
	_unlit.light_mode = CanvasItemMaterial.LIGHT_MODE_UNSHADED
	if not ProjectSettings.get_setting("gui/theme/custom", "") and not ProjectSettings.get_setting("gui/theme/custom_font", ""):
		var bold := FontVariation.new()
		bold.variation_embolden = 1.0
		font = bold


func setup(settings: Variant, at: Callable) -> void:
	if settings == null:
		var file := (get_script() as Script).resource_path.get_base_dir().path_join("damage-numbers.json")
		settings = JSON.parse_string(FileAccess.get_file_as_string(file))
		if not settings is Dictionary:
			push_warning("%s cannot be read, so the numbers use their defaults." % file)
			settings = {}
	var full := DEFAULTS.duplicate()
	full.merge(settings as Dictionary, true)
	reset()
	_state = PixoLabelsState.new(full)
	_at = at


## "shown", "merged", "repeated" (told before), "nothing" (it cost nothing) or "unknown" (the hit does not say what the number
## should show).
func push(hit: Dictionary) -> String:
	var told := _state.push(hit, _now())
	if told != "shown" and told != "merged":
		return told
	var target := str(hit.target)
	var place: Variant = _at.call(hit.target)
	if place == null:
		place = _places.get(target)
	if place == null:
		return told
	_places.erase(target)
	_places[target] = Vector2(place)
	if _places.size() > PixoLabelsState.REMEMBERED:
		_places.erase(_places.keys()[0])
	if told == "shown":
		_shown[_state.last.key] = { "at": _places[target], "label": null, "moved": false }
	return told


## For a new round: nothing of the old one is shown, and its hits may come again.
func reset() -> void:
	_state.reset()
	_places.clear()
	_moved = 0
	_keep([])


func report() -> String:
	var told := _state.counts(_now())
	var head := "active %d/%d peak %d dropped %d moved %d" % [told.active, told.most, told.peak, told.dropped, _moved]
	var whole := "%s lost %s healed %s" % [head, PixoLabelsState.tenth(told.lost), PixoLabelsState.tenth(told.healed)]
	# A playtest cuts longer ones off.
	return head if whole.length() > 80 else whole


func _now() -> float:
	return clock.call() if clock.is_valid() else _ms


func _process(delta: float) -> void:
	# A world that goes on in a pause, to hear the key that ends it, does not take the numbers along.
	if get_tree().paused and process_mode == PROCESS_MODE_INHERIT:
		return
	if not _shown.is_empty():
		_draw_numbers(_state.sample(_now()))
	# Only now, so that a hit that is told before the next picture is new in it.
	_ms += delta * 1000.0


func _draw_numbers(frames: Array[Dictionary]) -> void:
	_keep(frames.map(func(frame: Dictionary) -> int: return frame.key))
	for kind: String in _looks:
		var look: LabelSettings = _looks[kind]
		# Written in its own size and not blown up, so that a big number is as sharp as a small one.
		var size: float = style.criticalScale if kind == "critical" else 1.0
		look.font = font
		look.font_size = roundi(font_size * size)
		look.outline_size = roundi(outline_size * size)
		look.font_color = colours[kind]
		look.outline_color = colours.outline
	# Worked out in pixels of the window. Going back from there keeps the numbers upright, however the world is turned.
	var to_window := get_global_transform_with_canvas()
	var back := to_window.affine_inverse()
	var window := get_viewport_rect()
	var view := window.grow(-EDGE)
	for frame in frames:
		var number: Dictionary = _shown.get(frame.key, {})
		if number.is_empty():
			continue
		if number.label == null:
			number.label = _free.pop_front() if _free else _new_label()
		var label: Label = number.label
		label.label_settings = _looks[frame.kind]
		label.text = frame.text
		label.size = label.get_minimum_size()
		var stretch: float = frame.scale * font_size / label.label_settings.font_size
		var box := label.size * stretch
		var at: Vector2 = to_window * number.at
		var foot := at + Vector2(frame.x, frame.y)
		if Rect2(window.position - window.size * BESIDE, window.size * (1 + 2 * BESIDE)).has_point(at):
			var wanted := foot
			var left := view.position.x + box.x / 2
			var right := view.end.x - box.x / 2
			var gap: float = style.spreadPx
			var middle := clampf(at.x, left, right)
			# Beside an edge all of them line up inwards. Only pushed back, they would lie on one another there.
			var inwards := 1 if middle - 2 * gap < left else -1 if middle + 2 * gap > right else 0
			if inwards:
				var turn := roundi(frame.x / gap)
				foot.x = middle + inwards * gap * (2 * turn - 1 if turn > 0 else -2 * turn)
			foot = foot.clamp(Vector2(left, view.position.y + box.y), Vector2(right, view.end.y))
			if not number.moved and foot.distance_to(wanted) > 0.5:
				number.moved = true
				_moved += 1
		label.position = back * (foot - Vector2(box.x / 2, box.y))
		label.rotation = back.get_rotation()
		label.scale = back.get_scale() * stretch
		label.modulate.a = frame.alpha
		label.z_index = 1 if frame.kind == "critical" else 0
		label.show()


func _new_label() -> Label:
	var label := Label.new()
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.focus_mode = Control.FOCUS_NONE
	label.material = _unlit
	add_child(label)
	return label


## Takes back the labels of all other numbers.
func _keep(keys: Array) -> void:
	for key: int in _shown.keys():
		if key in keys:
			continue
		if _shown[key].label:
			_shown[key].label.hide()
			_free.append(_shown[key].label)
		_shown.erase(key)
	while _free and get_child_count() > style.maxVisible:
		_free.pop_back().free()


## What the numbers say and how they stand, apart from every node. It answers like `createCombatLabels` of the web games.
class PixoLabelsState:
	## Hits that are remembered, so that one told twice is not shown twice.
	const REMEMBERED := 512
	const HITS := 32
	## Numbers on one target take turns: in the middle, right, left, further right, further left.
	const PLACES: Array[int] = [0, 1, -1, 2, -2]
	## The part of its life in which a number rises, and the part after which it fades.
	const RISES := 0.6
	const FADES := 2.0 / 3.0
	## What is left of the way up for somebody who wants less motion.
	const CALM := 0.3

	var style: Dictionary
	## The number that came last or grew last.
	var last := {}
	var _live: Array[Dictionary] = []
	var _remembered := {}
	var _made := 0
	var _peak := 0
	var _dropped := 0
	var _lost := 0.0
	var _healed := 0.0

	func _init(given: Dictionary) -> void:
		style = given.duplicate()

	func push(hit: Dictionary, at_ms: float) -> String:
		var amount: Variant = amount_of(hit, style.shows)
		var id := str(hit.id)
		var target := str(hit.target)
		if amount == null or not _known(at_ms):
			return "unknown"
		if _remembered.has(id):
			return "repeated"
		_remembered[id] = true
		if _remembered.size() > REMEMBERED:
			_remembered.erase(_remembered.keys()[0])
		if amount <= 0 or style.maxVisible < 1:
			return "nothing"
		if hit.kind == "heal":
			_healed += amount
		else:
			_lost += amount
		_live = _live.filter(func(label: Dictionary) -> bool: return at_ms - label.at_ms < style.lifetimeMs)

		var open: Array[Dictionary] = _live.filter(func(label: Dictionary) -> bool:
			return label.target == target and label.kind == hit.kind and at_ms >= label.at_ms and at_ms - label.at_ms < style.mergeMs)
		if open:
			last = open[-1]
			last.amount += amount
			last.count += 1
			last.hits.append(id)
			if last.hits.size() > HITS:
				last.hits.pop_front()
			return "merged"
		# The list is in the order they came, so of two from the same moment the one told first is the older.
		while _live.size() >= style.maxVisible:
			var oldest := 0
			for i in _live.size():
				if _live[i].kind != "critical":
					oldest = i
					break
			_live.remove_at(oldest)
			_dropped += 1
		_made += 1
		var free := range(PLACES.size()).filter(func(i: int) -> bool: return not _live.any(func(label: Dictionary) -> bool: return label.target == target and label.place == i))
		last = { "key": _made, "target": target, "kind": hit.kind, "amount": float(amount), "hits": [id], "count": 1, "at_ms": at_ms, "place": free[0] if free else _made % PLACES.size() }
		_live.append(last)
		_peak = maxi(_peak, _live.size())
		return "shown"

	## What stands there at this moment, the oldest first. Asking changes nothing, so asking twice gives the same.
	func sample(now_ms: float) -> Array[Dictionary]:
		var frames: Array[Dictionary] = []
		for label in _live:
			var age: float = now_ms - label.at_ms
			if age < 0 or age >= style.lifetimeMs:
				continue
			var size: float = style.criticalScale if label.kind == "critical" else 1.0
			var popped: float = 1 + (style.popScale - 1) * (1 - _out(age / style.popMs)) if style.popMs > 0 and not style.reducedMotion else 1.0
			frames.append({
				"key": label.key, "target": label.target, "kind": label.kind, "amount": label.amount, "text": ("+" if label.kind == "heal" else "") + format_amount(label.amount, style.compactFrom),
				"hits": label.hits.duplicate(), "count": label.count, "at_ms": label.at_ms, "age_ms": age,
				"x": PLACES[label.place] * float(style.spreadPx),
				"y": 0 - style.risePx * (CALM if style.reducedMotion else 1.0) * _out(age / (style.lifetimeMs * RISES)),
				"scale": size * popped,
				"alpha": minf(1, (1 - age / style.lifetimeMs) / (1 - FADES)),
			})
		return frames

	func reset() -> void:
		_live = []
		_remembered = {}
		last = {}
		_peak = 0
		_dropped = 0
		_lost = 0.0
		_healed = 0.0

	## What was told and shown since the last `reset`.
	func counts(now_ms: float) -> Dictionary:
		return { "active": sample(now_ms).size(), "most": style.maxVisible, "peak": _peak, "dropped": _dropped, "lost": _lost, "healed": _healed }

	## What the number of this hit says, or null when the hit does not tell. More than the target had left is never lost.
	static func amount_of(hit: Dictionary, shows: String) -> Variant:
		if hit.kind == "heal":
			return _less(hit.get("hp_after"), hit.get("hp_before"))
		if shows == "raw":
			return hit.raw if _known(hit.get("raw")) else null
		return _less(hit.get("shield_before"), hit.get("shield_after")) if shows == "shield-lost" else _less(hit.get("hp_before"), hit.get("hp_after"))

	static func format_amount(amount: float, compact_from := 10000.0) -> String:
		if amount < 10:
			return tenth(amount) if roundi(amount * 10) > 0 else "<0.1"
		if roundf(amount) < maxf(1000, compact_from):
			return "%.0f" % roundf(amount)
		for unit: Array in [[1e3, "K"], [1e6, "M"]]:
			if roundf(amount / unit[0] * 10) < 10000:
				return tenth(amount / unit[0]) + unit[1]
		return tenth(amount / 1e9) + "B"

	## At most one digit behind the point, and "7" for 7.0.
	static func tenth(value: float) -> String:
		return ("%.1f" % (roundf(value * 10) / 10)).trim_suffix(".0")

	static func _known(value: Variant) -> bool:
		return (value is int or value is float) and is_finite(value)

	static func _less(before: Variant, after: Variant) -> Variant:
		if _known(before) and _known(after):
			return maxf(0, before) - maxf(0, after)
		return null

	static func _out(part: float) -> float:
		return 1 - pow(1 - clampf(part, 0, 1), 3)
