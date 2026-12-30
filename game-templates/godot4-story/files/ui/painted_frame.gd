extends RefCounted
## Painted panels, cards and buttons, and words that stay inside their frame. The picture is measured: how far
## its corners reach and where its free middle begins, so there are no numbers to guess.
##
## A plate that grows with what is in it. Its corners keep their size, only the plain middle grows:
##
##	const PaintedFrame := preload("res://ui/painted_frame.gd")
##	var box := PanelContainer.new()
##	box.add_theme_stylebox_override("panel", PaintedFrame.look(load("res://art/ui/panel.png")))
##	box.add_child(lines) # a VBoxContainer with one Label for each line
##
## A plate that has one shape and size, such as a sign or an illustrated button. Its words lie in the free
## middle, and when they are too long the letters get smaller, also after a new text:
##
##	var day := PaintedFrame.words(plate, "Day 1", 28) # plate: a TextureRect or a TextureButton
##	day.text = "Day 100"
##
## A Button takes a look under "normal", "hover", "pressed" and "disabled".

const SMALL := 96 # the picture is measured on a copy this large
const STEP := 24 # so much darker or lighter is a frame and no grain of wood

static var _measured := {}


## `shown`: how big the border is drawn. 0.5 suits a picture painted at twice the size.
## `air`: the room between the frame and what is in it.
static func look(picture: Texture2D, shown := 1.0, air := 6.0) -> StyleBoxTexture:
	var plate := _measure(picture)
	var image: Image = plate.image
	if shown != 1.0:
		image = image.duplicate()
		var size := (Vector2(image.get_size()) * shown).round().max(Vector2.ONE)
		image.resize(int(size.x), int(size.y), Image.INTERPOLATE_LANCZOS if shown < 1.0 else Image.INTERPOLATE_NEAREST)
	var box := StyleBoxTexture.new()
	box.texture = ImageTexture.create_from_image(image)
	for side in 4:
		# Corners that met in the middle would leave nothing to grow.
		var length: float = image.get_width() if side % 2 == 0 else image.get_height()
		box.set_texture_margin(side, clampf(plate.corners[side] * shown, 1.0, maxf(1.0, length / 2.0 - 1.0)))
		box.set_content_margin(side, plate.room[side] * shown + (air if side % 2 == 0 else air / 3.0))
	return box


## A Label in the free middle of `plate`. `largest` is the size of its letters when there is room enough, `least` the smallest
## a player can read: a text that needs smaller ones has to be shorter, and the game says so in its output.
static func words(plate: Control, text: String, largest := 28, least := 16) -> Label:
	var label := Label.new()
	label.text = text
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.autowrap_mode = TextServer.AUTOWRAP_WORD
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	plate.add_child(label)
	var said := [""]
	var fit := func() -> void:
		said[0] = label.text
		_fit(plate, label, largest, least)
	plate.resized.connect(fit)
	label.draw.connect(func() -> void: # a new text
		if label.text != said[0]:
			fit.call_deferred())
	fit.call_deferred()
	return label


static func _fit(plate: Control, label: Label, largest: int, least: int) -> void:
	var picture: Texture2D = plate.texture_normal if plate is TextureButton else plate.texture
	var known := _measure(picture)
	var whole := Vector2(picture.get_size())
	var drawn := plate.size
	# A picture that keeps its shape does not fill its box.
	if plate.stretch_mode == (TextureButton.STRETCH_KEEP_ASPECT_CENTERED if plate is TextureButton else TextureRect.STRETCH_KEEP_ASPECT_CENTERED):
		drawn = whole * minf(plate.size.x / whole.x, plate.size.y / whole.y)
	var by := drawn / whole
	var room := Rect2(known.at.x + known.room[0], known.at.y + known.room[1], known.image.get_width() - known.room[0] - known.room[2], known.image.get_height() - known.room[1] - known.room[3])
	room = Rect2((plate.size - drawn) / 2 + room.position * by, room.size * by)
	# A line is a third higher than its letters, and that rim may lie on the frame.
	var fits := func(size: int, width: float) -> bool:
		var needs := _needs(label, size, width)
		return needs.x <= room.size.x and needs.y - size * 0.35 <= room.size.y
	# In one line as long as the letters stay two thirds as large, then in as many as there is room for.
	var size := largest
	while size > maxi(least, largest * 2 / 3) and not fits.call(size, -1):
		size -= 1
	if not fits.call(size, -1):
		size = largest
		while size > least and not fits.call(size, room.size.x):
			size -= 1
		if not fits.call(size, room.size.x):
			push_warning("\"%s\" does not fit its plate with letters of %d px. Make it shorter or the plate larger." % [label.text, least])
	label.add_theme_font_size_override("font_size", size)
	label.size = Vector2(room.size.x, maxf(room.size.y, _needs(label, size, room.size.x).y))
	label.position = room.position + (room.size - label.size) / 2


static func _needs(label: Label, size: int, width: float) -> Vector2:
	return label.get_theme_font("font").get_multiline_string_size(label.text, HORIZONTAL_ALIGNMENT_CENTER, width, size)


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
	var known := {"image": image, "at": used.position, "room": [0, 0, 0, 0], "corners": [short / 3, short / 3, short / 3, short / 3]}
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
	var thick := [_frame(cells, w, h, false, -1), _frame(cells, w, h, true, -1), _frame(cells, w, h, false, 1), _frame(cells, w, h, true, 1)]
	var free := _free(cells, w, h, thick)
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
	var across := _grows(cells, w, h, true)
	var down := _grows(cells, w, h, false)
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


static func _off(cells: PackedByteArray, a: int, b: int) -> int:
	return maxi(maxi(absi(cells[a * 4] - cells[b * 4]), absi(cells[a * 4 + 1] - cells[b * 4 + 1])), maxi(absi(cells[a * 4 + 2] - cells[b * 4 + 2]), absi(cells[a * 4 + 3] - cells[b * 4 + 3])))


# How thick the frame is on one side: rays go from the middle outwards until the colour changes. A gap between two planks is passed,
# because behind it comes the same wood again. Each ray counts from where the plate ends for it, so a side may be round.
static func _frame(cells: PackedByteArray, w: int, h: int, upright: bool, by: int) -> int:
	var length := h if upright else w
	var mid := (w if upright else h) / 2
	var span := int((w if upright else h) * 0.22)
	var found := []
	for i in range(mid - span, mid + span + 1):
		var step := (w if upright else 1) * by
		var first := (length / 2) * w + i if upright else i * w + length / 2
		var last := first + step * ((length - 1 - length / 2) if by > 0 else length / 2)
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
static func _grows(cells: PackedByteArray, w: int, h: int, upright: bool) -> Vector2i:
	var length := w if upright else h
	var mid := length / 2
	var other := func(at: int) -> float:
		var sum := 0
		for i in (h if upright else w):
			sum += mini(80, _off(cells, i * w + at, i * w + mid) if upright else _off(cells, at * w + i, mid * w + i))
		return sum / float(h if upright else w)
	var most := 0.0
	for i in range(-int(length * 0.1), int(length * 0.1) + 1):
		most = maxf(most, other.call(mid + i))
	most = most * 1.5 + 5
	var a := mid
	var b := mid
	while a > 0 and other.call(a - 1) <= most:
		a -= 1
	while b < length - 1 and other.call(b + 1) <= most:
		b += 1
	return Vector2i(a, b)
