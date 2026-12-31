class_name PixoEffects
extends Node2D
## Plays effects made of timed layers: res://effects/<name>.json, one file for each effect. A layer throws painted pieces
## that live, move, grow and fade by themselves, so light, debris and dust each come and go in their own time.
##
##     var fx := PixoEffects.new()
##     world.add_child(fx)            # beside the figures
##     fx.cue.connect(on_cue)         # { "do": "shake", "seconds": 0.2, "strength": 8 }
##     fx.play("blast", target.position)
##
## It runs with the tree, so it stops in a pause and slows down with Engine.time_scale. `pace` slows down only the effects.
## A trail or a fire goes on until its run is stopped: var run := fx.play("bolt", at); run.move(at, angle); run.stop()
##
## Seconds, pixels and degrees: 0 points right, -90 up. [a, b] is anything between. [[when, value], ...] is a curve over a
## piece's life, 0 to 1. Every key is explained in OpenPixo's game-effects skill.

signal cue(what: Dictionary)

## The z_index of the three places. Pieces `among` the figures are children of the same parent, so that y-sorting
## puts whoever is nearer in front of them.
var z := { "ground": -1, "among": 0, "front": 50 }
var folder := "res://effects/"
## How fast effects run beside the game: 0.2 during a hit-stop.
var pace := 1.0

var _live: Array[Dictionary] = []
var _runs: Array[Run] = []
var _cues: Array[Dictionary] = []
var _files := {}
var _pictures := {}
var _planes := {}
var _played := 0


## One effect that was started. Only one with `every` or `follows` has to be moved and stopped.
class Run:
	var effect: Dictionary
	var position: Vector2
	var size: float
	var aim: float
	var time := 0.0
	var stopped := false
	var dice: int
	var throws: Array[int] = []

	func move(to: Vector2, pointing := aim) -> void:
		position = to
		aim = pointing

	## Throws nothing more. What flies already lives on.
	func stop() -> void:
		stopped = true

	func roll() -> float:
		dice = (dice * 48271) % 2147483647
		return float(dice) / 2147483647.0

	func pick(span: Variant, none := 0.0) -> float:
		if span == null:
			return none
		return span[0] + (span[1] - span[0]) * roll() if span is Array else float(span)


## `effect` is the name of a file, or the same data. `aim` is in radians and turns every layer with "aimed".
func play(effect: Variant, at: Vector2, size := 1.0, aim := 0.0, dice := 0) -> Run:
	_played += 1
	var run := Run.new()
	run.effect = effect if effect is Dictionary else read(effect)
	run.position = at
	run.size = size
	run.aim = aim
	run.dice = maxi(1, (maxi(1, dice if dice else _played) * 7919) % 2147483647)
	for layer in run.effect.layers:
		run.throws.append(0)
	_runs.append(run)
	for one: Dictionary in run.effect.get("cues", []):
		_cues.append({ "cue": one, "wait": float(one.get("at", 0)) })
	_throw(run)
	_tell_cues(0.0)
	return run


## Reads an effect before its first use, so that the first blow does not wait for the disk.
func read(name_of_file: String) -> Dictionary:
	if not _files.has(name_of_file):
		_files[name_of_file] = JSON.parse_string(FileAccess.get_file_as_string(folder + name_of_file + ".json"))
		for layer: Dictionary in _files[name_of_file].layers:
			for art: String in _arts(layer):
				_picture(art)
	return _files[name_of_file]


func _process(delta: float) -> void:
	advance(delta)


func advance(seconds: float) -> void:
	var dt := seconds * pace
	_tell_cues(dt)
	for i in range(_live.size() - 1, -1, -1):
		if not _step(_live[i], dt):
			_drop(_live[i])
			_live.remove_at(i)
	for run in _runs:
		run.time += dt
		_throw(run)
	_runs = _runs.filter(_goes_on)


## Takes every effect off the screen at once.
func clear() -> void:
	for one in _live:
		_drop(one)
	_live.clear()
	_runs.clear()
	_cues.clear()


func _exit_tree() -> void:
	clear()


func _goes_on(run: Run) -> bool:
	if run.stopped:
		return false
	for i in run.throws.size():
		var layer: Dictionary = run.effect.layers[i]
		if layer.get("every", 0) or (layer.get("follows", false) and not layer.has("life")) or not run.throws[i]:
			return true
	return false


func _tell_cues(dt: float) -> void:
	var due: Array[Dictionary] = []
	for i in range(_cues.size() - 1, -1, -1):
		_cues[i].wait -= dt
		if _cues[i].wait <= 0:
			due.push_front(_cues[i].cue)
			_cues.remove_at(i)
	for one in due:
		cue.emit(one)


## Starts every layer whose time has come.
func _throw(run: Run) -> void:
	if run.stopped:
		return
	for order in run.throws.size():
		var layer: Dictionary = run.effect.layers[order]
		var every: float = layer.get("every", 0)
		while true:
			var late: float = run.time - float(layer.get("at", 0)) - run.throws[order] * every
			if late < 0 or (run.throws[order] > 0 and every == 0):
				break
			run.throws[order] += 1
			_spawn(run, layer, order, late)


func _spawn(run: Run, layer: Dictionary, order: int, late: float) -> void:
	var count := int(layer.get("count", 1))
	var arts := _arts(layer)
	var flat: float = run.effect.get("flat", 0.5)
	var follows: bool = layer.get("follows", false)
	var aimed: bool = layer.get("aimed", false)
	for i in count:
		var one := { "layer": layer, "run": run }
		one.t = -float(layer.get("over", 0)) * (i + run.roll() * 0.6) / count
		one.life = run.pick(layer.get("life"), INF if follows else 0.3)
		var angle: Variant = layer.get("angle", 0)
		# Spread evenly round the range with some play, so that no piece hides another and none looks ruled.
		var way := deg_to_rad(angle[0] + (angle[1] - angle[0]) * (i + 0.5 + (run.roll() - 0.5) * 0.9) / count if angle is Array else float(angle))
		if aimed:
			way += run.aim
		var direction := Vector2(cos(way), sin(way) * (flat if layer.get("floor", false) else 1.0))
		var from: Array = layer.get("from", [0, 0])
		var beside := Vector2.ZERO
		if layer.has("from"):
			beside.x = run.pick(from[0])
			beside.y = run.pick(from[1])
		var ring := run.pick(layer.get("ring"))
		one.velocity = direction * run.pick(layer.get("speed")) * run.size
		one.up = run.pick(layer.get("up")) * run.size
		one.turn = deg_to_rad(run.pick(layer.get("turn"))) + (run.aim if aimed and not layer.get("face", false) else 0.0)
		one.spin = deg_to_rad(run.pick(layer.get("spin")))
		var wide := run.pick(layer.get("size"), 100.0)
		one.flipped = layer.get("flip", false) and run.roll() < 0.5
		var picture := _picture(arts[(run.throws[order] - 1 + i) % arts.size()])
		if picture == null:
			continue
		one.unit = wide * run.size / picture.get_width()
		one.at = (Vector2.ZERO if follows else run.position) + (beside + direction * ring) * run.size
		one.height = 0.0
		_add(one, picture, order)
		if _step(one, late):
			_live.append(one)
		else:
			_drop(one)


func _add(one: Dictionary, picture: Texture2D, order: int) -> void:
	var layer: Dictionary = one.layer
	var sprite := Sprite2D.new()
	sprite.texture = picture
	sprite.visible = false
	if layer.has("pivot"):
		sprite.offset = (Vector2(0.5, 0.5) - Vector2(layer.pivot[0], layer.pivot[1])) * picture.get_size()
	if layer.get("light", false):
		sprite.material = CanvasItemMaterial.new()
		sprite.material.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD
	one.node = sprite
	var place: String = layer.get("place", "front")
	if place == "among":
		# Stands on the floor with everybody else, so whoever is nearer covers it.
		one.foot = Node2D.new()
		one.foot.z_index = z.among
		get_parent().add_child(one.foot)
		one.foot.add_child(sprite)
	else:
		_plane(place, order).add_child(sprite)


## The layers of a file lie on each other in its order, whichever piece came first.
func _plane(place: String, order: int) -> Node2D:
	var key := "%s %02d" % [place, order]
	if not _planes.has(key):
		var plane := Node2D.new()
		plane.name = key
		plane.z_index = z[place]
		plane.top_level = false
		_planes[key] = plane
		add_child(plane)
		var keys := _planes.keys()
		keys.sort()
		for i in keys.size():
			move_child(_planes[keys[i]], i)
	return _planes[key]


## Moves one piece on. False when its life is over.
func _step(one: Dictionary, seconds: float) -> bool:
	var layer: Dictionary = one.layer
	var run: Run = one.run
	one.t += seconds
	if one.t < 0:
		return true
	var follows: bool = layer.get("follows", false)
	if one.t >= one.life or (run.stopped and follows and one.life == INF) or not is_instance_valid(one.node):
		return false
	# One that begins in the middle of a frame has moved only since then.
	var dt := minf(seconds, one.t)
	var gravity: float = layer.get("gravity", 0) * run.size
	one.velocity *= exp(-float(layer.get("drag", 0)) * dt)
	if layer.has("up"):
		one.up -= gravity * dt
		one.height += one.up * dt
		if one.height < 0:
			var back: float = -one.up * float(layer.get("bounce", 0))
			one.height = 0.0
			one.up = back if back > 30 * run.size else 0.0
			one.velocity *= 0.55
			one.spin *= 0.4
	else:
		one.velocity.y += gravity * dt
	one.at += one.velocity * dt
	one.turn += one.spin * dt
	# One that stays until it is stopped goes through its curves once a second.
	var t: float = fmod(one.t, 1.0) if one.life == INF else one.t / one.life
	var moving: Vector2 = one.velocity - Vector2(0, one.up)
	var speed := moving.length()
	var grow: float = one.unit * _curve(layer.get("grow"), t)
	var spot: Vector2 = one.at + (run.position if follows else Vector2.ZERO)
	var sprite: Sprite2D = one.node
	sprite.visible = true
	if one.has("foot"):
		one.foot.position = spot
		sprite.position = Vector2(0, -one.height)
	else:
		sprite.position = spot - Vector2(0, one.height)
	sprite.rotation = (moving.angle() if layer.get("face", false) and speed > 1 else 0.0) + one.turn
	sprite.scale = Vector2(grow * _curve(layer.get("wide"), t) * (1.0 + speed / run.size * float(layer.get("stretch", 0))) * (-1.0 if one.flipped else 1.0),
		grow * _curve(layer.get("tall"), t) * (float(run.effect.get("flat", 0.5)) if layer.get("lies", false) else 1.0))
	var shade := _colour(layer.get("tint"), t)
	shade.a = _curve(layer.get("fade"), t)
	sprite.modulate = shade
	return true


func _curve(keys: Variant, t: float) -> float:
	if keys == null:
		return 1.0
	if not keys is Array:
		return float(keys)
	for i: int in keys.size():
		if t <= keys[i][0]:
			return keys[i][1] if i == 0 else remap(t, keys[i - 1][0], keys[i][0], keys[i - 1][1], keys[i][1])
	return keys[-1][1]


func _colour(keys: Variant, t: float) -> Color:
	if keys == null:
		return Color.WHITE
	for i: int in keys.size():
		if t <= keys[i][0]:
			return Color(keys[i][1]) if i == 0 else Color(keys[i - 1][1]).lerp(Color(keys[i][1]), inverse_lerp(keys[i - 1][0], keys[i][0], t))
	return Color(keys[-1][1])


func _arts(layer: Dictionary) -> Array:
	return layer.art if layer.art is Array else [layer.art]


func _picture(art: String) -> Texture2D:
	if not _pictures.has(art):
		var file := folder + "art/" + art + ".png"
		if ResourceLoader.exists(file):
			_pictures[art] = load(file)
		elif FileAccess.file_exists(file):
			# Painted a moment ago, and the editor has not imported it yet.
			_pictures[art] = ImageTexture.create_from_image(Image.load_from_file(ProjectSettings.globalize_path(file)))
		else:
			push_warning("The effect part %s is missing" % file)
			_pictures[art] = null
	return _pictures[art]


func _drop(one: Dictionary) -> void:
	for key: String in ["node", "foot"]:
		if one.has(key) and is_instance_valid(one[key]):
			one[key].queue_free()
