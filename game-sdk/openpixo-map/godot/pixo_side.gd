class_name PixoSide
extends RefCounted
## Reads a place of a side-view game (res://maps/<name>.json with "side": 1): how high the ground is, the light, and
## which picture lies where. `build()` makes the whole place as a node: pictures, layers that move slower behind it,
## and solid ground. What is solid comes from the same file as the pictures, so feet stand where one sees ground.
## Units are pixels of the world. Needs Godot 4.3 or newer.

## Who walks here has a z_index from 1 to 9.
const BEHIND := -100
const MIST := 20
const GROUND := 0
const FRONT := 10
const DEEP := 400.0        # how far the ground goes on below the place

## The first stretch.
var data := {}
var size := Vector2.ZERO
var view := Vector2.ZERO
var start := Vector2.ZERO
## Copies with `at` as Vector2, so that a game can move them. One that moves has its own `picture`, from `at`.
var ledges: Array[Dictionary] = []

var _scale := 1.0
var _home := "res://"
var _stretches: Array[Dictionary] = []   # { left, data }
var _lines: Array[Array] = []
var _edge: CollisionShape2D              # where the last stretch ends


## A map file, or the same data made by the game itself.
func _init(source: Variant) -> void:
	data = _read(source)
	view = _point(data.view)
	start = _point(data.start)
	_scale = minf(view.x, view.y) / 720.0
	size.y = data.size[1]
	_take(data)


func _read(source: Variant) -> Dictionary:
	if source is Dictionary:
		return source
	_home = String(source).get_base_dir().get_base_dir()
	return JSON.parse_string(FileAccess.get_file_as_string(source))


func _take(one: Dictionary) -> void:
	var left := size.x
	var number := _stretches.size()
	_stretches.append({ "left": left, "data": one })
	var own: Dictionary = one.get("pictures", {}).get("ledges", {})
	for ledge_data: Dictionary in one.get("ledges", []):
		var copy := ledge_data.duplicate(true)
		copy.at = _point(ledge_data.at) + Vector2(left, 0)
		if own.has(ledge_data.id):
			copy.picture = own[ledge_data.id]
		if number:
			copy.id = "%d-%s" % [number, ledge_data.id]
		ledges.append(copy)
	for line: Array in one.ground:
		var moved := []
		for point: Array in line:
			moved.append([point[0] + left, point[1]])
		if not _lines.is_empty() and _lines[-1][-1][0] == moved[0][0]:
			# Ground that runs over the joint is one line. At another height it makes a wall there.
			_lines[-1].append_array(moved.slice(1) if absf(_lines[-1][-1][1] - moved[0][1]) < 0.5 else moved)
		else:
			_lines.append(moved)
	size.x = left + one.size[0]


static func _point(at: Array) -> Vector2:
	return Vector2(at[0], at[1])


func ledge(id: String) -> Dictionary:
	for one in ledges:
		if one.id == id:
			return one
	return {}


# ---- places ----

## What lies below a point, for a shadow, a dropped coin or somebody who is set down: { y, slope, ledge }.
## `slope` is the rise for each pixel to the right, below 0 it goes up. Empty over a gap.
func floor_at(at: Vector2) -> Dictionary:
	var best := _ground(at.x)
	for one in ledges:
		if at.x >= one.at.x and at.x <= one.at.x + one.width and one.at.y >= at.y - 1.0 and (best.is_empty() or one.at.y < best.y):
			best = { "y": one.at.y, "slope": 0.0, "ledge": one.id }
	return best


func _ground(x: float) -> Dictionary:
	for line: Array in _lines:
		if x < line[0][0] or x > line[-1][0]:
			continue
		var best := {}
		for i in range(1, line.size()):
			var a: Array = line[i - 1]
			var b: Array = line[i]
			if a[0] == b[0] or x < a[0] or x > b[0]:
				continue
			var slope: float = (b[1] - a[1]) / float(b[0] - a[0])
			var y: float = a[1] + slope * (x - a[0])
			if best.is_empty() or y < best.y:
				best = { "y": y, "slope": slope }
		return best
	return {}


# ---- light ----

## How bright each colour is at a point, 1 for as painted. The ground was painted with the same light.
## Set it as `modulate` of whoever passes and of things.
func light(at: Vector2) -> Color:
	var here: Dictionary = _stretches[0]
	for one in _stretches:
		if at.x >= one.left:
			here = one
	at.x -= here.left
	var u := at.x / _scale
	var ends := clampf(minf(at.x, here.data.size[0] - at.x) / (view.x / 4.0), 0.0, 1.0)
	var base := 1.0 + ends * (0.13 * sin(u / 310.0 + 0.6) + 0.07 * sin(u / 143.0 + 2.0) - 0.06)
	var out := Color(base, base, base)
	for lamp: Dictionary in here.data.get("lamps", []):
		var glow := exp(-at.distance_squared_to(_point(lamp.at)) / pow(lamp.reach / 2.0, 2.0))
		var color := Color(lamp.get("color", "#ffb060"))
		out.r *= 1.0 + 0.95 * glow * color.r
		out.g *= 1.0 + 0.95 * glow * color.g
		out.b *= 1.0 + 0.95 * glow * color.b
	return out


# ---- pictures ----

## Every picture of the place with its spot in the world, the farthest first. `speed` says how far it moves while
## the camera moves by one. `build()` puts them up. This is for a game that wants to do it by itself.
func pictures(shown_width := 0.0) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var wide := shown_width if shown_width > 0.0 else view.x
	var depth := BEHIND
	for layer: Dictionary in data.get("pictures", {}).get("back", []):
		var needed: float = maxf(0.0, size.x - wide) * layer.speed + wide
		var from := 0.0
		while from < needed:
			for part: Dictionary in layer.parts:
				if from + part.left < needed:
					out.append(_put(part, depth, 1.0, Vector2(from, 0), layer.speed, 0.0))
			from += layer.width
		depth += 1
	for stretch in _stretches:
		out.append_array(_near(stretch, -MIST, "mist", 0.75))
	for stretch in _stretches:
		out.append_array(_near(stretch, GROUND, "ground"))
	for stretch in _stretches:
		out.append_array(_near(stretch, FRONT, "front"))
	for stretch in _stretches:
		out.append_array(_near(stretch, MIST, "mist", 0.55, 26.0 * _scale))
	return out


func _near(stretch: Dictionary, depth: int, which: String, alpha := 1.0, down := 0.0) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for part: Dictionary in stretch.data.get("pictures", {}).get(which, []):
		out.append(_put(part, depth, alpha, Vector2(stretch.left, down)))
	return out


func _put(part: Dictionary, depth: int, alpha := 1.0, by := Vector2.ZERO, speed := 1.0, speed_y := 1.0) -> Dictionary:
	return { "file": part.file, "x": part.left + by.x, "y": part.top + by.y, "width": part.width, "height": part.height,
		"speed": speed, "speed_y": speed_y, "depth": depth, "alpha": alpha }


# ---- the whole place ----

## The place as a node: add it to the scene, set a Camera2D's limits to 0, 0, size.x, size.y, and let a
## CharacterBody2D walk. Ledges are bodies called "ledges/<id>" that one jumps onto from below. One that moves is
## an AnimatableBody2D with its own picture, and whoever stands on it goes with it.
func build() -> Node2D:
	var place := _build(_stretches[0], ledges)
	place.name = "Place"
	var depth := BEHIND
	for layer: Dictionary in data.get("pictures", {}).get("back", []):
		var far := Parallax2D.new()
		far.scroll_scale = Vector2(layer.speed, 0)
		far.repeat_size = Vector2(layer.width, 0)
		far.repeat_times = ceili(view.x * 2.0 / layer.width) + 1
		far.z_index = depth
		for part: Dictionary in layer.parts:
			var sprite := _sprite(_put(part, 0))
			if sprite:
				far.add_child(sprite)
		place.add_child(far)
		depth += 1
	var sides := StaticBody2D.new()
	sides.name = "Sides"
	for side: Array in [[Vector2.ZERO, Vector2.RIGHT], [Vector2(size.x, 0), Vector2.LEFT]]:
		_edge = CollisionShape2D.new()
		_edge.shape = WorldBoundaryShape2D.new()
		_edge.shape.normal = side[1]
		_edge.position = side[0]
		sides.add_child(_edge)
	place.add_child(sides)
	return place


## Another stretch of the same look at the right end, for a runner that never stops. Gives back its node: add it to
## the one that `build()` made. Its ledges get a number before their names: "1-beam", "2-beam".
func add(source: Variant) -> Node2D:
	var before := ledges.size()
	_take(_read(source))
	if _edge:
		_edge.position.x = size.x
	return _build(_stretches[-1], ledges.slice(before))


func _build(stretch: Dictionary, own: Array) -> Node2D:
	var place := Node2D.new()
	for one in _near(stretch, -MIST, "mist", 0.75) + _near(stretch, GROUND, "ground") + _near(stretch, FRONT, "front") + _near(stretch, MIST, "mist", 0.55, 26.0 * _scale):
		var sprite := _sprite(one)
		if sprite:
			place.add_child(sprite)
	var solid := StaticBody2D.new()
	solid.name = "Ground"
	for line: Array in stretch.data.ground:
		var points := PackedVector2Array()
		for point: Array in line:
			points.append(_point(point) + Vector2(stretch.left, 0))
		points.append(Vector2(points[-1].x, size.y + DEEP))
		points.append(Vector2(points[0].x, size.y + DEEP))
		var shape := CollisionPolygon2D.new()
		shape.polygon = points
		solid.add_child(shape)
	place.add_child(solid)
	var all := Node2D.new()
	all.name = "ledges"
	place.add_child(all)
	for one: Dictionary in own:
		var body: PhysicsBody2D = AnimatableBody2D.new() if one.get("moves") else StaticBody2D.new()
		body.name = one.id
		body.position = one.at
		var top := CollisionShape2D.new()
		top.shape = RectangleShape2D.new()
		top.shape.size = Vector2(one.width, 12.0 * _scale)
		top.position = Vector2(one.width / 2.0, 6.0 * _scale)
		top.one_way_collision = true
		body.add_child(top)
		if one.has("picture"):
			var sprite := _sprite(_put(one.picture, GROUND))
			if sprite:
				body.add_child(sprite)
		all.add_child(body)
	return place


func _sprite(one: Dictionary) -> Sprite2D:
	var path := _home.path_join(one.file)
	var texture: Texture2D = null
	if ResourceLoader.exists(path):
		texture = load(path)
	elif FileAccess.file_exists(path):
		# Written a moment ago and not imported yet.
		var image := Image.load_from_file(path)
		if image:
			image.fix_alpha_edges()
			texture = ImageTexture.create_from_image(image)
	if texture == null:
		push_warning("%s is not there. Run pixo game map with --ground again" % path)
		return null
	var sprite := Sprite2D.new()
	sprite.texture = texture
	sprite.centered = false
	sprite.position = Vector2(one.x, one.y)
	sprite.scale = Vector2(one.width, one.height) / texture.get_size()
	sprite.z_index = one.depth
	sprite.modulate.a = one.alpha
	return sprite
