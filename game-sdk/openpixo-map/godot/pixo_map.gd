class_name PixoMap
extends RefCounted
## Reads a map file of an isometric game (res://maps/<name>.json): what is solid, ways through, how far a blow
## or a look gets, what stands in front of what, and the small map. It draws nothing.
## Cells: x runs down-right on screen, z down-left, heights up. A cell is a Vector2 whose y is z.

const FINE := 4            # path cells per map cell
const RISE := 0.61         # pixels of one cell of height, as a share of the tile

var data := {}
var tile := 160.0
var rise := 97.6
var size := Vector2i.ZERO
## Every thing with all its kind says, `covers` as Rect2 in cells of the map and the game's own keys beside them.
## `wall` tells the pieces a room built for itself ("far", "near", "corner") and what belongs "in" or "on" them.
var things: Array[Dictionary] = []
## What the camera ever shows, in pixels. Stop it at this edge. Empty when the map does not say.
var camera := Rect2()

var _rows: PackedStringArray
var _walk := {}
var _near: Array[Array] = []         # for each cell: the solid things that could touch a body in it, as [id, box, [[part of the box, how high it stands there]]]
var _rock := {}                      # by ground: how tall the walls are that stand on it
var _open := {}                      # solid things that let bodies through for now
var _walls := {}                     # what is in _near
var _ends := {}                      # the pieces that close a low wall
var _ways := {}                      # AStarGrid2D by body size


## A map file, or the same data made by the game itself.
func _init(source: Variant) -> void:
	data = source if source is Dictionary else JSON.parse_string(FileAccess.get_file_as_string(source))
	tile = data.tile
	rise = tile * RISE
	_rows = PackedStringArray(data.ground.rows)
	size = Vector2i(_rows[0].length(), _rows.size())
	for key: String in data.ground.kinds:
		_walk[key] = data.ground.kinds[key].walk
		if data.ground.kinds[key].has("wall"):
			var far: Variant = data.ground.kinds[key].wall.far
			for kind: String in ([far] if far is String else far):
				_rock[key] = maxf(_rock.get(key, 0.0), data.kinds[kind].height)
	for i in size.x * size.y:
		_near.append([])
	for object: Dictionary in data.objects:
		things.append(_thing(object))
	things.append_array(_walls_of())
	for thing in things:
		if thing.solid:
			_add_thing(thing)
	for person: Dictionary in data.get("people", []):
		if person.get("solid", false) and person.has("at"):
			_add_solid(person.id, Rect2(person.at[0] - 0.25, person.at[1] - 0.25, 0.5, 0.5), [])
	if data.get("camera"):
		var shown := Vector2(data.camera.size[0], data.camera.size[1])
		camera = Rect2((to_screen(cell(data.camera.at)) - shown / 2 + Vector2(0.5, 0.5)).floor(), shown)
	_pair_up()


static func cell(at: Array) -> Vector2:
	return Vector2(at[0], at[1])


# ---- places ----

## Pixels from the corner of cell 0, 0. `up` is a height in cells.
func to_screen(at: Vector2, up := 0.0) -> Vector2:
	return Vector2((at.x - at.y) * tile / 2, (at.x + at.y) * tile / 4 - up * rise)


func to_cell(at: Vector2) -> Vector2:
	var a := at.x / (tile / 2)
	var b := at.y / (tile / 4)
	return Vector2((a + b) / 2, (b - a) / 2)


## The character of the ground here, or an empty text outside.
func ground_at(at: Vector2) -> String:
	var x := floori(at.x)
	var z := floori(at.y)
	return _rows[z][x] if x >= 0 and z >= 0 and x < size.x and z < size.y else ""


func find_thing(id: String) -> Dictionary:
	for one in things:
		if one.id == id:
			return one
	return {}


func exit_at(at: Vector2, reach := 0.8) -> Dictionary:
	for exit: Dictionary in data.get("exits", []):
		if at.distance_to(cell(exit.at)) <= reach:
			return exit
	return {}


# ---- walking ----

func walkable(at: Vector2) -> bool:
	return _walk.get(ground_at(at), false)


## Is there room for a body of this size here?
func has_room(at: Vector2, radius: float) -> bool:
	for step: Vector2 in [Vector2.ZERO, Vector2(radius, 0), Vector2(-radius, 0), Vector2(0, radius), Vector2(0, -radius)]:
		if not walkable(at + step):
			return false
	for solid: Array in _solids_near(at):
		var box: Rect2 = solid[1]
		if at.distance_squared_to(at.clamp(box.position, box.end)) < maxf(radius * radius, 0.000000001):
			return false
	return true


## A door opens, a barrel breaks: what is not solid any more lets bodies through, until it is again.
func set_solid(id: String, solid: bool) -> void:
	if solid and not _walls.has(id):
		if find_thing(id):
			_add_thing(find_thing(id))
		_ways.clear()
	if solid == _open.has(id):
		if solid:
			_open.erase(id)
		else:
			_open[id] = true
		_ways.clear()


## Where a body gets to that wants to move by `step`. It slides along whatever is solid.
## One that stands in something walks out of it first.
func slide(from: Vector2, step: Vector2, radius: float) -> Vector2:
	var long := step.length()
	if not has_room(from, radius - 0.02):
		var spot := _open_near(_grid(radius), from)
		return from if spot.x < 0 else from.move_toward((Vector2(spot) + Vector2(0.5, 0.5)) / FINE, long)
	var most := maxf(radius * 0.9, 0.05)
	if long > most:            # a long step, from a slow frame or a dash, is walked in short ones: nobody jumps a wall
		var parts := ceili(long / most)
		for i in parts:
			from = slide(from, step / parts, radius)
		return from
	var at := from + step
	for turn in 3:
		for solid: Array in _solids_near(at):
			var box: Rect2 = solid[1]
			var near := at.clamp(box.position, box.end)
			var d := at.distance_to(near)
			if d < 0.0001:
				at = from
			elif d < radius:
				at = near + (at - near) / d * radius
	if has_room(at, radius - 0.02) and at.distance_to(from) < long * 1.2 + 0.01:
		return at
	for only: Vector2 in [Vector2(step.x, 0), Vector2(0, step.y)]:
		if has_room(from + only, radius - 0.02):
			return from + only
	return from


## The way to a cell in straight lines, without the first point. An end inside something becomes the nearest
## open spot. When no way leads there, it goes as near as it gets.
func way(from: Vector2, to: Vector2, radius := 0.0) -> PackedVector2Array:
	if radius <= 0:
		radius = data.get("body", 0.28)
	var grid := _grid(radius)
	var first := _open_near(grid, from, radius - 0.04)      # the way out must be clear from where the body stands
	var last := _open_near(grid, to)
	if first.x < 0 or last.x < 0:
		return PackedVector2Array()
	var points: Array[Vector2] = [from]
	for p in grid.get_id_path(first, last, true):
		points.append((Vector2(p) + Vector2(0.5, 0.5)) / FINE)
	if has_room(to, radius) and _clear(points[-1], to, radius):
		points.append(to)
	var out := PackedVector2Array()
	var i := 0
	while i < points.size() - 1:
		var j := points.size() - 1
		if not _clear(points[i], points[j], radius):
			j = i + 1
			while j + 2 < points.size() and _clear(points[i], points[j + 2], radius):
				j += 2
		out.append(points[j])
		i = j
	return out


# ---- blows, shots and looks ----

## Does a blow, a shot or a look get from here to there? What stops feet is not in its way, only what stands at
## least `up` cells high: a wall, a pillar, a closed door. It is enough when it gets to a side of somebody,
## `radius` from their middle. For an arrow in flight, ask from where it was shot, with a `radius` of 0. Whom it
## meets on the way is for the game to say. Something tall that is struck itself is in its own way, so ask for a
## spot before it.
func reaches(from: Vector2, to: Vector2, up := 2.0, radius := 0.25) -> bool:
	var step := to - from
	var tall: Array[Rect2] = []
	var n := ceili(step.length() / 2)      # whatever stands within two cells is known to each cell, so every second one is asked
	for i in n:
		for solid: Array in _solids_near(from + step * (i + 0.5) / n):
			for top: Array in solid[2]:
				if top[1] >= up:
					tall.append(top[0])
	var side := step.normalized().orthogonal() * radius
	for at: Vector2 in [from, from + side, from - side]:
		if not tall.any(_through.bind(at, step)) and _rock_on(at, step, up) <= 1:
			return true
	return false


# ---- drawing ----

## Everything from the farthest to the nearest: a thing as its id, a body as its number in `bodies`.
## A body is { cell, radius = 0.2, height = 1.05 }. Call it every frame with whoever moves and set each
## node's z_index to its place in the answer. `view` is what the camera shows, and leaves out the rest.
func order(bodies: Array, view := Rect2()) -> Array:
	var count := things.size()
	var shown := PackedByteArray()
	var before: Array[Array] = []
	for one in things:
		shown.append(1 if view.size == Vector2.ZERO or view.intersects(one.rect) else 0)
		before.append(one.behind.duplicate())
	var walkers := []
	for i in bodies.size():
		var body: Dictionary = bodies[i]
		var at: Vector2 = body.cell
		var r: float = body.get("radius", 0.2)
		var block := [at.x - r, at.x + r, at.y - r, at.y + r, 0.0, body.get("height", 1.05)]
		var walker := {"block": block, "rect": _rect_of(block)}
		var mine := []
		for j in count:
			if shown[j] and walker.rect.intersects(things[j].rect):
				if things[j].flat or _nearer(block, _part_at(things[j], block)):
					mine.append(j)
				else:
					before[j].append(count + i)
		for j in i:
			if walker.rect.intersects(walkers[j].rect):
				if _nearer(block, walkers[j].block):
					mine.append(count + j)
				else:
					before[count + j].append(count + i)
		walkers.append(walker)
		before.append(mine)
	var state := PackedByteArray()
	state.resize(before.size())
	for j in count:
		if not shown[j]:
			state[j] = 2
	var out := []
	for i in before.size():
		var stack := [i]            # an own stack, because a long row of things would be a deep call
		while stack:
			var top: int = stack[-1]
			var next := -1
			if state[top] != 2:
				state[top] = 1
				for b: int in before[top]:
					if state[b] == 0:
						next = b
						break
			if next >= 0:
				stack.append(next)
				continue
			if state[top] != 2:
				state[top] = 2
				out.append(things[top].id if top < count else top - count)
			stack.pop_back()
	return out


## The small map, seen like the game: streets in their colour with a light edge. `view` is in screen pixels.
func small_map(wide: int, high: int, view := Rect2()) -> Image:
	if view.size == Vector2.ZERO:
		view = bounds()
	var picture := Image.create(wide, high, false, Image.FORMAT_RGBA8)
	var scale := view.size / Vector2(wide, high)
	var open := PackedByteArray()
	for i in wide * high:
		open.append(1 if has_room(to_cell(view.position + (Vector2(i % wide, floori(float(i) / wide)) + Vector2(0.5, 0.5)) * scale), 0.02) else 0)
	for y in range(1, high - 1):
		for x in range(1, wide - 1):
			var i := y * wide + x
			if not open[i]:
				continue
			if open[i - 1] + open[i + 1] + open[i - wide] + open[i + wide] < 4:
				picture.set_pixel(x, y, Color(0.60, 0.67, 0.78, 0.95))
			else:
				var kind: Dictionary = data.ground.kinds[ground_at(to_cell(view.position + (Vector2(x, y) + Vector2(0.5, 0.5)) * scale))]
				picture.set_pixel(x, y, Color(Color(kind.get("color", "#808080")), 0.72))
	return picture


## The part of the screen the ground covers.
func bounds() -> Rect2:
	return Rect2(-size.y * tile / 2, 0, (size.x + size.y) * tile / 2, (size.x + size.y) * tile / 4)


# ---- inside ----

func _thing(object: Dictionary) -> Dictionary:
	var one: Dictionary = data.kinds[object.kind].duplicate()
	one.merge(object, true)
	var flip: bool = one.get("flip", false)
	var foot := cell(one.at)
	var covers: Array[Rect2] = []
	var block := [INF, -INF, INF, -INF, 0.0, float(one.height)]
	var blocks := []
	for c: Array in one.covers:
		var a := foot + (Vector2(c[1], c[0]) if flip else Vector2(c[0], c[1]))
		var b := foot + (Vector2(c[3], c[2]) if flip else Vector2(c[2], c[3]))
		covers.append(Rect2(a, b - a))
		blocks.append([a.x, b.x, a.y, b.y, 0.0, float(one.height)])
		block = [minf(block[0], a.x), maxf(block[1], b.x), minf(block[2], a.y), maxf(block[3], b.y), 0.0, block[5]]
	if one.has("use"):
		one.use = foot + (Vector2(one.use[1], one.use[0]) if flip else cell(one.use))
	one.merge({"at": foot, "flip": flip, "covers": covers, "flat": one.get("flat", false), "block": block, "blocks": blocks, "rect": _rect_of(_reach_of(one, foot, flip, block)), "behind": []}, true)
	one.solid = one.get("solid", one.get("wall") != "on") and not one.flat
	return one


## The walls of a room, from the shape of its floor: tall on the far sides, low towards the player, open at its
## exits. The same rules as `pixo game map`.
func _walls_of() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var kinds: Dictionary = data.ground.kinds
	if not kinds.values().any(func(kind: Dictionary) -> bool: return kind.has("wall")):
		return out
	var edges: Array[Dictionary] = []      # one cell long, where the floor meets the ground its walls stand on
	for far: bool in [true, false]:
		for z in size.y:
			for x in size.x:
				_look(edges, x, z, true, far)
		for x in size.x:
			for z in size.y:
				_look(edges, x, z, false, far)

	var opened := {}
	for exit: Dictionary in data.get("exits", []):
		if exit.get("side"):
			continue
		var at := cell(exit.at)
		var best := {}
		var least := INF
		for edge in edges:
			var away := absf(at.y - edge.z if edge.along_x else at.x - edge.x)
			var beside: float = at.x - edge.x if edge.along_x else at.y - edge.z
			if away > 1 or beside < 0 or beside >= 1:
				continue
			# At the end of a passage, the end is where one walks straight on.
			var back := 1 if edge.far else -2
			if not (_ground(edge.x, edge.z + back) if edge.along_x else _ground(edge.x + back, edge.z)).get("walk", false):
				away += 10
			if away < least - 0.000000001:
				best = edge
				least = away
		if best:
			var width := int(exit.get("width", 3))
			var first := floori((at.x if best.along_x else at.y) - width / 2.0 + 0.5)
			for i in range(first, first + width):
				opened[_edge_name({"x": i, "z": best.z, "along_x": true, "far": best.far} if best.along_x else {"x": best.x, "z": i, "along_x": false, "far": best.far})] = true

	var built := things.filter(func(thing: Dictionary) -> bool: return thing.get("wall") == "in" and not thing.get("shuts"))
	var closed := {}                       # by edge: "wall", "in" for something built into it, "open" at an exit, "none" where no piece is named
	var steps := {}
	for edge in edges:
		var key := _edge_name(edge)
		var step: int = steps.get(_edge_name(edge, -1), -1) + 1
		steps[key] = step
		var of: Variant = edge.wall.get("far" if edge.far else "near", [])
		var list: Array = [of] if of is String else of
		closed[key] = "in" if built.any(_fills.bind(edge)) else "open" if opened.has(key) else "wall" if list else "none"
		if closed[key] == "wall":
			out.append(_piece("wall" if edge.far else "edge", "far" if edge.far else "near", list[step % list.size()], edge.x, edge.z, not edge.along_x))
	var posts := {}
	for edge in edges:
		var corner: Variant = edge.wall.get("corner")
		var state: String = closed[_edge_name(edge)]
		var before: Variant = closed.get(_edge_name(edge, -1))
		var after: Variant = closed.get(_edge_name(edge, 1))
		if not edge.far:
			if edge.wall.has("nearCorner") and state == "wall":
				for one in _low_ends(edge, before, after, closed):
					if not _ends.has(one.id):
						_ends[one.id] = true
						out.append(one)
			continue
		if not corner or state == "open":
			continue
		var ends: Array[Vector2] = []
		var turned: Dictionary = edge.merged({"along_x": not edge.along_x}, true)
		if before == null and closed.has(_edge_name(turned)) and _ground(edge.x - 1, edge.z - 1).has("wall"):
			ends.append(Vector2(edge.x, edge.z))
		elif state == "wall" and (before == null or before == "open"):
			ends.append(Vector2(edge.x, edge.z) + (Vector2(0.5, 0) if edge.along_x else Vector2(0, 0.5)))
		if state == "wall" and (after == null or after == "open"):
			ends.append(Vector2(edge.x, edge.z) + (Vector2(1, 0) if edge.along_x else Vector2(0, 1)))
		for at in ends:
			if not posts.has(at):
				posts[at] = true
				out.append(_piece("post", "corner", corner, at.x, at.y, false))
	return out


## What closes a low wall before and after this cell of it. Two that meet share one piece. One that runs into a tall wall needs none.
func _low_ends(edge: Dictionary, before: Variant, after: Variant, closed: Dictionary) -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	var kind: String = edge.wall.nearCorner
	var joins := func(next: Variant) -> bool: return next == "wall" or next == "in"
	var across := func(by: int, back: int, far: bool) -> Variant:
		return closed.get(_edge_name({"x": edge.x + (by if edge.along_x else back), "z": edge.z + (back if edge.along_x else by), "along_x": not edge.along_x, "far": far}))
	var first: Variant = across.call(0, 0, false)
	var last: Variant = across.call(1, -1, false)
	if before == "open" or not (joins.call(before) or first == "in" or joins.call(across.call(0, -1, true))):
		out.append(_piece("turn" if before != "open" and first == "wall" else "stop", "near", kind, edge.x, edge.z, false))
	if after != "open" and (joins.call(after) or last == "in" or joins.call(across.call(1, 0, true))):
		return out
	if after == "open" or last != "wall":
		var long := 0.0
		for box: Array in data.kinds[kind].covers:
			long = maxf(long, box[2 if edge.along_x else 3])
		var short := roundf((1 - long) * 100) / 100
		out.append(_piece("end", "near", kind, edge.x + (short if edge.along_x else 0.0), edge.z + (0.0 if edge.along_x else short), false))
	else:
		var x: int = edge.x + (1 if edge.along_x else 0)
		var z: int = edge.z + (0 if edge.along_x else 1)
		if _ground(x, z).has("wall"):
			out.append(_piece("turn", "near", kind, x, z, false))
	return out


func _ground(x: int, z: int) -> Dictionary:
	return data.ground.kinds.get(ground_at(Vector2(x, z)), {})


func _look(edges: Array[Dictionary], x: int, z: int, along_x: bool, far: bool) -> void:
	var here := _ground(x, z)
	if here.has("wall") or not (here.get("walk", false) or here.has("color") or here.get("open", false)):
		return
	var step := -1 if far else 1
	var behind := _ground(x, z + step) if along_x else _ground(x + step, z)
	if behind.has("wall"):
		edges.append({"x": x if along_x or far else x + 1, "z": z + 1 if along_x and not far else z, "along_x": along_x, "far": far, "wall": behind.wall})


static func _edge_name(edge: Dictionary, by := 0) -> String:
	return "%s %s %d %d" % [edge.far, edge.along_x, edge.x + (by if edge.along_x else 0), edge.z + (0 if edge.along_x else by)]


## Whether something built into the wall takes up at least half of this cell of it.
static func _fills(thing: Dictionary, edge: Dictionary) -> bool:
	if thing.flip == edge.along_x or absf(thing.at.x - edge.x if thing.flip else thing.at.y - edge.z) > 0.25:
		return false
	var from: float = thing.block[2] if thing.flip else thing.block[0]
	var to: float = thing.block[3] if thing.flip else thing.block[1]
	var start: int = edge.z if thing.flip else edge.x
	return minf(1, to - start) - maxf(0, from - start) >= 0.5


func _piece(id: String, wall: String, kind: String, x: float, z: float, flip: bool) -> Dictionary:
	var text := func(v: float) -> String: return str(int(v)) if v == floorf(v) else str(v)
	var one := _thing({"id": "%s:%s,%s%s" % [id, text.call(x), text.call(z), ":z" if flip else ""], "kind": kind, "at": [x, z], "flip": flip})
	one.wall = wall
	return one


func _add_thing(thing: Dictionary) -> void:
	for box: Rect2 in thing.covers:
		var tops := []            # a statue stands as high as a wall, the plinth around it does not
		for part: Dictionary in thing.get("parts", []):
			var b := _part_box(part, thing.at, thing.flip)
			var top := box.intersection(Rect2(b[0], b[2], b[1] - b[0], b[3] - b[2]))
			if top.has_area():
				tops.append([top, b[5]])
		_add_solid(thing.id, box, tops if tops else [[box, thing.height]])


func _add_solid(id: String, box: Rect2, tops: Array) -> void:
	_walls[id] = true
	for z in range(maxi(0, floori(box.position.y) - 2), mini(size.y, ceili(box.end.y) + 2)):
		for x in range(maxi(0, floori(box.position.x) - 2), mini(size.x, ceili(box.end.x) + 2)):
			_near[z * size.x + x].append([id, box, tops])


## Whether a line on the floor leads through a box. Touching it does not count.
static func _through(box: Rect2, at: Vector2, step: Vector2) -> bool:
	var first := 0.0
	var last := 1.0
	for i in 2:
		if absf(step[i]) < 0.000001:
			if at[i] <= box.position[i] or at[i] >= box.end[i]:
				return false
			continue
		var a := (box.position[i] - at[i]) / step[i]
		var b := (box.end[i] - at[i]) / step[i]
		first = maxf(first, minf(a, b))
		last = minf(last, maxf(a, b))
	return last - first > 0.000001


## How many cells of a line lead through rock as tall as this. The low wall towards the player only leaves the
## view open: one reaches over a corner of it, not into the next room.
func _rock_on(at: Vector2, step: Vector2, up: float) -> float:
	if _rock.is_empty():
		return 0.0
	var n := ceili(step.length() * 4)
	var rock := 0
	for i in n:
		if _rock.get(ground_at(at + step * (i + 0.5) / n), -1.0) >= up:
			rock += 1
	return rock * step.length() / n if n else 0.0


func _solids_near(at: Vector2) -> Array:
	if at.x < 0 or at.y < 0 or at.x >= size.x or at.y >= size.y:
		return []
	var all := _near[floori(at.y) * size.x + floori(at.x)]
	return all if _open.is_empty() else all.filter(func(solid: Array) -> bool: return not _open.has(solid[0]))


func _grid(radius: float) -> AStarGrid2D:
	if not _ways.has(radius):
		var grid := AStarGrid2D.new()
		grid.region = Rect2i(Vector2i.ZERO, size * FINE)
		grid.diagonal_mode = AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
		grid.update()
		for z in grid.region.size.y:
			for x in grid.region.size.x:
				grid.set_point_solid(Vector2i(x, z), not has_room((Vector2(x, z) + Vector2(0.5, 0.5)) / FINE, radius))
		_ways[radius] = grid
	return _ways[radius]


func _clear(a: Vector2, b: Vector2, radius: float) -> bool:
	var n := ceili(a.distance_to(b) / 0.12)
	for i in range(1, n):
		if not has_room(a.lerp(b, float(i) / n), radius):
			return false
	return true


## The nearest open path cell, and for a body only one it can walk to in a straight line.
func _open_near(grid: AStarGrid2D, at: Vector2, body := 0.0) -> Vector2i:
	var middle := Vector2i((at * FINE).floor())
	var best := Vector2i(-1, -1)
	var far := INF
	for z in range(-10, 11):
		for x in range(-10, 11):
			var p := middle + Vector2i(x, z)
			var d := float(x * x + z * z)
			if d < far and grid.is_in_boundsv(p) and not grid.is_point_solid(p) and (body <= 0 or _clear(at, (Vector2(p) + Vector2(0.5, 0.5)) / FINE, body)):
				far = d
				best = p
	return best


func _rect_of(b: Array) -> Rect2:
	const more := 0.5            # a painter goes a little past the shape
	var from := Vector2((b[0] - b[3] - more) * tile / 2, (b[0] + b[2]) * tile / 4 - (b[5] + more) * rise)
	return Rect2(from, Vector2((b[1] - b[2] + more) * tile / 2, (b[1] + b[3] + more) * tile / 4 - b[4] * rise) - from)


## Its picture is wider than its foot: eaves, a crown, a banner. The shape says how far it reaches.
static func _reach_of(one: Dictionary, foot: Vector2, flip: bool, block: Array) -> Array:
	var out := block.duplicate()
	for part: Dictionary in one.get("parts", []):
		var box := _part_box(part, foot, flip)
		out = [minf(out[0], box[0]), maxf(out[1], box[1]), minf(out[2], box[2]), maxf(out[3], box[3]), 0.0, maxf(out[5], box[5])]
	return out


## The box around a part of a thing's shape, from the floor up, where the thing stands.
static func _part_box(part: Dictionary, foot: Vector2, flip: bool) -> Array:
	var p: Array = part.get("box", [])
	if not p:
		var s: Dictionary = part.values().filter(func(v: Variant) -> bool: return v is Dictionary)[0]
		var at: Array = s.get("at", [0.0, 0.0])
		var r: float = s.get("r", 0.0)
		var x: Array = s.get("x", [at[0] - r, at[0] + r])
		var z: Array = s.get("z", [at[0] - r, at[0] + r] if s.has("x") else [at[1] - r, at[1] + r])
		p = [x[0], x[1], 0.0, s.y[1] if s.has("y") else at[1] + r, z[0], z[1]]
	var wide := [p[4], p[5], p[0], p[1]] if flip else [p[0], p[1], p[4], p[5]]
	return [foot.x + wide[0], foot.x + wide[1], foot.y + wide[2], foot.y + wide[3], 0.0, p[3]]


func _pair_up() -> void:
	var ranks := things.map(_rank)
	var by := range(things.size())
	by.sort_custom(func(a: int, b: int) -> bool:
		var left: float = things[a].rect.position.x
		var other: float = things[b].rect.position.x
		return left < other or (left == other and a < b))
	for p in by.size():
		var a := things[by[p]]
		for q in range(p + 1, by.size()):
			var b := things[by[q]]
			if b.rect.position.x >= a.rect.end.x:
				break
			if not a.rect.intersects(b.rect):
				continue
			var over: bool
			var mine: int = ranks[by[p]]
			var other: int = ranks[by[q]]
			if mine and other and mine != other and _crosses(a.block, b.block):
				over = mine > other
			else:
				over = b.flat if a.flat != b.flat else _nearer(_part_at(a, b.block), _part_at(b, a.block))
			if over:
				a.behind.append(by[q])
			else:
				b.behind.append(by[p])


## Among the pieces of a wall: which of two that are built into each other shows whole.
func _rank(thing: Dictionary) -> int:
	match thing.get("wall"):
		"corner": return 4
		"far": return 3
		"near": return 2 if _ends.has(thing.id) else 1
	return 0


## Whether two pieces stand on the same bit of floor.
static func _crosses(a: Array, b: Array) -> bool:
	return minf(a[1], b[1]) - maxf(a[0], b[0]) > 0.001 and minf(a[3], b[3]) - maxf(a[2], b[2]) > 0.001


## Whether `a` stands before `b`: apart along one axis first, then above, then by the middle.
static func _nearer(a: Array, b: Array) -> bool:
	const E := 0.0001
	if a[0] >= b[1] - E and b[2] < a[3] - E: return true
	if b[0] >= a[1] - E and a[2] < b[3] - E: return false
	if a[2] >= b[3] - E and b[0] < a[1] - E: return true
	if b[2] >= a[3] - E and a[0] < b[1] - E: return false
	if a[4] >= b[5] - E: return true
	if b[4] >= a[5] - E: return false
	return a[0] + a[1] + a[2] + a[3] > b[0] + b[1] + b[2] + b[3] + E


## Something curved is judged by its part at the other one's place on screen.
static func _part_at(one: Dictionary, other: Array) -> Array:
	if one.blocks.size() < 2:
		return one.block
	var at: float = other[0] + other[1] - other[2] - other[3]
	var best: Array = one.blocks[0]
	for part: Array in one.blocks:
		if absf(part[0] + part[1] - part[2] - part[3] - at) < absf(best[0] + best[1] - best[2] - best[3] - at):
			best = part
	return best
