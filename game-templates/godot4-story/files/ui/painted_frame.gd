extends Container
## A painted plate, such as a panel, a sign, a pill or a key cap, and what lies on it. The plate keeps the size it has in the design and
## its painted shape. Letters and icons have their size in the design too, and get smaller only until they are clear of the frame. The
## picture is measured, so there are no numbers to guess.
##
##	const PaintedFrame := preload("res://ui/painted_frame.gd")
##	var lap := PaintedFrame.around(load("res://art/ui/pill.png"), "Lap 1", Vector2(144, 52)) # always this size
##	lap.content.text = "Lap 100"
##	var goods := PaintedFrame.around(load("res://art/ui/pill.png"), row, Vector2(0, 36)) # always this high, as wide as the row of
##	                                                                                      # icons and numbers (an HBoxContainer) needs
##	goods.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN # at the left of its column. Without this in the middle, where it moves
##	                                                        # whenever the column gets wider.
##	var page := PaintedFrame.around(load("res://art/ui/panel.png"), lines) # as large as what is in it
##
## What should fill the plate, such as a list that scrolls, has SIZE_EXPAND_FILL. A Button takes `look(picture, height)` as its "normal",
## "hover", "pressed" and "disabled".

const LEAST := 16 # smaller letters are hard to read, and the game says so in its output
const AIR := Vector2(0.15, 0.02) # what stays free between the frame and what lies on the plate, as a part of its height
const SMALL := 96 # the picture is measured on a copy this large
const STEP := 24 # so much darker or lighter is a frame and no grain of wood

static var _measured := {}

var content: Control
var _plate: Dictionary
var _wish: Vector2
var _letters := 0 # of a single text, as large as they may get
var _said := ""


## `on_it` is a text or a Control. `wish` is the size in the design. An axis that is 0 follows what lies on the plate.
static func around(picture: Texture2D, on_it: Variant, wish := Vector2.ZERO, letters := 28) -> Container:
	var plate: Container = new()
	plate._plate = _measure(picture)
	for side in 4:
		plate._plate.box.set_texture_margin(side, plate._plate.corners[side])
	plate._wish = wish
	if on_it is Control:
		plate.content = on_it
	else:
		plate.content = Label.new()
		plate.content.text = str(on_it)
		plate.content.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		plate.content.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		plate.content.add_theme_font_size_override("font_size", letters)
	if plate.content is Label:
		plate._letters = plate.content.get_theme_font_size("font_size")
	# In a row or a column it keeps its shape instead of being pulled to the height of its neighbours.
	plate.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	plate.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	plate.add_child(plate.content)
	return plate


## The same picture for a Button that is about `height` high. It grows with its text.
static func look(picture: Texture2D, height := 0.0) -> StyleBoxTexture:
	var plate := _measure(picture)
	var image: Image = plate.image
	var shown := minf(1.0, height / image.get_height()) if height > 0 else 1.0
	if shown < 1.0:
		image = image.duplicate()
		image.resize(maxi(1, roundi(image.get_width() * shown)), maxi(1, roundi(image.get_height() * shown)), Image.INTERPOLATE_LANCZOS)
	var box := StyleBoxTexture.new()
	box.texture = ImageTexture.create_from_image(image)
	for side in 4:
		box.set_texture_margin(side, plate.corners[side] * shown)
		box.set_content_margin(side, (plate.room[side] + plate.image.get_height() * AIR[side % 2]) * shown)
	return box


func _get_minimum_size() -> Vector2:
	return _fit(_wish).size if content else Vector2.ZERO


func _notification(what: int) -> void:
	if not content:
		return
	match what:
		NOTIFICATION_SORT_CHILDREN:
			_lay()
		NOTIFICATION_DRAW:
			var shown: float = _fit(size).shown
			# The picture is drawn smaller than it was painted, so its rim gets thinner with it.
			draw_set_transform(Vector2.ZERO, 0, Vector2(shown, shown))
			draw_style_box(_plate.box, Rect2(Vector2.ZERO, size / shown))


func _lay() -> void:
	var fit := _fit(size)
	var room: Rect2 = fit.room
	var by: float = fit.by
	if _letters:
		content.add_theme_font_size_override("font_size", maxi(1, floori(_letters * by)))
		content.autowrap_mode = TextServer.AUTOWRAP_WORD if fit.broken else TextServer.AUTOWRAP_OFF
		by = 1.0
	content.scale = Vector2(by, by)
	var needs := content.get_combined_minimum_size()
	var across: bool = content.size_flags_horizontal & SIZE_EXPAND or fit.broken or content is RichTextLabel
	content.size = Vector2(room.size.x / by if across else needs.x, room.size.y / by if content.size_flags_vertical & SIZE_EXPAND else needs.y)
	content.position = room.position + (room.size - content.size * by) / 2
	_say(fit.by)
	queue_redraw()


## How large the picture is drawn, where its free middle is and how large what lies on it can be, for a plate of this size.
func _fit(wish: Vector2) -> Dictionary:
	var painted: Vector2 = _plate.image.get_size()
	var edge := Vector2(_plate.room[0] + _plate.room[2], _plate.room[1] + _plate.room[3]) + 2 * AIR * painted.y
	var ends := Vector2(_plate.corners[0] + _plate.corners[2], _plate.corners[1] + _plate.corners[3])
	var needs := _needs(1.0)
	var by := 1.0
	var shown := 1.0
	var whole := wish
	var broken := false
	# A few rounds, because smaller things need a smaller plate, and that has a thinner rim.
	for i in 6:
		shown = minf(1.0, wish.y / painted.y if wish.y > 0 else needs.y / maxf(1.0, painted.y - edge.y))
		if wish.x > 0:
			shown = minf(shown, wish.x / maxf(ends.x, 1.0))
		var room := wish - edge * shown
		var next := 1.0
		if wish.x > 0:
			next = minf(next, room.x / maxf(1.0, _needs(1.0).x))
		if wish.y > 0:
			next = minf(next, room.y / maxf(1.0, _needs(1.0).y))
		by = clampf(next, 0.05, 1.0)
		needs = _needs(by)
		# A single text goes on in a second line before it is too small to read.
		if _letters and _letters * by < LEAST and minf(wish.x, wish.y) > 0 and _lines(LEAST, room.x).y <= room.y and _lines(LEAST, room.x).x <= room.x:
			by = float(LEAST) / _letters
			broken = true
		if wish.y > 0:
			break
	# Never narrower than it was painted: a square key cap stays square.
	var least := minf(painted.x, painted.y) * shown
	if wish.x <= 0:
		whole.x = ceilf(maxf(needs.x + edge.x * shown, least))
	if wish.y <= 0:
		whole.y = ceilf(maxf(needs.y + edge.y * shown, least if wish.x <= 0 else 0.0))
	var from := (Vector2(_plate.room[0], _plate.room[1]) + AIR * painted.y) * shown
	return {"size": whole, "shown": shown, "by": by, "broken": broken, "room": Rect2(from, (whole - edge * shown).max(Vector2.ONE))}


func _needs(by: float) -> Vector2:
	if not _letters:
		return (content.get_combined_minimum_size() - Vector2(0, _empty(content))) * by
	return _lines(maxi(1, floori(_letters * by)), -1)


func _lines(letters: int, width: float) -> Vector2:
	return content.get_theme_font("font").get_multiline_string_size(content.text, HORIZONTAL_ALIGNMENT_LEFT, width, letters) - Vector2(0, letters * 0.3)


## A line is a third higher than its letters. What is empty above and below them needs no room.
func _empty(one: Control) -> float:
	if one is Label:
		return one.get_theme_font_size("font_size") * 0.3
	var inside: Array[Node] = one.get_children().filter(func(child: Node) -> bool: return child is Control and child.visible)
	if one is HBoxContainer and inside:
		return one.get_combined_minimum_size().y - inside.map(func(child: Control) -> float: return child.get_combined_minimum_size().y - _empty(child)).max()
	if one is VBoxContainer and inside:
		return (_empty(inside[0]) + _empty(inside[-1])) / 2
	return 0.0


func _say(by: float) -> void:
	if by >= 1.0:
		return
	var all: Array[Node] = content.find_children("*", "Label", true, false)
	all.append(content)
	for one in all:
		if one is Label and one.text:
			var letters: float = _letters * by if _letters else one.get_theme_font_size("font_size") * by
			if letters < LEAST and one.text != _said:
				_said = one.text
				push_warning("\"%s\" has letters of %d px on its plate. Make it shorter, or put less on the plate." % [one.text, letters])
				return


## What the picture says about itself: `image` without the empty rim around it, where that began (`at`), and from its left, top,
## right and bottom side how far the frame reaches (`room`) and what may not be stretched (`corners`).
static func _measure(picture: Texture2D) -> Dictionary:
	if _measured.has(picture):
		return _measured[picture]
	var image := picture.get_image()
	if image.is_compressed():
		image.decompress()
	image.convert(Image.FORMAT_RGBA8)
	var used := _seen(image)
	image = image.get_region(used)
	var short := mini(used.size.x, used.size.y)
	var smooth := image.duplicate() # drawn smaller without losing its thin lines
	smooth.generate_mipmaps()
	var box := StyleBoxTexture.new()
	box.texture = ImageTexture.create_from_image(smooth)
	var known := {"image": image, "box": box, "at": used.position, "room": [0, 0, 0, 0], "corners": [short / 3, short / 3, short / 3, short / 3]}
	_measured[picture] = known
	var small: Image = image.duplicate()
	var by := maxf(1.0, maxi(used.size.x, used.size.y) / float(SMALL))
	small.premultiply_alpha()
	small.resize(maxi(1, roundi(used.size.x / by)), maxi(1, roundi(used.size.y / by)), Image.INTERPOLATE_TRILINEAR)
	var w := small.get_width()
	var h := small.get_height()
	if w < 8 or h < 6:
		return known
	var cells := small.get_data()
	var rope := _board(cells, w, h)
	var board := cells.duplicate()
	for y in h:
		if y < rope.x or y > rope.y:
			for x in w:
				board[(y * w + x) * 4 + 3] = 0
	var mid := _calm(cells, w, Rect2i(0, rope.x, w, rope.y - rope.x + 1))
	var thick := [_frame(board, w, h, mid, false, -1), _frame(board, w, h, mid, true, -1), _frame(board, w, h, mid, false, 1), _frame(board, w, h, mid, true, 1)]
	var free := _free(board, w, h, thick)
	var room := _largest_box(free, w, h)
	# Letters leave a little room above and below them, so only the middle of the height has to keep off round corners.
	var slack := roundi((room.size.y - 1) * 0.14)
	var rows := range(room.position.y + slack, room.end.y - slack)
	while room.position.x > 0 and rows.all(func(y: int) -> bool: return free[y * w + room.position.x - 1] == 1):
		room = room.grow_side(SIDE_LEFT, 1)
	while room.end.x < w and rows.all(func(y: int) -> bool: return free[y * w + room.end.x] == 1):
		room = room.grow_side(SIDE_RIGHT, 1)
	if room.get_area() < w * h * 0.24:
		push_warning("%s has no free middle to put words in." % picture.resource_path)
		return known
	var across := _grows(cells, w, h, mid.x, true)
	var down := _grows(cells, w, h, mid.y, false)
	var to := Vector2(used.size) / Vector2(w, h)
	known.room = [ceili(room.position.x * to.x), ceili(room.position.y * to.y), ceili((w - room.end.x) * to.x), ceili((h - room.end.y) * to.y)]
	known.corners = [ceili(across.x * to.x), ceili(down.x * to.y), ceili((w - 1 - across.y) * to.x), ceili((h - 1 - down.y) * to.y)]
	return known


static func _seen(image: Image) -> Rect2i:
	var mask := BitMap.new()
	mask.create_from_image_alpha(image, 0.5)
	var used := Rect2i()
	for polygon in mask.opaque_to_polygons(Rect2i(Vector2i.ZERO, image.get_size()), 1.0):
		for point in polygon:
			used = Rect2i(Vector2i(point), Vector2i.ZERO) if used == Rect2i() else used.expand(Vector2i(point))
	return used if used.has_area() else Rect2i(Vector2i.ZERO, image.get_size())


# The first and the last row of the board itself, without the ropes it hangs on or the post it stands on: there the picture gets much
# narrower at once. A round plate does so little by little.
static func _board(cells: PackedByteArray, w: int, h: int) -> Vector2i:
	var filled := range(h).map(func(y: int) -> int: return range(w).filter(func(x: int) -> bool: return cells[(y * w + x) * 4 + 3] >= 128).size())
	var widest: int = filled.max()
	var from := 0
	var a := 0
	var b := -1
	for y in h:
		if filled[y] < widest * 0.7:
			from = y + 1
		elif y - from > b - a:
			a = from
			b = y
	if a >= 3 and filled[a - 3] <= widest * 0.45:
		while filled[a - 1] >= widest * 0.5:
			a -= 1
	else:
		a = 0
	if b + 3 < h and filled[b + 3] <= widest * 0.45:
		while filled[b + 1] >= widest * 0.5:
			b += 1
	else:
		b = h - 1
	return Vector2i(a, b) if b - a >= (h - 1) * 0.3 else Vector2i(0, h - 1) # several things in one picture are no plate


# The middle, but not the gap between two planks: the column and the row there whose colour is the usual one.
static func _calm(cells: PackedByteArray, w: int, board: Rect2i) -> Vector2i:
	var mid := (board.position + board.end - Vector2i.ONE) / 2
	var quarter := board.size / 4
	var usual := []
	for c in 3:
		var all := []
		for y in range(board.position.y + quarter.y, board.end.y - quarter.y):
			for x in range(board.position.x + quarter.x, board.end.x - quarter.x):
				all.append(cells[(y * w + x) * 4 + c])
		all.sort()
		usual.append(all[all.size() / 2] if all else 0)
	var found := mid
	for axis in 2:
		var least := INF
		var reach := mini(4, board.size.x / 16 if axis == 0 else board.size.y / 8)
		for i in reach * 2 + 1:
			var by := (i + 1) / 2 * (1 if i % 2 == 0 else -1)
			var sum := 0.0
			for along in range(-quarter[1 - axis], quarter[1 - axis] + 1):
				var at := (mid.y + along) * w + mid.x + by if axis == 0 else (mid.y + by) * w + mid.x + along
				for c in 3:
					sum += absi(cells[at * 4 + c] - usual[c])
			if i == 0:
				sum *= 0.7
			if sum < least:
				least = sum
				found[axis] = mid[axis] + by
	return found


static func _off(cells: PackedByteArray, a: int, b: int) -> int:
	return maxi(maxi(absi(cells[a * 4] - cells[b * 4]), absi(cells[a * 4 + 1] - cells[b * 4 + 1])), maxi(absi(cells[a * 4 + 2] - cells[b * 4 + 2]), absi(cells[a * 4 + 3] - cells[b * 4 + 3])))


# How thick the frame is on one side: rays go from the middle outwards until the colour changes. A gap between two planks is passed,
# because behind it comes the same wood again. Each ray counts from where the plate ends for it, so a side may be round.
static func _frame(cells: PackedByteArray, w: int, h: int, from: Vector2i, upright: bool, by: int) -> int:
	var length := h if upright else w
	var mid := from.x if upright else from.y
	var start := from.y if upright else from.x
	var span := int((w if upright else h) * 0.22)
	var found := []
	for i in range(mid - span, mid + span + 1):
		var step := (w if upright else 1) * by
		var first := start * w + i if upright else i * w + start
		var last := first + step * ((length - 1 - start) if by > 0 else start)
		while last != first and cells[last * 4 + 3] < 128:
			last -= step
		var at := first
		var free := first
		while true:
			while at != last and _off(cells, free, at + step) <= STEP:
				at += step
				if absi(at - free) > 2 * absi(step):
					free += step
			# `at` is the last free cell. Does the same colour come again and stay for a while?
			var same := 0
			var on := at + step
			while (last - on) * by >= 0 and same < length * 0.1:
				same = same + 1 if _off(cells, at, on) <= STEP else 0
				on += step
			if same < length * 0.1:
				break
			at = on - step
			free = at
		found.append(absi(last - at) / absi(step))
	found.sort()
	return found[found.size() / 2]


# Free is what lies further from the outside than the frame is thick, in every direction.
static func _free(cells: PackedByteArray, w: int, h: int, thick: Array) -> PackedByteArray:
	var free := PackedByteArray()
	free.resize(w * h)
	var thin: int = thick.min()
	var wide := w + 2
	var far := PackedFloat32Array()
	far.resize(wide * (h + 2)) # one empty cell all around
	for y in h:
		for x in w:
			if cells[(y * w + x) * 4 + 3] >= 128:
				var i := (y + 1) * wide + x + 1
				far[i] = minf(minf(far[i - 1], far[i - wide]) + 1.0, minf(far[i - wide - 1], far[i - wide + 1]) + 1.4142)
	for y in range(h - 1, -1, -1):
		for x in range(w - 1, -1, -1):
			var i := (y + 1) * wide + x + 1
			if far[i] > 0:
				far[i] = minf(far[i], minf(minf(far[i + 1], far[i + wide]) + 1.0, minf(far[i + wide + 1], far[i + wide - 1]) + 1.4142))
			free[y * w + x] = 1 if far[i] > thin else 0
	for y in h:
		var a := 0
		var b := w - 1
		while a < w and cells[(y * w + a) * 4 + 3] < 128:
			a += 1
		while b > a and cells[(y * w + b) * 4 + 3] < 128:
			b -= 1
		for x in w:
			if x < a + thick[0] or x > b - thick[2]:
				free[y * w + x] = 0
	for x in w:
		var a := 0
		var b := h - 1
		while a < h and cells[(a * w + x) * 4 + 3] < 128:
			a += 1
		while b > a and cells[(b * w + x) * 4 + 3] < 128:
			b -= 1
		for y in h:
			if y < a + thick[1] or y > b - thick[3]:
				free[y * w + x] = 0
	return free


# Each row in turn is the lowest one of the box, and `tall` says how far up a column is free from there.
static func _largest_box(free: PackedByteArray, w: int, h: int) -> Rect2i:
	var best := Rect2i()
	var tall := PackedInt32Array()
	tall.resize(w + 1)
	for y in h:
		var open: Array[Vector2i] = []
		for x in w + 1:
			if x < w:
				tall[x] = tall[x] + 1 if free[y * w + x] else 0
			var from := x
			while open and open[-1].y >= tall[x]:
				var one: Vector2i = open.pop_back()
				from = one.x
				if one.y * (x - from) > best.get_area():
					best = Rect2i(from, y - one.y + 1, x - from, one.y)
			open.append(Vector2i(from, tall[x]))
	return best


# What can grow looks the same all along: from the middle outwards until a column or a row looks different.
static func _grows(cells: PackedByteArray, w: int, h: int, mid: int, upright: bool) -> Vector2i:
	var length := w if upright else h
	# A thin curl in a corner changes few cells of a column, but those a lot, so they are counted as well (y).
	var other := func(at: int) -> Vector2:
		var sum := Vector2.ZERO
		for i in (h if upright else w):
			var by := _off(cells, i * w + at, i * w + mid) if upright else _off(cells, at * w + i, mid * w + i)
			sum += Vector2(mini(80, by), 1 if by > STEP * 2 else 0)
		return Vector2(sum.x / (h if upright else w), sum.y)
	var most := Vector2.ZERO
	for i in range(-int(length * 0.1), int(length * 0.1) + 1):
		most = most.max(other.call(mid + i))
	most = Vector2(most.x * 1.5 + 5, most.y + 1)
	var a := mid
	var b := mid
	while a > 0 and other.call(a - 1).max(most) == most:
		a -= 1
	while b < length - 1 and other.call(b + 1).max(most) == most:
		b += 1
	return Vector2i(a, b)
