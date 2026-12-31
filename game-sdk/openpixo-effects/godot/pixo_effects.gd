class_name PixoEffects
extends Node
## Plays effects made of layers in 3D space: <name>.json beside this file, one for each effect. A layer throws pieces that
## fly, turn and fall in depth. What they look like is worked out by one shader: a shape, noise that slides over it, colours
## from dark to bright, and an edge that eats them away. Nothing has to be painted, but a painted picture can be a layer too.
##
## The same player serves 2D and 3D: a Vector2 plays an effect in the picture, a Vector3 in the world.
##
##     var fx := PixoEffects.new()
##     world.add_child(fx)                        # beside the figures
##     fx.cue.connect(on_cue)                     # { "do": "shake", "seconds": 0.2, "strength": 8 }
##     fx.play("blast", target.position)          # 2D: size and radians may follow
##     fx.play("blast", enemy.global_position, 1.0, Vector3.FORWARD)    # 3D: size and a direction may follow
##
## A trail or a fire goes on until its run is stopped: var run := fx.play("bolt", at, 1.0, aim); run.move(at); run.stop()
## It runs with the tree, so it stops in a pause and slows down with Engine.time_scale. `pace` slows down only the effects.
##
## In 2D the places are those of the node this one is a child of. Pieces among the figures lie there too, in two halves just
## above and just below the spot of the effect. Turn on "Y Sort Enabled" of that node, and whoever stands on the spot
## stands between them. In 3D the places are those of the world, and the camera is the one the picture is taken with.
##
## In an effect x points right (forward, with "aimed"), y up and z to the viewer. Sizes are for a figure 100 tall. Seconds and
## degrees. Every key is explained in OpenPixo's game-effects skill. pixo_effects_noise.png has to lie beside this file.

signal cue(what: Dictionary)

## In 2D the z_index of the three places. `among` may also be a Callable that takes the height of the foot, for a game that
## sorts its figures by z_index: func(foot): return int(foot)
var z := { "ground": -1, "among": 0, "front": 50 }
## In 3D how tall a figure is in this world.
var figure := 1.8
## Where the effects are. Painted parts are in its folder "art".
var folder: String = (get_script() as Script).resource_path.get_base_dir().path_join("")
## How fast effects run beside the game: 0.2 during a hit-stop.
var pace := 1.0

enum { CARD, FLOOR, WALL, DOME, ARC, BEAM, TRAIL, CHUNK }
enum { GROUND, AMONG, FRONT }
const MESHES := ["card", "floor", "wall", "dome", "arc", "beam", "trail", "chunk"]
const PLACES := ["ground", "among", "front"]
## `form` holds `points` and `thin`.
const LOOKS := {
	"soft": { "id": 0, "form": [2, 0], "light": 1, "edge": 1 },
	"ring": { "id": 1, "form": [0, 0.026], "light": 0.4, "edge": 0.5, "mix": 0.8, "mesh": "floor", "polar": true, "scale": [2, 1], "pan": [0, -0.3], "kind": "streak", "warp": 0.05 },
	"star": { "id": 2, "form": [4, 0.05], "light": 1, "edge": 0.5 },
	"rays": { "id": 3, "form": [9, 0.5], "light": 0.8, "edge": 0.4 },
	"streak": { "id": 4, "form": [0, 0], "light": 0.6, "edge": 0.5 },
	"puff": { "id": 5, "form": [0, 0], "light": 0, "edge": 0.75, "mix": 1, "scale": [0.55, 0.55], "pan": [0, -0.05], "warp": 0.1 },
	"flame": { "id": 6, "form": [0, 0], "light": 0.45, "edge": 0.3, "mix": 1, "scale": [1.35, 0.7], "pan": [0, -0.8], "warp": 0.16 },
	"cracks": { "id": 7, "form": [0, 0.16], "light": 0.75, "edge": 0.3, "mix": 1, "mesh": "floor", "kind": "cell", "warp": 0.1 },
	"slash": { "id": 8, "form": [0, 0], "light": 0.35, "edge": 0.3, "mix": 1, "mesh": "arc", "scale": [1, 0.35], "pan": [0, -0.5], "kind": "streak", "warp": 0.05 },
	"bolt": { "id": 9, "form": [0, 0.03], "light": 1, "edge": 0.4, "mesh": "beam" },
	"seal": { "id": 10, "form": [6, 0.012], "light": 1, "edge": 0.6, "mix": 0.25, "mesh": "floor" },
	"curtain": { "id": 11, "form": [0, 0], "light": 1, "edge": 0.8, "mix": 0.9, "mesh": "wall", "scale": [2, 0.25], "pan": [0.06, -0.12], "kind": "streak", "warp": 0.05 },
	"solid": { "id": 12, "form": [0, 0], "light": 0, "edge": 0.02, "mesh": "chunk" },
	"mote": { "id": 13, "form": [0, 0], "light": 1, "edge": 0.7 },
	"plus": { "id": 14, "form": [0, 0], "light": 1, "edge": 0.2 },
	"petal": { "id": 15, "form": [0, 0.5], "light": 0, "edge": 0.1 },
	"art": { "id": 16, "form": [0, 0], "light": 0, "edge": 0.15 },
	"wake": { "id": 18, "form": [0, 0], "light": 0.45, "edge": 0.35, "mix": 1, "mesh": "trail", "scale": [1, 0.35], "pan": [0, -1.1], "kind": "streak", "warp": 0.06 },
	"shell": { "id": 17, "form": [0, 2], "light": 1, "edge": 0.7, "mix": 0.5, "mesh": "dome", "scale": [2, 1], "pan": [0.05, -0.2], "warp": 0.06 },
}
## Colours from dark to bright that every effect can name.
const COLOURS := {
	"fire": ["1c0502", "8f1c06", "f2600c", "ffbe45", "fff3cf"], "ember": ["2a0702", "7d1404", "d4400a", "ff8a24", "ffd98a"], "blaze": ["17110f", "3a201c", "c23c0c", "ff9c2c", "fff0c0"],
	"gold": ["2b1402", "8a4a08", "e09a1c", "ffd766", "fffbe2"], "holy": ["2a1c06", "a0701c", "f2c654", "fff0b0", "ffffff"], "ice": ["04142c", "0f4f8c", "3aa6e8", "a4e8ff", "f4feff"],
	"water": ["03192e", "0b4a78", "2090c4", "86dcee", "f0ffff"], "arcane": ["12052e", "4a169a", "9a45f0", "d9a0ff", "fbf0ff"], "poison": ["07180a", "1c5a18", "58b424", "b8ee4a", "f6ffd0"],
	"heal": ["04200f", "0f6a3a", "34c46a", "a4f5a0", "f8ffe6"], "blood": ["14020a", "4a0614", "9c1020", "d83a34", "ff9a80"], "shadow": ["050309", "140a22", "32194e", "6a3a92", "b88ae0"],
	"smoke": ["17141a", "2e2930", "544c54", "857a7e", "bdb2b0"], "dust": ["3a2c20", "6a523a", "9c8058", "c8ae82", "eadbb8"], "stone": ["1c1c26", "3c3c4a", "666676", "9898a6", "cdcdd4"],
	"dark": ["000000", "000000", "000000", "000000", "000000"], "white": ["101216", "5a6068", "b4bcc4", "eef2f6", "ffffff"],
}

## Around a wall or dome, and along an arc or beam.
const AROUND := 40
const ALONG := 36
const HEAP: Array[Vector3] = [Vector3(1, 0.1, 0), Vector3(-1, -0.1, 0.1), Vector3(0.1, 0, 1), Vector3(0, 0.1, -1), Vector3(0.1, 1, 0), Vector3(0, -1, 0.1)]
const SIDES := [[0, 4, 2], [2, 4, 1], [1, 4, 3], [3, 4, 0], [2, 5, 0], [1, 5, 2], [3, 5, 1], [0, 5, 3]]
## How far the halves of an effect lie from its spot, so that y-sorting puts a figure between them.
const APART := 0.05

static var _shaders := {}
static var _noise: Texture2D

var _runs: Array[Run] = []
var _cues: Array[Dictionary] = []
var _files := {}
var _pictures := {}
var _played := 0
var _views := {}
var _world := View.new()
var _ground: Pile
var _front: Pile
## Two for each effect in the picture, one for each in the world. They are used again by the next effect.
var _halves: Array[Pile] = []
var _worlds: Array[Pile] = []
var _halves_taken := 0
var _worlds_taken := 0


## One layer of a file, made ready once, because its pieces ask for it in every frame.
class Layer:
	var raw: Dictionary
	var made: Dictionary
	var order: int
	var mesh: int
	var place: int
	var at: float
	var every: float
	var arts: Array
	var follows: bool
	var aimed: bool
	var face: bool
	var stretch: float
	var drag: float
	var gravity: float
	var stir: float
	var pull: float
	var swirl: float
	var bounces: bool
	var bounce: float
	var flare: float
	var sweep: float
	var band: float
	var grow: PackedFloat64Array
	var wide: PackedFloat64Array
	var tall: PackedFloat64Array
	var fade: PackedFloat64Array
	var erode: PackedFloat64Array
	var heat: PackedFloat64Array
	var open: PackedFloat64Array

	func _init(from: Dictionary, number: int) -> void:
		raw = from
		order = number
		made = LOOKS.get(raw.look, LOOKS.soft)
		mesh = MESHES.find(raw.get("mesh", made.get("mesh", "card")))
		place = PLACES.find(raw.get("place", "ground" if mesh == FLOOR else "among"))
		at = raw.get("at", 0)
		every = raw.get("every", 0)
		var art: Variant = raw.get("art", "")
		arts = art if art is Array else [art]
		follows = raw.get("follows", false)
		aimed = raw.get("aimed", false)
		face = raw.get("face", false)
		stretch = raw.get("stretch", 0)
		drag = raw.get("drag", 0)
		gravity = raw.get("gravity", 0)
		stir = raw.get("stir", 0)
		pull = raw.get("pull", 0)
		swirl = deg_to_rad(raw.get("swirl", 0))
		bounces = raw.has("bounce")
		bounce = raw.get("bounce", 0)
		flare = raw.get("flare", 1)
		sweep = deg_to_rad(raw.get("sweep", 160))
		band = raw.get("band", 0.45)
		grow = _keys("grow")
		wide = _keys("wide")
		tall = _keys("tall")
		fade = _keys("fade")
		erode = _keys("erode")
		heat = _keys("heat")
		open = _keys("open")

	## A curve as when, value, when, value ...
	func _keys(key: String) -> PackedFloat64Array:
		var given: Variant = raw.get(key)
		var keys := PackedFloat64Array()
		if given is Array:
			for one: Array in given:
				keys.append(one[0])
				keys.append(one[1])
		elif given != null:
			keys.append(0)
			keys.append(given)
		return keys

	func is_endless() -> bool:
		return every > 0 or (follows and not raw.has("life"))


## One file, ready to play.
class Effect:
	var flat: float
	var style: Dictionary
	var colours: Dictionary
	var cues: Array
	var layers: Array[Layer] = []
	## What draws a layer, for its art and for 2D or 3D.
	var skins := {}

	func _init(raw: Dictionary) -> void:
		flat = raw.get("flat", 0.5)
		style = raw.get("style", {})
		colours = COLOURS.merged(raw.get("colours", {}), true)
		cues = raw.get("cues", [])
		for layer: Dictionary in raw.layers:
			layers.append(Layer.new(layer, layers.size()))


## How the game looks at the effect. `right` and `up` lie in the picture, `back` points to the viewer.
class View:
	var right := Vector3.RIGHT
	var up := Vector3.UP
	var back := Vector3.BACK
	## Takes a place in the effect to one in the game.
	var lay := Basis.IDENTITY
	var flat := false


## One thing that flies.
class Piece:
	var t: float
	var life: float
	var at: Vector3
	var go: Vector3
	var turn: float
	var spin: float
	var tilt: float
	var lean: float
	var size: float
	var high: float
	var luck: float
	var flip: float
	var axis: Vector3
	var home: Vector3
	var way: Vector3
	var skin: ShaderMaterial


## One effect that was started. Only one with "every" or "follows" has to be moved and stopped.
class Run:
	var effect: Effect
	var size: float
	var spot: Vector3
	## In the world, not in the picture.
	var deep: bool
	## Forward and sideways for what is "aimed".
	var ahead := Vector3.RIGHT
	var side := Vector3.BACK
	var time := 0.0
	var stopped := false
	var dice: int
	var colours: Dictionary
	var skins: Dictionary
	var path := PackedVector3Array()
	## How often each layer has thrown, and what of it is flying.
	var throws := PackedInt32Array()
	var flying: Array[Array] = []
	var _behind: Pile
	var _before: Pile

	## Radians on the screen in 2D, a direction in 3D.
	func aim(to: Variant) -> void:
		if to is Vector3:
			ahead = to.normalized()
		elif effect.flat < 0.3:
			# Seen from the side it points up and down in the picture. Otherwise it points along the floor.
			ahead = Vector3(cos(to), -sin(to), 0)
		else:
			ahead = Vector3(cos(to), 0, sin(to) / effect.flat).normalized()
		side = Vector3.BACK if absf(ahead.y) > 0.95 else ahead.cross(Vector3.UP).normalized()

	func move(to: Variant, pointing: Variant = null) -> void:
		spot = to if deep else Vector3(to.x, to.y, 0)
		if pointing != null:
			aim(pointing)

	## Throws nothing more. What flies already lives on.
	func stop() -> void:
		stopped = true

	func roll() -> float:
		dice = (dice * 48271) % 2147483647
		return dice / 2147483647.0

	func pick(span: Variant, none := 0.0) -> float:
		if span == null:
			return none
		return span[0] + (span[1] - span[0]) * roll() if span is Array else float(span)

	func pick_three(spans: Variant) -> Vector3:
		if spans == null:
			return Vector3.ZERO
		var x := pick(spans[0])
		var y := pick(spans[1])
		return Vector3(x, y, pick(spans[2]))


## The triangles of one layer: one mesh in the scene, filled again in every frame.
class Sheet:
	const FORMAT := Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT | Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT
	static var _card_uvs := PackedVector2Array()
	static var _card_corners := PackedInt32Array()

	var node: Node
	var mesh := ArrayMesh.new()
	var skin: ShaderMaterial
	var order: int
	var origin: Vector3
	var points: PackedVector3Array
	var uvs: PackedVector2Array
	## Life, seed, strength and how much is eaten.
	var life: PackedColorArray
	## Heat, light on it, width beside height, and age.
	var body: PackedColorArray
	## How clear of the floor. Only for cards and arcs in 3D.
	var clear: PackedVector2Array
	var corners: PackedInt32Array

	func _init(home: Node, deep: bool) -> void:
		if deep:
			var solid := MeshInstance3D.new()
			solid.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			solid.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
			solid.sorting_use_aabb_center = false
			node = solid
		else:
			node = MeshInstance2D.new()
		node.physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
		node.mesh = mesh
		home.add_child(node)

	func begin(with: ShaderMaterial, layer: Layer, from: Vector3, near: float) -> void:
		order = layer.order
		origin = from
		points = PackedVector3Array()
		uvs = PackedVector2Array()
		life = PackedColorArray()
		body = PackedColorArray()
		clear = PackedVector2Array()
		corners = PackedInt32Array()
		if node is MeshInstance3D:
			node.position = from
			# Godot sorts by this: the layers of one effect in their order, each a little nearer to the viewer than the one before.
			node.sorting_offset = near
		if skin != with:
			skin = with
			if node is MeshInstance3D:
				node.material_override = with
			else:
				node.material = with

	## Life and body for this many corners alike.
	func colour(count: int, a: Color, b: Color) -> void:
		var same := PackedColorArray()
		same.resize(count)
		same.fill(a)
		life.append_array(same)
		same.fill(b)
		body.append_array(same)

	func finish() -> void:
		var count := points.size()
		mesh.clear_surfaces()
		node.visible = count > 0
		if count == 0:
			return
		if uvs.is_empty():
			_cards(count >> 2)
		var arrays := []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = points
		arrays[Mesh.ARRAY_TEX_UV] = uvs
		arrays[Mesh.ARRAY_INDEX] = corners
		arrays[Mesh.ARRAY_CUSTOM0] = life.to_byte_array().to_float32_array()
		arrays[Mesh.ARRAY_CUSTOM1] = body.to_byte_array().to_float32_array()
		if node is MeshInstance3D:
			if clear.is_empty():
				clear.resize(count)
				clear.fill(Vector2.ONE)
			arrays[Mesh.ARRAY_TEX_UV2] = clear
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, FORMAT)

	## Cards are all cut alike, so this is worked out only once.
	func _cards(count: int) -> void:
		for i in range(_card_uvs.size() >> 2, count):
			_card_uvs.append_array([Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)])
			_card_corners.append_array([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3])
		uvs = _card_uvs.slice(0, count * 4)
		corners = _card_corners.slice(0, count * 6)


## The sheets that lie on each other in one place, in the order of their layers.
class Pile:
	var node: Node
	var deep: bool
	var origin := Vector3.ZERO
	var sheets: Array[Sheet] = []
	var used := 0
	var found := {}

	func _init(home: Node, in_world: bool) -> void:
		node = home
		deep = in_world

	func begin(at := Vector3.ZERO) -> void:
		origin = at
		used = 0
		found.clear()

	func sheet(skin: ShaderMaterial, layer: Layer, near: float) -> Sheet:
		var one: Sheet = found.get(skin)
		if one == null:
			if used == sheets.size():
				sheets.append(Sheet.new(node, deep))
			one = sheets[used]
			used += 1
			found[skin] = one
			one.begin(skin, layer, origin, near)
		return one

	func finish() -> void:
		for i in sheets.size():
			if i < used:
				sheets[i].finish()
			else:
				sheets[i].node.visible = false


func _init() -> void:
	# After the game has moved its things, so that what follows them does not lag behind.
	process_priority = 1000


func _enter_tree() -> void:
	# Drawn once without showing anything, so that the first blow of the game does not wait for the shader.
	var deep := get_parent() is Node3D
	var nothing := Layer.new({ "look": "soft" }, 0)
	var sheet := Sheet.new(self, deep)
	sheet.begin(_paint(nothing, "", COLOURS, {}, deep), nothing, Vector3.ZERO, 0.0)
	sheet.points = PackedVector3Array([Vector3.ZERO, Vector3.RIGHT, Vector3.ONE, Vector3.UP])
	sheet.colour(4, Color(0, 0, 0, 0), Color(0, 0, 0, 0))
	sheet.finish()
	if deep:
		(sheet.node as MeshInstance3D).custom_aabb = AABB(Vector3.ONE * -1e5, Vector3.ONE * 2e5)
	else:
		RenderingServer.canvas_item_set_custom_rect((sheet.node as MeshInstance2D).get_canvas_item(), true, Rect2(-1e6, -1e6, 2e6, 2e6))
	RenderingServer.frame_post_draw.connect(sheet.node.queue_free, CONNECT_ONE_SHOT)


## `effect` is the name of a file, or the same data. `aim` turns every layer with "aimed": in 2D radians on the screen, in 3D
## a direction in the world. The same `dice` throws the same pieces again. `colours` are others than the effect's own, by the
## same names.
func play(effect: Variant, at: Variant, size := 1.0, aim: Variant = null, dice := 0, colours := {}) -> Run:
	var run := Run.new()
	run.effect = read(effect)
	run.deep = at is Vector3
	run.size = size * figure / 100.0 if run.deep else size
	run.colours = run.effect.colours.merged(colours, true) if colours else run.effect.colours
	run.skins = {} if colours else run.effect.skins
	run.move(at, aim)
	if dice == 0:
		_played += 1
		dice = _played
	run.dice = maxi(1, maxi(1, dice) * 7919 % 2147483647)
	run.throws.resize(run.effect.layers.size())
	for layer in run.effect.layers:
		run.flying.append([])
	_runs.append(run)
	for one: Dictionary in run.effect.cues:
		_cues.append({ "cue": one, "wait": float(one.get("at", 0)) })
	_throw(run)
	_tell(0.0)
	return run


## Reads an effect before its first use, so that the first blow does not wait for the disk.
func read(effect: Variant) -> Effect:
	if not _files.has(effect):
		var raw: Variant = effect
		if not effect is Dictionary:
			var file: String = folder.path_join(effect + ".json")
			raw = JSON.parse_string(FileAccess.get_file_as_string(file)) if FileAccess.file_exists(file) else null
			if not raw is Dictionary:
				push_error("The effect \"%s\" is not at %s, or is no JSON" % [effect, file])
				raw = { "layers": [] }
		_files[effect] = Effect.new(raw)
		for layer: Layer in _files[effect].layers:
			for art: String in layer.arts:
				_picture(art)
	return _files[effect]


## Pieces on the screen or still to come, and effects that go on until they are stopped.
func busy() -> bool:
	return not (_runs.is_empty() and _cues.is_empty())


## Takes every effect off the screen at once.
func clear() -> void:
	_runs.clear()
	_cues.clear()
	_show()


func _process(delta: float) -> void:
	advance(delta)
	_show()


func _exit_tree() -> void:
	_runs.clear()
	_cues.clear()
	if _ground:
		_halves.append_array([_ground, _front])
	for pile in _halves:
		if is_instance_valid(pile.node):
			pile.node.queue_free()
	for pile in _worlds:
		for sheet in pile.sheets:
			sheet.node.queue_free()
	_halves.clear()
	_worlds.clear()
	_ground = null
	_front = null


func advance(seconds: float) -> void:
	var dt := seconds * pace
	_tell(dt)
	for run in _runs:
		for order in run.flying.size():
			var layer := run.effect.layers[order]
			var pieces := run.flying[order]
			for i in range(pieces.size() - 1, -1, -1):
				if not _step(pieces[i], layer, run, dt):
					pieces.remove_at(i)
	for run in _runs:
		run.time += dt
		if dt > 0 and not run.stopped:
			run.path.append(run.spot)
		if run.path.size() > 90:
			run.path.remove_at(0)
		_throw(run)
	for i in range(_runs.size() - 1, -1, -1):
		if not _goes_on(_runs[i]):
			_runs.remove_at(i)


func _goes_on(run: Run) -> bool:
	for order in run.flying.size():
		if run.flying[order]:
			return true
		if not run.stopped and (not run.throws[order] or run.effect.layers[order].is_endless()):
			return true
	return false


func _tell(dt: float) -> void:
	var due: Array[Dictionary] = []
	for one in _cues:
		one.wait -= dt
		if one.wait <= 0:
			due.append(one.cue)
	if due:
		_cues = _cues.filter(func(one: Dictionary) -> bool: return one.wait > 0)
		for one in due:
			cue.emit(one)


## Starts every layer whose time has come.
func _throw(run: Run) -> void:
	if run.stopped:
		return
	for layer in run.effect.layers:
		while true:
			var thrown := run.throws[layer.order]
			var late := run.time - layer.at - thrown * layer.every
			if late < 0 or (thrown > 0 and layer.every == 0):
				break
			run.throws[layer.order] = thrown + 1
			_spawn(run, layer, thrown, late)


## The order in which it rolls the dice is that of the web player.
func _spawn(run: Run, layer: Layer, thrown: int, late: float) -> void:
	var raw := layer.raw
	var count := int(raw.get("count", 1))
	for i in count:
		var one := Piece.new()
		one.t = -float(raw.get("over", 0)) * (i + run.roll() * 0.6) / count
		one.life = run.pick(raw.get("life"), INF if layer.follows else 0.4)
		# Spread evenly round the range with some play, so that no piece hides another and none looks ruled.
		var angle: Variant = raw.get("angle", 0)
		var yaw := deg_to_rad(angle[0] + (angle[1] - angle[0]) * (i + 0.5 + (run.roll() - 0.5) * 0.9) / count if angle is Array else float(angle))
		var rise := deg_to_rad(run.pick(raw.get("rise")))
		var way := Vector3(cos(yaw) * cos(rise), sin(rise), sin(yaw) * cos(rise))
		var from := run.pick_three(raw.get("from"))
		from += way * run.pick(raw.get("ring"))
		var go := way * run.pick(raw.get("speed"))
		one.at = _turned(run, from) if layer.aimed else from
		one.go = _turned(run, go) if layer.aimed else go
		one.way = _turned(run, way) if layer.aimed else way
		one.turn = deg_to_rad(run.pick(raw.get("turn")))
		one.spin = deg_to_rad(run.pick(raw.get("spin")))
		one.tilt = deg_to_rad(run.pick(raw.get("tilt")))
		one.lean = deg_to_rad(run.pick(raw.get("lean")))
		one.size = run.pick(raw.get("size"), 100.0)
		one.high = run.pick(raw.get("high"), 100.0)
		one.luck = run.roll()
		one.flip = -1.0 if raw.get("flip", false) and run.roll() < 0.5 else 1.0
		var x := run.roll() - 0.5
		var y := run.roll() - 0.5
		one.axis = Vector3(x, y, run.roll() - 0.5).normalized()
		# What stays behind is left where the effect is now.
		one.home = run.spot
		one.skin = _skin(run, layer, layer.arts[(thrown + i) % layer.arts.size()])
		if _step(one, layer, run, late):
			run.flying[layer.order].append(one)


func _turned(run: Run, v: Vector3) -> Vector3:
	return Vector3(0, v.y, 0) + run.ahead * v.x + run.side * v.z


## Moves one piece on. False when its life is over.
func _step(one: Piece, layer: Layer, run: Run, seconds: float) -> bool:
	one.t += seconds
	if one.t < 0:
		return true
	if one.t >= one.life or (run.stopped and layer.follows and one.life == INF):
		return false
	# One that begins in the middle of a frame has moved only since then.
	var dt := minf(seconds, one.t)
	var at := one.at
	var go := one.go
	if layer.drag:
		go *= exp(-layer.drag * dt)
	go.y -= layer.gravity * dt
	if layer.stir:
		var s := one.luck * 50
		var push := layer.stir * dt
		go += Vector3(sin(at.y * 0.045 + one.t * 5 + s) * push, sin(at.z * 0.05 + one.t * 4 + s * 1.7) * 0.6 * push, sin(at.x * 0.045 + one.t * 6 + s * 2.3) * push)
	if layer.pull:
		at = at.move_toward(Vector3.ZERO, layer.pull * dt)
	at += go * dt
	if layer.swirl:
		var c := cos(layer.swirl * dt)
		var s := sin(layer.swirl * dt)
		at = Vector3(at.x * c - at.z * s, at.y, at.x * s + at.z * c)
		go = Vector3(go.x * c - go.z * s, go.y, go.x * s + go.z * c)
	if layer.bounces and at.y < 0:
		var back := -go.y * layer.bounce
		at.y = 0
		go = Vector3(go.x * 0.6, back if back > 25 else 0.0, go.z * 0.6)
		one.spin *= 0.5
	one.at = at
	one.go = go
	one.turn += one.spin * dt
	return true


## The value of a curve at `t`.
static func _along(keys: PackedFloat64Array, t: float, none := 1.0) -> float:
	if keys.is_empty():
		return none
	if t <= keys[0]:
		return keys[1]
	for i in range(2, keys.size(), 2):
		if t <= keys[i]:
			return keys[i - 1] + (keys[i + 1] - keys[i - 1]) * (t - keys[i - 2]) / (keys[i] - keys[i - 2])
	return keys[-1]


## Puts the triangles of everything where they are seen.
func _show() -> void:
	if _runs.is_empty() and not _halves_taken and not _worlds_taken:
		return
	var camera := get_viewport().get_camera_3d() if is_inside_tree() else null
	if camera:
		var seen := camera.get_camera_transform().basis.orthonormalized()
		_world.right = seen.x
		_world.up = seen.y
		_world.back = seen.z
	_halves_taken = 0
	_worlds_taken = 0
	var most := 0
	for run in _runs:
		most = maxi(most, run.flying.size())
		if run.deep:
			run._behind = _in_world(run.spot)
			run._before = run._behind
		else:
			run._behind = _half(run.spot, -APART)
			run._before = _half(run.spot, APART)
	if _ground:
		_ground.begin()
		_front.begin()
	# Layer by layer, so that a cloud of dust of one effect does not cover the light of the next.
	for order in most:
		for run in _runs:
			if order < run.flying.size() and run.flying[order]:
				_lay(run, run.effect.layers[order], _world if run.deep else _view(run.effect.flat))
	if _ground:
		_ground.finish()
		_front.finish()
	for i in _halves.size():
		if i >= _halves_taken:
			_halves[i].begin()
		_halves[i].finish()
	for i in _worlds.size():
		if i >= _worlds_taken:
			_worlds[i].begin()
		_worlds[i].finish()


## A 2D game: the floor squashed to `flat`, what stands on it nearly at full height.
func _view(flat: float) -> View:
	if not _views.has(flat):
		var view := View.new()
		var rise := sqrt(1 - flat * flat * 0.8)
		var k := rise * rise + flat * flat
		view.up = Vector3(0, rise / k, -flat / k)
		view.back = Vector3(0, flat, rise).normalized()
		view.lay = Basis(Vector3(1, 0, 0), Vector3(0, -rise, 0), Vector3(0, flat, 0))
		view.flat = true
		_views[flat] = view
	return _views[flat]


## Lies beside the figures, where a game that goes through its own children does not meet it.
func _plane(depth: int) -> Pile:
	var node := Node2D.new()
	node.physics_interpolation_mode = Node.PHYSICS_INTERPOLATION_MODE_OFF
	node.z_index = depth
	get_parent().add_child(node, false, Node.INTERNAL_MODE_BACK)
	return Pile.new(node, false)


func _half(spot: Vector3, off: float) -> Pile:
	if not _ground:
		_ground = _plane(z.ground)
		_front = _plane(z.front)
	if _halves_taken == _halves.size():
		_halves.append(_plane(0))
	var pile := _halves[_halves_taken]
	_halves_taken += 1
	pile.begin(Vector3(spot.x, spot.y + off, 0))
	pile.node.position = Vector2(spot.x, spot.y + off)
	# Sorted by z_index, the two halves lie around that of the figure.
	pile.node.z_index = z.among.call(spot.y) + int(signf(off)) if z.among is Callable else z.among
	return pile


func _in_world(spot: Vector3) -> Pile:
	if _worlds_taken == _worlds.size():
		_worlds.append(Pile.new(self, true))
	var pile := _worlds[_worlds_taken]
	_worlds_taken += 1
	pile.begin(spot)
	return pile


func _sheet(run: Run, layer: Layer, one: Piece, behind: bool) -> Sheet:
	var pile := run._before
	if not run.deep:
		if layer.place == GROUND:
			pile = _ground
		elif layer.place == FRONT:
			pile = _front
		elif behind:
			pile = run._behind
	return pile.sheet(one.skin, layer, (layer.place * 100 + layer.order) * 0.02 * run.size)


## Everything one layer of one effect shows now.
func _lay(run: Run, layer: Layer, view: View) -> void:
	var size := run.size
	var lay := view.lay
	for one: Piece in run.flying[layer.order]:
		if one.t < 0:
			continue
		# One that stays until it is stopped goes through its curves once a second.
		var t := fmod(one.t, 1.0) if one.life == INF else one.t / one.life
		var grow := _along(layer.grow, t)
		var base := one.size * grow
		var w := base * _along(layer.wide, t)
		var k := _along(layer.tall, t)
		var life := Color(t, one.luck, _along(layer.fade, t), _along(layer.erode, t, 0.0))
		var body := Color(_along(layer.heat, t), 1, 1, one.t)
		var home := run.spot if layer.follows else one.home
		var at := one.at
		# In 3D what is in front comes half a figure nearer, out of the one that was hit. A wall still hides it.
		if layer.place == FRONT and not view.flat:
			at += view.back * 55
		var mid := home + lay * at * size
		if layer.mesh == CARD:
			# Where it flies in the picture.
			var fly := _seen(view, one.go)
			var speed := fly.length()
			var turn := one.turn
			if layer.face:
				var to := fly if speed > 1 else _seen(view, run.ahead) if layer.aimed else Vector2.RIGHT
				turn += atan2(to.y, to.x)
			var c := cos(turn)
			var s := sin(turn)
			var hw := w / 2 * (1 + speed * layer.stretch) * one.flip
			var hh := base / 2 * k
			var x := (view.right * c + view.up * s) * hw
			var y := (view.up * c - view.right * s) * hh
			body.b = absf(hw / hh) if hh else absf(hw)
			var sheet := _sheet(run, layer, one, at.z < 0)
			mid -= sheet.origin
			var a := lay * x * size
			var b := lay * y * size
			var points := sheet.points
			points.append(mid - a - b)
			points.append(mid + a - b)
			points.append(mid + a + b)
			points.append(mid - a + b)
			sheet.colour(4, life, body)
			if not view.flat:
				# In 3D a card would cut a hard line into the floor. It fades out above it instead, large ones over more height.
				var over := 1 / minf(one.size * 0.25, maxf(14, one.size * 0.06))
				sheet.clear.append(Vector2((at.y - x.y - y.y) * over, 0))
				sheet.clear.append(Vector2((at.y + x.y - y.y) * over, 0))
				sheet.clear.append(Vector2((at.y + x.y + y.y) * over, 0))
				sheet.clear.append(Vector2((at.y - x.y + y.y) * over, 0))
			continue
		if layer.mesh == TRAIL:
			_ribbon(run, layer, one, view, _wake(run, one.high * size), w, life, body)
			continue
		if layer.mesh == BEAM:
			var line := PackedVector3Array()
			var long := lay * one.way * (one.high * grow * k * size)
			for i in 13:
				line.append(mid + long * i / 12)
			_ribbon(run, layer, one, view, line, w, life, body)
			continue
		if layer.mesh == CHUNK:
			_stone(run, layer, one, view, mid, w / 2, k, life, body)
			continue
		# The rest has a front, a side and an up of its own. `lean` lifts its front, then `tilt` rolls it over that.
		var ahead := run.ahead if layer.aimed else Vector3.RIGHT
		var side := run.side if layer.aimed else Vector3.BACK
		var up := side.cross(ahead).normalized()
		var front := ahead * cos(one.turn) + side * sin(one.turn)
		side = side * cos(one.turn) - ahead * sin(one.turn)
		if one.lean:
			var level := front
			front = front * cos(one.lean) + up * sin(one.lean)
			up = up * cos(one.lean) - level * sin(one.lean)
		if one.tilt:
			var old := side
			side = side * cos(one.tilt) + up * sin(one.tilt)
			up = up * cos(one.tilt) - old * sin(one.tilt)
		var radius := w / 2
		if layer.mesh == FLOOR:
			# In strips, so that its far half can lie behind a figure when it is tilted.
			var a := lay * front * (radius * size)
			var b := lay * side * (radius * k * one.flip * size)
			for half in 2:
				var sheet := _sheet(run, layer, one, half == 0)
				var m := mid - sheet.origin
				var first := sheet.points.size()
				var from := b * (half - 1)
				var to := b * half
				sheet.points.append_array([m - a + from, m + a + from, m + a + to, m - a + to])
				sheet.uvs.append_array([Vector2(-1, half - 1), Vector2(1, half - 1), Vector2(1, half), Vector2(-1, half)])
				sheet.corners.append_array([first, first + 1, first + 2, first, first + 2, first + 3])
				sheet.colour(4, life, body)
		elif layer.mesh == ARC:
			var open := clampf(_along(layer.open, t), 0.001, 1.0)
			var inner := 1 - layer.band
			body.b = layer.sweep / (1 - inner)
			var points := PackedVector3Array()
			var uvs := PackedVector2Array()
			var behind := PackedByteArray()
			# An arc that leans into the floor fades out above it, as cards do.
			var clear_of := PackedVector2Array()
			var over := 1 / minf(20, at.y) if at.y > 1 else 0.0
			for i in ALONG + 1:
				var u := i / float(ALONG) * open
				var q := (u - 0.5) * layer.sweep * one.flip
				if not view.flat:
					var rise := (front.y * cos(q) + side.y * sin(q)) * radius
					clear_of.append(Vector2((at.y + rise * inner) * over if over else 1.0, 0))
					clear_of.append(Vector2((at.y + rise) * over if over else 1.0, 0))
				var out := lay * (front * cos(q) + side * sin(q)) * (radius * size)
				points.append(mid + out * inner)
				points.append(mid + out)
				u = 1 - (open - u) * 2 / maxf(open, 0.35)
				uvs.append(Vector2(u, -1))
				uvs.append(Vector2(u, 1))
				q = ((i + 0.5) / ALONG * open - 0.5) * layer.sweep * one.flip
				behind.append(1 if front.z * cos(q) + side.z * sin(q) < 0 else 0)
			_weave(run, layer, one, ALONG, points, uvs, behind, life, body, [], clear_of)
		else:
			var rows := 4 if layer.mesh == WALL else 8
			var high := one.high * grow * k
			body.b = radius / high if high else radius
			var points := PackedVector3Array()
			var uvs := PackedVector2Array()
			var behind := PackedByteArray()
			var lights := PackedFloat32Array()
			var wide := PackedFloat64Array()
			var lift := PackedFloat64Array()
			for j in rows + 1:
				var v := j / float(rows)
				wide.append(1 + (layer.flare - 1) * pow(v, 0.8) if layer.mesh == WALL else cos(v * PI / 2))
				lift.append(v if layer.mesh == WALL else sin(v * PI / 2))
			var over := lay * up * (high * size)
			var shine := up.dot(view.back)
			for i in AROUND + 1:
				var q := i / float(AROUND) * TAU
				var way := front * cos(q) + side * sin(q)
				var out := lay * way * (radius * size)
				var light := way.dot(view.back)
				for j in rows + 1:
					points.append(mid + out * wide[j] + over * lift[j])
					uvs.append(Vector2(i / float(AROUND) * 2 - 1, j / float(rows) * 2 - 1))
					lights.append(absf(light) if layer.mesh == WALL else absf(light * wide[j] + shine * lift[j]))
				q = (i + 0.5) / AROUND * TAU
				behind.append(1 if front.z * cos(q) + side.z * sin(q) < 0 else 0)
			_weave(run, layer, one, AROUND, points, uvs, behind, life, body, lights)


func _seen(view: View, v: Vector3) -> Vector2:
	if view.flat:
		return Vector2(v.x, -(view.lay * v).y)
	return Vector2(v.dot(view.right), v.dot(view.up))


## Columns of points, woven into triangles. In 2D the columns `behind` the spot lie on another sheet than the rest.
func _weave(run: Run, layer: Layer, one: Piece, columns: int, points: PackedVector3Array, uvs: PackedVector2Array, behind: PackedByteArray, life: Color, body: Color, lights: PackedFloat32Array, clear_of := PackedVector2Array()) -> void:
	@warning_ignore("integer_division")
	var tall := points.size() / (columns + 1)
	var split := not run.deep and layer.place == AMONG
	for half in 2 if split else 1:
		# Which columns belong to this half, and where the first point of each is on its sheet.
		var sheet: Sheet = null
		var first := PackedInt32Array()
		for i in columns + 1:
			first.append(-1)
			if not split or (i < columns and behind[i] == half) or (i > 0 and behind[i - 1] == half):
				if sheet == null:
					sheet = _sheet(run, layer, one, half == 1)
				first[i] = sheet.points.size()
				for j in range(i * tall, (i + 1) * tall):
					sheet.points.append(points[j] - sheet.origin)
					if clear_of:
						sheet.clear.append(clear_of[j])
					if lights:
						body.g = lights[j]
						sheet.body.append(body)
				sheet.uvs.append_array(uvs.slice(i * tall, (i + 1) * tall))
		if sheet == null:
			continue
		var same := PackedColorArray()
		same.resize(sheet.points.size() - sheet.life.size())
		same.fill(life)
		sheet.life.append_array(same)
		if not lights:
			same.fill(body)
			sheet.body.append_array(same)
		var corners := sheet.corners
		for j in tall - 1:
			for i in columns:
				if split and behind[i] != half:
					continue
				var a := first[i] + j
				var b := first[i + 1] + j
				corners.append(a)
				corners.append(b)
				corners.append(b + 1)
				corners.append(a)
				corners.append(b + 1)
				corners.append(a + 1)


## Where the effect came along, up to this far back.
func _wake(run: Run, long: float) -> PackedVector3Array:
	var line := PackedVector3Array([run.spot])
	var last := run.spot
	var gone := 0.0
	for i in range(run.path.size() - 1, -1, -1):
		if gone >= long * 0.999:
			break
		var way := run.path[i].distance_to(last)
		if way < 1.5 * run.size:
			continue
		gone += way
		last = run.path[i]
		line.append(last)
	line.reverse()
	return line


## A band along a line, turned to the viewer.
func _ribbon(run: Run, layer: Layer, one: Piece, view: View, line: PackedVector3Array, w: float, life: Color, body: Color) -> void:
	var count := line.size()
	if count < 2:
		return
	var sheet := _sheet(run, layer, one, one.at.z < 0)
	var first := sheet.points.size()
	var wide := w / 2 * run.size
	for i in count:
		var way := (line[mini(count - 1, i + 1)] - line[maxi(0, i - 1)]).normalized()
		var side := Vector3(-way.y, way.x, 0) if view.flat else way.cross(view.back).normalized()
		var p := line[i] - sheet.origin
		sheet.points.append(p - side * wide)
		sheet.points.append(p + side * wide)
		var u := i / float(count - 1) * 2 - 1
		sheet.uvs.append(Vector2(u, -1))
		sheet.uvs.append(Vector2(u, 1))
		if i > 0:
			var b := first + i * 2
			sheet.corners.append_array([b - 2, b, b + 1, b - 2, b + 1, b - 1])
	body.b = 4
	sheet.colour(count * 2, life, body)


## A cut stone: a stretched, crooked eight-sided body that tumbles, each face with its own light.
func _stone(run: Run, layer: Layer, one: Piece, view: View, mid: Vector3, radius: float, k: float, life: Color, body: Color) -> void:
	var spin := Basis(one.axis, one.turn) if one.axis else Basis.IDENTITY
	var tips: Array[Vector3] = []
	for i in 6:
		var odd := fmod(sin(one.luck * 91 + i * 17.3) * 43758.5453, 1.0)
		tips.append(spin * (HEAP[i] * Vector3(radius * (0.75 + odd * 0.3), radius * k * (0.6 + odd * 0.3), radius * (0.6 - odd * 0.25))))
	var sheet := _sheet(run, layer, one, one.at.z < 0)
	mid -= sheet.origin
	var lay := view.lay * run.size
	var sun := Vector3(-0.45, 0.8, 0.5).normalized()
	for side: Array in SIDES:
		var a := tips[side[0]]
		var b := tips[side[1]]
		var c := tips[side[2]]
		var out := (b - a).cross(c - a).normalized()
		if out.dot(a) < 0:
			out = -out
		if out.dot(view.back) <= 0:
			continue
		body.g = 0.22 + 0.78 * maxf(0, out.dot(sun) * 0.75 + 0.25)
		var first := sheet.points.size()
		sheet.points.append_array([mid + lay * a, mid + lay * b, mid + lay * c])
		sheet.uvs.append_array([Vector2(0, 1), Vector2(1, -1), Vector2(-1, -1)])
		sheet.corners.append_array([first, first + 1, first + 2])
		sheet.colour(3, life, body)


## What draws a layer. The same for every run of an effect in its own colours.
func _skin(run: Run, layer: Layer, art: String) -> ShaderMaterial:
	var key := [layer.order, art, run.deep]
	if not run.skins.has(key):
		run.skins[key] = _paint(layer, art, run.colours, run.effect.style, run.deep)
	return run.skins[key]


func _paint(layer: Layer, art: String, colours: Dictionary, style: Dictionary, deep: bool) -> ShaderMaterial:
	var skin := ShaderMaterial.new()
	var raw := layer.raw
	var made := layer.made
	var noise: Dictionary = raw.get("noise", {})
	var scale: Array = noise.get("scale", made.get("scale", [1, 1]))
	var pan: Array = noise.get("pan", made.get("pan", [0, 0]))
	var kind: String = noise.get("kind", made.get("kind", "cloud"))
	var polar: bool = noise.get("polar", made.get("polar", false))
	skin.shader = _shader(deep)
	skin.set_shader_parameter("uNoise", _grain())
	skin.set_shader_parameter("uArt", _picture(art) if art else null)
	skin.set_shader_parameter("uForm", Vector4(made.id, raw.get("points", made.form[0]), raw.get("thin", made.form[1]), raw.get("split", 0)))
	skin.set_shader_parameter("uGrain", Vector4(scale[0], scale[1], pan[0], pan[1]))
	skin.set_shader_parameter("uKind", Vector4(float(kind == "cloud"), float(kind == "streak"), float(kind == "cell"), noise.get("mix", made.get("mix", 0))))
	skin.set_shader_parameter("uCut", Vector4(raw.get("edge", made.edge), raw.get("rim", 0), raw.get("warp", made.get("warp", 0)), float(polar)))
	skin.set_shader_parameter("uFinish", Vector4(raw.get("light", made.light), raw.get("bright", 1), style.get("steps", 0), style.get("pixel", 0)))
	var five := _inks(layer, colours)
	for i in 5:
		skin.set_shader_parameter("uC%d" % i, five[i])
	if deep:
		# A little nearer to the viewer than the floor it lies on.
		skin.set_shader_parameter("uNear", 0.002 if layer.place == GROUND else 0.0)
	else:
		skin.set_shader_parameter("uLinear", 1.0 if get_viewport().use_hdr_2d else 0.0)
	return skin


## Five colours from however many are given.
static func _inks(layer: Layer, colours: Dictionary) -> Array[Vector3]:
	var named: Variant = layer.raw.get("colour", "fire")
	var given: Array = named if named is Array else colours.get(named, COLOURS.fire)
	var five: Array[Vector3] = []
	for i in 5:
		var at := i / 4.0 * (given.size() - 1)
		var k := maxi(0, mini(given.size() - 2, int(at)))
		var ink := Color(given[k]).lerp(Color(given[mini(k + 1, given.size() - 1)]), at - k)
		five.append(Vector3(ink.r, ink.g, ink.b))
	return five


func _picture(art: String) -> Texture2D:
	if art and not _pictures.has(art):
		_pictures[art] = _load(folder.path_join("art/%s.png" % art))
		if _pictures[art] == null:
			push_error("The effect part %s is missing" % folder.path_join("art/%s.png" % art))
	return _pictures.get(art)


func _grain() -> Texture2D:
	if _noise == null:
		var file := (get_script() as Script).resource_path.get_base_dir().path_join("pixo_effects_noise.png")
		_noise = _load(file)
		if _noise == null:
			push_error("Effects need %s. `pixo game effect` writes it" % file)
	return _noise


## A copy of the picture, so that the editor never packs the file anew because it was seen in 3D.
static func _load(file: String) -> Texture2D:
	var image: Image
	if ResourceLoader.exists(file):
		var found := load(file) as Texture2D
		image = found.get_image() if found else null
	if image == null and FileAccess.file_exists(file):
		# Painted a moment ago, and the editor has not imported it yet.
		image = Image.load_from_file(ProjectSettings.globalize_path(file))
	if image == null:
		return null
	if image.is_compressed():
		image.decompress()
	return ImageTexture.create_from_image(image)


static func _shader(deep: bool) -> Shader:
	if not _shaders.has(deep):
		var made := Shader.new()
		made.code = (IN_WORLD if deep else IN_PICTURE).replace("//LOOK", UNIFORMS + LOOK)
		_shaders[deep] = made
	return _shaders[deep]


const UNIFORMS := """
uniform sampler2D uNoise : repeat_enable, filter_linear;
uniform sampler2D uArt : repeat_disable, filter_linear;
uniform vec4 uForm;
uniform vec4 uGrain;
uniform vec4 uKind;
uniform vec4 uCut;
uniform vec4 uFinish;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
// All of a piece is equally old and equally hot. Only the light on it changes from corner to corner.
varying flat vec4 vLife;
varying flat vec4 vBody;
varying float vLit;
vec3 linear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
// Pixels as large as those of the game: every point of one shows what its middle shows.
vec2 snap(vec2 p, vec2 at, float pixel) {
	if (pixel < 1.5) return p;
	vec2 off = (floor(at / pixel) + 0.5) * pixel - at;
	return p + dFdx(p) * off.x + dFdy(p) * off.y * sign(dFdy(at.y));
}
"""
const IN_PICTURE := """shader_type canvas_item;
render_mode unshaded, blend_premul_alpha;
uniform float uLinear;
varying float vPixel;
//LOOK
void vertex() {
	vLife = CUSTOM0;
	vBody = CUSTOM1;
	vLit = vBody.y;
	vPixel = uFinish.w * length((CANVAS_MATRIX * MODEL_MATRIX * vec4(1.0, 0.0, 0.0, 0.0)).xy);
}
void fragment() {
	COLOR = look(snap(UV, FRAGCOORD.xy, vPixel), vLife, vec4(vBody.x, vLit, vBody.zw));
	if (uLinear > 0.5) COLOR.rgb = linear(COLOR.rgb);
}
"""
const IN_WORLD := """shader_type spatial;
render_mode unshaded, blend_premul_alpha, cull_disabled, depth_draw_never, shadows_disabled, fog_disabled, ambient_light_disabled, skip_vertex_transform;
uniform float uNear;
//LOOK
void vertex() {
	vLife = CUSTOM0;
	vBody = CUSTOM1;
	vLit = vBody.y;
	VERTEX = (MODELVIEW_MATRIX * vec4(VERTEX, 1.0)).xyz;
	// Towards the eye, so that it stays where it is in the picture.
	VERTEX *= PROJECTION_MATRIX[3][3] > 0.5 ? vec3(1.0, 1.0, 1.0 - uNear) : vec3(1.0 - uNear);
}
void fragment() {
	vec4 c = look(snap(UV, FRAGCOORD.xy, uFinish.w), vLife, vec4(vBody.x, vLit, vBody.zw)) * clamp(UV2.x, 0.0, 1.0);
	// The Compatibility renderer shows colours as they are written, the others want them linear.
	ALBEDO = OUTPUT_IS_SRGB ? c.rgb : linear(c.rgb);
	ALPHA = c.a;
}
"""
## `look` gives the colour, already multiplied with how much it covers. The web player has the same text.
const LOOK := """
float grain(vec2 q) { return dot(texture(uNoise, q).rgb, uKind.rgb); }
float chance(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
float line(float d, float at, float thin) { return 1.0 - smoothstep(thin * 0.5, thin * 1.5, abs(d - at)); }
// A stroke of light: a clean line in a halo of its own.
float stroke(float d, float thin) { return exp(-d * d / (thin * thin)) + 0.42 * exp(-d / (thin * 3.2)); }
vec3 ramp(float v) {
  v = clamp(v, 0.0, 1.0) * 4.0;
  v = floor(v) + mix(fract(v), smoothstep(0.18, 0.82, fract(v)), 0.75);
  vec3 c = mix(uC0, uC1, clamp(v, 0.0, 1.0));
  c = mix(c, uC2, clamp(v - 1.0, 0.0, 1.0));
  c = mix(c, uC3, clamp(v - 2.0, 0.0, 1.0));
  return mix(c, uC4, clamp(v - 3.0, 0.0, 1.0));
}
float turn_of(float x) { return x * 0.5; }
vec4 shown(vec2 p, vec4 a, vec4 b) {
  float kind = uForm.x, points = uForm.y, thin = uForm.z, seed = a.y, gone = a.w, heat = b.x, lit = b.y, shape = b.z, age = b.w, edge = uCut.x;
  float r = length(p) + 0.0001, turn = atan(p.y, p.x + 0.00001) / 6.2831853;
  bool polar = uCut.w > 0.5, strip = kind == 8.0 || kind == 9.0 || kind == 11.0 || kind == 17.0;
  vec2 q = polar ? vec2(turn, r * 0.5) : p * 0.5, drift = vec2(seed * 7.31, seed * 3.77), pan = uGrain.zw * age;
  if (kind == 4.0) q.x *= min(shape, 6.0) * 0.5;
  vec2 where = q * vec2(1.0, 0.6) + drift.yx + pan * 0.35, bend = (vec2(texture(uNoise, where).r, texture(uNoise, where + vec2(0.31, 0.57)).r) - 0.5) * uCut.z;
  vec2 g = (q + bend) * uGrain.xy + drift + pan, s = p + bend * 2.0;
  float n1 = grain(g), n2 = grain((q - bend.yx) * uGrain.xy * 2.0 + drift.yx + pan * 0.55), n = smoothstep(0.1, 0.8, sqrt(n1 * n2)), sr = length(s), m = 0.0, v = -1.0, fold = 0.0, halo = 0.0;
  vec4 painted = vec4(0.0);
  if (kind == 0.0) m = pow(max(0.0, 1.0 - r), points);
  else if (kind == 1.0) {
    // A clean line that swells here and there. Behind it broad brushed points reach inwards, darker the further they go.
    float swell = grain(vec2(turn * uGrain.x, seed)), wild = grain(vec2(turn * uGrain.x * 1.5 + 0.3, seed + 0.4)), reach = 0.05 + 0.44 * uKind.w * smoothstep(0.25, 0.85, wild), at = 0.8 + (texture(uNoise, vec2(turn, seed + age * 0.2)).r - 0.5) * uCut.z, d = r - at, wide = thin * (0.5 + 1.1 * swell);
    float core = exp(-d * d / (wide * wide)), far = clamp(-d / reach, 0.0, 1.0);
    m = max(core * 1.2, d < 0.0 ? 1.0 - smoothstep(0.3, 1.0, far + 0.35 * (swell - 0.5)) : 0.0);
    v = max(1.15 * core, d < 0.0 ? 0.8 - 0.72 * pow(far, 0.7) : 0.0);
    halo = (0.5 * exp(-abs(d) / 0.055) + 0.12 * exp(-abs(d) / 0.16)) * (0.6 + 0.6 * swell) * (1.0 - smoothstep(0.9, 1.0, r));
    n = 1.0;
  } else if (kind == 2.0) {
    float cell = fract(turn * points + 0.5) - 0.5, d = abs(cell) / points * 6.2831853 * r, cell2 = fract(turn * points) - 0.5, d2 = abs(cell2) / points * 6.2831853 * r, one = max(0.0, 1.0 - r), two = max(0.0, 1.0 - r / 0.45);
    m = 1.25 * exp(-pow(d / (thin * (0.06 + one) + 0.001), 1.6)) * smoothstep(0.0, 0.3, one) + 0.9 * exp(-pow(d2 / (thin * (0.05 + two) + 0.001), 1.6)) * smoothstep(0.0, 0.3, two) + 1.2 * exp(-r * r / 0.008);
    halo = 0.55 * pow(one, 4.0) + 0.35 * exp(-d / (thin * 1.6)) * one * one;
  } else if (kind == 3.0) {
    // Wedges of different length and width, two rounds of them, as one would cut them out by hand.
    m = 0.0; v = 0.0;
    for (int i = 0; i < 2; i++) {
      float many = floor(points) + float(i) * 5.0, at = turn * many + seed * 9.0 + float(i) * 0.37, id = mod(floor(at), many), c1 = chance(id + seed * 40.0 + float(i) * 17.0), c2 = chance(id * 1.7 + seed * 23.0 + 5.0), far = mix(0.36, 1.0, c1 * c1) * (i == 0 ? 1.0 : 0.6), side = abs(fract(at) - 0.5 - (c2 - 0.5) * 0.34) * 6.2831853 / many * r;
      float open = (thin * 0.13 + 0.05 * c2) * max(0.0, 1.0 - r / far) * min(1.0, 0.3 + r * 3.0), wedge = 1.0 - smoothstep(open * 0.7, open + 0.008, side);
      m = max(m, wedge * step(r, far));
      v = max(v, wedge * (1.2 - 0.75 * r / far));
    }
    v = max(v, 1.3 * exp(-r * r / 0.04)); m = max(m, exp(-r * r / 0.03));
    halo = 0.6 * pow(max(0.0, 1.0 - r), 3.2) + 0.2 * pow(max(0.0, 1.0 - r), 1.6);
    n = 1.0;
  } else if (kind == 4.0) {
    // A splinter: sharp at both ends, white near its tip, dark where it comes from.
    float u = p.x * 0.5 + 0.5, half_wide = 0.4 * pow(u, 1.3) * pow(clamp((1.0 - u) * 2.6, 0.0, 1.0), 0.85), d = abs(p.y + bend.y * 2.0 * (1.0 - u));
    m = 1.0 - smoothstep(half_wide * 0.6, half_wide + 0.05 * min(1.0, half_wide * 8.0) + 0.002, d);
    m *= smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.9, 0.99, u));
    v = 0.2 + 1.05 * smoothstep(0.1, 0.85, u) * (1.0 - 0.5 * clamp(d / max(0.01, half_wide), 0.0, 1.0));
    halo = 0.5 * exp(-d / 0.28) * u * u * (1.0 - smoothstep(0.6, 1.0, d)) * (1.0 - smoothstep(0.7, 1.0, u));
    n = 1.0;
  } else if (kind == 5.0) {
    // Smoke as round heads that swell out of one body. They melt into each other, a few stand out, and light falls on them from above.
    vec2 f = p + (vec2(texture(uNoise, p * 0.42 + drift + pan).r, texture(uNoise, p * 0.42 + drift + pan + vec2(0.37, 0.61)).r) - 0.5) * (0.06 + uCut.z);
    float all = 0.0, top = -1.0;
    vec2 slope = vec2(0.0);
    for (int i = 0; i < 10; i++) {
      float id = float(i), c1 = chance(id + seed * 31.0), c2 = chance(id * 2.3 + seed * 17.0 + 4.0), way = (id + c1 * 0.9) * 2.39996, wide = i == 0 ? 0.55 : 0.2 + 0.2 * c1 + 0.03 * sin(age * 2.4 + id * 1.9), out1 = i == 0 ? 0.0 : 0.93 - wide - 0.16 * c2;
      vec2 d = (f - vec2(cos(way), sin(way)) * out1) / wide;
      float high = (1.0 - dot(d, d)) * mix(0.45, 1.0, wide / 0.55), k = exp(high * 14.0);
      slope += d * k; all += k; top = max(top, high);
    }
    float meet = clamp((log(all) - top * 14.0) * 1.3, 0.0, 1.0);
    top = max(top, log(all) / 14.0 - 0.04);
    vec2 lean = slope / all;
    float body = smoothstep(0.0, 0.5, top), sun = clamp(0.52 + 0.42 * dot(lean, vec2(-0.45, 0.9)) + 0.16 * f.y, 0.0, 1.0);
    // Smaller folds on the heads, lit from the same side, and an edge that they fray.
    vec2 fine = f * 0.62 + drift + pan;
    float bump = texture(uNoise, fine).r, small = texture(uNoise, fine * 2.1 + 0.4).r;
    sun = clamp(sun + 0.8 * (bump - texture(uNoise, fine + vec2(-0.012, 0.024)).r) + 0.25 * (small - texture(uNoise, fine * 2.1 + 0.4 + vec2(-0.014, 0.028)).r), 0.0, 1.0);
    m = sqrt(clamp((top - 0.3 * small * (1.0 - body)) * 1.5, 0.0, 1.0));
    v = mix(0.24, 1.0, smoothstep(0.05, 0.95, sun)) * mix(0.7, 1.0, body) + 0.16 * (bump - 0.5);
    // Heat glows out of the creases between the heads and from below, and leaves their lit tops first.
    fold = uCut.y * (0.55 * meet * meet + 0.75 * (1.0 - sun) * (1.0 - sun)) * clamp(1.15 - 0.55 * length(p) + 1.5 * (small - 0.55), 0.0, 1.0) * clamp(heat * 2.2, 0.0, 1.0);
    n = 1.0;
  } else if (kind == 6.0) {
    // A tongue: hot low in the middle, darker outwards and upwards in clear steps. Large folds of the noise climb through it, split its tip and tear bits off.
    float y = p.y * 0.5 + 0.5, foot = clamp((y - 0.02) / 0.3, 0.0, 1.0), body = 0.62 * pow(clamp(1.0 - y, 0.0, 1.0), 0.75) * sqrt(foot * (2.0 - foot)), x = abs(p.x + bend.x * 4.2 * y);
    float tongue = 1.0 - x / max(0.001, body), lick = tongue + (n1 - 0.5) * (0.15 + 2.1 * y) - 0.3 * y;
    m = smoothstep(0.0, 0.42, lick) * smoothstep(0.02, 0.06, y);
    v = clamp(0.2 + 0.85 * smoothstep(0.0, 1.0, lick) + 0.35 * (n1 - 0.5), 0.0, 1.3) * (1.12 - 0.62 * y);
    halo = 0.22 * smoothstep(-0.9, 0.5, tongue) * (1.0 - smoothstep(0.55, 1.0, abs(p.x))) * smoothstep(0.0, 0.3, y) * (1.0 - y);
    n = 1.0;
  } else if (kind == 7.0) {
    // Ground that breaks into plates: small ones at the blow, larger ones further out. The gaps are wide in the middle and end sharp, each as far out as it likes.
    vec2 q = p / max(0.05, r) * pow(r, 0.62) * 3.4 + seed * 37.0, cell = floor(q), near = vec2(0.0);
    float one = 9.0;
    for (int i = 0; i < 9; i++) {
      vec2 g = vec2(mod(float(i), 3.0) - 1.0, floor(float(i) / 3.0) - 1.0), id = cell + g, d = g + 0.5 + 0.42 * (vec2(chance(id.x * 1.7 + id.y * 9.1), chance(id.x * 5.3 + id.y * 2.9 + 3.0)) * 2.0 - 1.0) - fract(q);
      float far = dot(d, d);
      if (far < one) { one = far; near = d; }
    }
    float gap = 9.0;
    for (int i = 0; i < 9; i++) {
      vec2 g = vec2(mod(float(i), 3.0) - 1.0, floor(float(i) / 3.0) - 1.0), id = cell + g, d = g + 0.5 + 0.42 * (vec2(chance(id.x * 1.7 + id.y * 9.1), chance(id.x * 5.3 + id.y * 2.9 + 3.0)) * 2.0 - 1.0) - fract(q), way = d - near;
      if (dot(way, way) > 0.0001) gap = min(gap, dot(0.5 * (d + near), normalize(way)));
    }
    float reach = mix(0.35, 1.0, smoothstep(0.25, 0.75, grain(vec2(turn * 1.5, seed)))), left = max(0.0, 1.0 - r / reach), open = thin * 0.75 * pow(left, 0.7);
    m = (1.0 - smoothstep(open * 0.6, open + 0.02, gap)) * smoothstep(0.0, 0.12, left);
    v = 0.55 + 0.6 * left;
    halo = uFinish.x * 0.3 * exp(-gap / 0.12) * left;
    n = 1.0;
  } else if (kind == 8.0) {
    // A crescent: a white edge that blooms outwards, behind it steps of colour down to dark, torn into strokes along the way of the blade.
    float u = clamp(p.x * 0.5 + 0.5, 0.0, 1.0), w = p.y * 0.5 + 0.5 + bend.y * 0.6, thick = (sin(3.14159 * pow(u, 0.72)) * 0.9 + 0.03) * 0.8, back = (0.8 - w) / thick;
    float drawn = grain(vec2(w * 1.3 * uGrain.x + seed, u * uGrain.y + seed + uGrain.w * age)), hair = grain(vec2(w * 3.1 * uGrain.x + seed * 2.0, u * uGrain.y * 0.7 + seed + uGrain.w * age * 1.4)), torn = mix(0.5, drawn * 0.6 + hair * 0.4, uKind.w), lead = smoothstep(0.0, 0.6, u);
    v = (1.25 - 1.12 * pow(clamp(back, 0.0, 1.0), 0.5) + 0.5 * (torn - 0.5) * smoothstep(0.05, 0.4, back)) * mix(0.5, 1.0, lead);
    m = clamp((1.12 - back - 1.15 * torn * smoothstep(0.1, 0.9, back) - 0.9 * torn * (1.0 - smoothstep(0.0, 0.55, u))) * 1.6, 0.0, 1.0) * (1.0 - smoothstep(0.785, 0.815, w)) * smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.98, 1.0, u));
    halo = (0.75 * exp(-abs(w - 0.79) / 0.05) + 0.22 * exp(-abs(w - 0.79) / 0.14)) * lead * (1.0 - smoothstep(0.9, 1.0, w)) * smoothstep(0.0, 0.06, 1.0 - u);
    n = 1.0;
  } else if (kind == 9.0) {
    float u = p.x * 0.5 + 0.5, tick = floor(age * 20.0 + 0.01) * 0.173, y = ((texture(uNoise, vec2(u * 0.35 * shape * 0.25 + seed, tick + seed)).r - 0.5) * 1.1 + (texture(uNoise, vec2(u * shape * 0.3, tick * 2.0 + seed)).r - 0.5) * 0.4) * sin(3.14159 * u), d = abs(p.y - y);
    m = exp(-d * d / (thin * thin)) * 1.25;
    halo = (0.6 * exp(-d / (thin * 3.0)) + 0.16 * exp(-d / (thin * 11.0))) * (1.0 - smoothstep(0.7, 1.0, abs(p.y))) * (1.0 - smoothstep(0.6, 1.0, abs(p.x)));
    m *= (1.0 - smoothstep(0.7, 1.0, abs(p.y))) * (1.0 - smoothstep(0.75, 1.0, p.x));
  } else if (kind == 10.0) {
    float step1 = 6.2831853 / points, ang = turn * 6.2831853, side1 = cos(floor(0.5 + ang / step1 * 2.0) * step1 * 0.5 - ang), tri = 6.2831853 / (points * 0.5);
    float d1 = cos(floor(0.5 + ang / tri) * tri - ang) * r, d2 = cos(floor(0.5 + (ang + tri * 0.5) / tri) * tri - ang - tri * 0.5) * r, in1 = 0.62 * cos(tri * 0.5);
    m = line(r, 0.96, thin) + line(r, 0.9, thin * 0.7) + line(r, 0.64, thin) + (line(d1, in1, thin) + line(d2, in1, thin)) * step(r, 0.65) + line(r, 0.2, thin) + 0.6 * line(side1 * r, 0.2, thin) * step(r, 0.24);
    float cells = 18.0, at = turn * cells, id = floor(at), x = (fract(at) * 2.0 - 1.0) * 1.15, y = (r - 0.77) / 0.075, c1 = chance(id + 3.0), c2 = chance(id * 1.7 + 9.0), arm = c1 > 0.5 ? x : -x;
    float rune = line(x, 0.0, 0.1) * step(abs(y), 0.9) + line(y, 0.75 - c2 * 0.9 - arm * 0.9, 0.17) * step(0.0, arm) * step(arm, 0.55) + line(y, -0.55 + c1 * 0.5 + arm * (c2 > 0.5 ? 0.9 : -0.9), 0.17) * step(0.0, arm) * step(arm, 0.55) * step(0.35, c2);
    m = min(1.0, m) + 0.85 * min(1.0, rune) * step(abs(y), 1.0);
    m = m * (1.0 - smoothstep(0.97, 1.0, r)) ;
    halo = (0.34 * exp(-abs(r - 0.93) / 0.045) + 0.26 * exp(-abs(r - 0.64) / 0.045) + 0.06) * (1.0 - smoothstep(0.96, 1.0, r));
  } else if (kind == 11.0) {
    // Shafts of light, each as wide and as high as it likes, and a soft glow at the foot.
    float y = p.y * 0.5 + 0.5, shaft = grain(vec2(turn_of(p.x) * uGrain.x + uGrain.z * age + seed, y * uGrain.y + uGrain.w * age + seed)), thinner = grain(vec2(turn_of(p.x) * uGrain.x * 2.0 - uGrain.z * age, y * uGrain.y + seed * 3.0)), high = 0.5 + 0.5 * shaft;
    float light = pow(shaft, 1.6) * 0.85 + pow(shaft * thinner, 1.5) * 0.7, up = clamp(1.0 - y / high, 0.0, 1.0);
    m = (mix(0.6, light, uKind.w) * pow(up, 1.25) + 0.28 * exp(-y / 0.1)) * smoothstep(0.0, 0.03, y) * smoothstep(0.02, 0.6, lit);
    n = 1.0;
  } else if (kind == 12.0) { m = 1.0; v = lit; }
  else if (kind == 13.0) { float d = sqrt(abs(p.x)) + sqrt(abs(p.y)); m = clamp(1.0 - d, 0.0, 1.0) * 2.4 + exp(-r * r / 0.02); halo = 0.6 * pow(max(0.0, 1.0 - r), 3.0); }
  else if (kind == 14.0) { vec2 c = abs(p); float d = min(max(c.x * 3.0, c.y), max(c.y * 3.0, c.x)); m = (1.0 - smoothstep(0.62, 0.68, d)) * 0.9; halo = 0.5 * pow(max(0.0, 1.0 - r), 1.8); }
  else if (kind == 15.0) { float body = (1.0 - p.x * p.x) * thin, d = abs(p.y) / max(0.001, body); m = 1.0 - smoothstep(0.85, 1.0, d); v = 0.62 + 0.2 * smoothstep(-0.05, 0.05, p.y - 0.1 * p.x) - 0.1 + 0.16 * p.x; }
  else if (kind == 16.0) {
    painted = texture(uArt, vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
    m = 1.0;
  } else if (kind == 18.0) {
    // What flies draws it behind itself: white and closed at the head, then strands of its colour that part, thin out and end dark.
    float u = clamp(p.x * 0.5 + 0.5, 0.0, 1.0), wide = 0.78 * pow(u, 0.55) * sqrt(clamp((1.0 - u) * 7.0, 0.0, 1.0)) + 0.01, at = p.y + bend.y * 3.0 * (1.0 - u), back = abs(at) / wide;
    float strand = grain(vec2(at * 0.55 * uGrain.x + seed, u * uGrain.y + seed + uGrain.w * age)), hair = grain(vec2(at * 1.5 * uGrain.x + seed * 2.0, u * uGrain.y * 0.6 + seed + uGrain.w * age * 1.5)), torn = mix(0.5, strand * 0.6 + hair * 0.4, uKind.w);
    v = (1.3 - 0.75 * back) * mix(0.12, 1.0, pow(u, 1.5)) + 0.9 * (torn - 0.5) * (1.0 - 0.6 * u);
    m = clamp((1.15 - back - 1.7 * torn * pow(1.0 - u, 0.8)) * 2.2, 0.0, 1.0) * smoothstep(0.0, 0.1, u);
    halo = 0.5 * exp(-max(0.0, back - 0.7) * wide / 0.16) * u * u * (1.0 - smoothstep(0.75, 1.0, abs(p.y))) * (1.0 - smoothstep(0.85, 1.0, u));
    n = 1.0;
  } else { m = pow(clamp(1.0 - lit, 0.0, 1.0), thin) * smoothstep(-1.0, -0.8, p.y) + 0.12; }
  m = clamp(m, 0.0, 1.6);
  float body = kind == 5.0 ? m : m * mix(1.0, 0.2 + n * 1.25, uKind.w), eaten = body - gone * (1.0 + edge) * (kind == 5.0 ? 1.0 : 0.4 + 0.9 * (1.0 - grain(q * vec2(1.0, 0.9) + drift.yx)));
  // An arc or a wake is eaten in strokes along its way, its oldest end first.
  if (kind == 8.0 || kind == 18.0) { float last = 0.8 * clamp(0.45 * smoothstep(0.2, 0.8, grain(vec2(q.x * 0.5, q.y * 0.7) + drift.yx)) + 0.5 * smoothstep(0.2, 0.8, grain(vec2(q.x * 0.35, q.y * 2.6) + drift)) + 0.45 * q.x + 0.1, 0.0, 1.0); eaten = body * (1.0 - smoothstep(last, last + 0.2, gone)); }
  float cover = smoothstep(0.0, edge, eaten);
  float value = (v <= -1.0 ? body : max(0.0, v)) * heat + (kind == 5.0 ? fold : uCut.y * (1.0 - smoothstep(edge, edge + 0.22, eaten)) * step(0.001, gone));
  if (uFinish.z > 0.5) { value = floor(value * uFinish.z + 0.5) / uFinish.z; cover = uFinish.x > 0.5 ? floor(cover * uFinish.z + 0.5) / uFinish.z : step(0.5, cover); }
  cover *= a.z;
  // Light that leaves the shape is only added: it hides nothing.
  vec3 seen = ramp(value), glow = ramp(0.62) * halo * clamp(heat * 1.2, 0.0, 1.3) * (1.0 - gone) * a.z * uFinish.y * (uFinish.z > 0.5 ? 0.6 : 1.0);
  if (kind == 16.0) { cover = painted.a * a.z * smoothstep(0.0, edge, 1.0 - gone * (1.0 + edge) + (n1 - 0.5) * step(0.001, gone)); seen = painted.rgb * heat; value = 0.0; }
  // Bright light also hides a little of what is behind, so that layers keep their colour where many lie on each other.
  return vec4(seen * uFinish.y * cover + glow, cover * (1.0 - uFinish.x * (1.0 - 0.6 * clamp(value, 0.0, 1.0))));
}
vec4 look(vec2 p, vec4 a, vec4 b) {
  vec4 c = shown(p, a, b);
  // Light so strong that the lens parts its colours: red a little outside, blue a little inside. For the frames of an impact.
  if (uForm.w > 0.0) { c.r = shown(p / (1.0 + uForm.w), a, b).r; c.b = shown(p / (1.0 - uForm.w), a, b).b; }
  return c;
}
"""
