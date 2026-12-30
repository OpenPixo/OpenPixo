import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_LOOK_LIMITS, GAME_LOOK_PAGE as P, GAME_LOOK_TEXT_PAGE as T, GAME_WATCH_FLAGS, parseGameLookNote, type GameLookNotes } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';
import { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';

/**
 * Says where a line could be seen that should not be there, at the moment a picture of a Godot game is taken.
 * The same as `GAME_LOOKER` in `game-look-page.ts` for web games: change both together. It reads the list of what is
 * drawn that the watcher made (`playtest-godot-watch.ts`), and names only places. The picture decides, in `game-look.ts`.
 * Only the thin line of a picture that repeats is not asked for: Godot repeats none unless it is told to.
 */
const GODOT_LOOKER = `extends RefCounted

const N := ${P.mask}
var watcher: Object
var notes := []
var copies := []
var sent := {}
var asked := 0
var chinese := RegEx.create_from_string(r"[\\x{2E80}-\\x{FFEF}]")
var looked := {}
var last := {}

# What the lines of this moment are. \`pictured\` when a picture was taken of it.
func see(frame: int, pictured: bool) -> Array:
    var lines := []
    var rows := {}
    for index in watcher.order.size():
        var thing: Dictionary = watcher.order[index]
        if thing.alpha < 0.15 or absf(thing.across.y) + absf(thing.down.x) >= 0.5 or thing.one.flags & ~${GAME_WATCH_FLAGS.soft} != 0:
            continue
        if not _repeats(index, thing, lines) and thing.one.mask != "" and thing.one.flags == 0:
            _in_rows(index, thing, rows)
            _cut(index, thing, lines)
            _foot(index, thing, lines)
    for key in rows:
        _row(rows[key], lines)
    lines = lines.filter(func(line): return not line.open.is_empty())
    var texts := _texts() if pictured else []
    if pictured and not (lines.is_empty() and texts.is_empty()) and notes.size() < ${GAME_LOOK_LIMITS.notes}:
        notes.append({"frame": frame, "lines": lines, "texts": texts})
        var keys := {}
        for line in lines:
            keys[_key(line)] = true
        for key in keys:
            looked[key] = int(looked.get(key, 0)) + 1
            last[key] = frame
    return lines

# Which words stand where: the rows of their letters, without the room a font keeps above and below them, and their
# colour. A label paints on no canvas of its own, so which pixels are ink is seen on the picture.
func _texts() -> Array:
    var found := []
    for index in watcher.order.size():
        var thing: Dictionary = watcher.order[index]
        if found.size() >= ${T.texts}:
            break
        if not (thing.node is Label or thing.node is RichTextLabel or thing.node is Button) or thing.alpha < ${T.alpha} or thing.words == "" or thing.across.x <= 0 or thing.down.y <= 0 or absf(thing.across.y) + absf(thing.down.x) >= 0.5:
            continue
        if thing.node is Button:
            var own := _button(index, thing)
            if not own.is_empty():
                found.append(own)
            continue
        var label: Control = thing.node
        var rich := label is RichTextLabel
        var style: LabelSettings = null if rich else label.label_settings
        var font: Font = style.font if style and style.font else label.get_theme_font("normal_font" if rich else "font")
        var size: int = style.font_size if style else label.get_theme_font_size("normal_font_size" if rich else "font_size")
        var paint: Color = (style.font_color if style else label.get_theme_color("default_color" if rich else "font_color")) * Color.hex((int(thing.last[10]) << 8) | 255)
        var rim: int = style.outline_size if style else label.get_theme_constant("outline_size")
        if paint.a < 0.9:
            continue
        var by: Transform2D = thing.canvas * label.get_global_transform()
        # Chinese letters stand higher and reach lower than capitals and digits.
        var tall := [0.86, 0.1] if chinese.search(thing.words) else [0.76, 0.02]
        var rows := []
        for place in _lines(label, size) if rich else _letters(label):
            var base: float = place.position.y + font.get_ascent(size)
            var from := by * Vector2(place.position.x, base - size * tall[0])
            var to := by * Vector2(place.end.x, base + size * tall[1])
            if rows.is_empty() or absf(rows[-1][1] - from.y) > 2 or from.x < rows[-1][0]:
                rows.append([from.x, from.y, to.x, to.y])
            else:
                rows[-1][2] = maxf(rows[-1][2], to.x)
        rows = rows.map(func(row): return row.map(func(end): return roundi(end)))
        if not rows.is_empty() and not _clipped(label, thing.canvas, rows):
            var text := _said(index, thing, rows, paint, rim * by.y.y)
            var plate := _plate(index, rows)
            if not plate.is_empty():
                # Where its box holds the words: letters that get smaller stay at that side.
                var pin: float = 0.5 if rich else {HORIZONTAL_ALIGNMENT_CENTER: 0.5, HORIZONTAL_ALIGNMENT_RIGHT: 1.0}.get(label.horizontal_alignment, 0.0) if label.size.x > label.get_minimum_size().x + 1 or label.autowrap_mode != TextServer.AUTOWRAP_OFF else 0.5
                plate.merge({"font": [size, snappedf(by.y.y, 0.001)], "pin": [pin, 0.5 if rich else {VERTICAL_ALIGNMENT_TOP: 0.0, VERTICAL_ALIGNMENT_BOTTOM: 1.0}.get(label.vertical_alignment, 0.5)], "wraps": rich or label.autowrap_mode != TextServer.AUTOWRAP_OFF})
                text.plate = plate
            found.append(text)
    return found

func _said(index: int, thing: Dictionary, rows: Array, paint: Color, rim: float) -> Dictionary:
    return {"words": thing.words, "rows": rows, "colour": [paint.r8, paint.g8, paint.b8], "rim": ceili(rim / 2.0), "stood": clampi(watcher.seen_at - int(thing.since), 0, 9999), "fixed": watcher.layers[thing.node.get_canvas()].moved <= 1, "open": _bare(index, rows)}

# The word of a button that has a painted plate of its own. One line without a picture beside it: where others stand is not known.
func _button(index: int, thing: Dictionary) -> Dictionary:
    var node: Button = thing.node
    var style := _style(node)
    if not style is StyleBoxTexture or node.icon or node.clip_text or node.text_overrun_behavior != TextServer.OVERRUN_NO_TRIMMING or node.get("autowrap_mode") or "\n" in node.text:
        return {}
    var font := node.get_theme_font("font")
    var size := node.get_theme_font_size("font_size")
    var name: String = {BaseButton.DRAW_PRESSED: "font_pressed_color", BaseButton.DRAW_HOVER: "font_hover_color", BaseButton.DRAW_DISABLED: "font_disabled_color", BaseButton.DRAW_HOVER_PRESSED: "font_hover_pressed_color"}.get(node.get_draw_mode(), "font_focus_color" if node.has_focus() else "font_color")
    var paint: Color = node.get_theme_color(name) * Color.hex((int(thing.last[10]) << 8) | 255)
    if paint.a < 0.9:
        return {}
    var by: Transform2D = thing.canvas * node.get_global_transform()
    var wide := font.get_string_size(node.tr(node.text), HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
    var room := Rect2(style.get_offset(), node.size - style.get_minimum_size())
    var pin: float = {HORIZONTAL_ALIGNMENT_LEFT: 0.0, HORIZONTAL_ALIGNMENT_RIGHT: 1.0}.get(node.alignment, 0.5)
    var left := room.position.x + (room.size.x - wide) * pin
    var base := room.position.y + (room.size.y - font.get_height(size)) / 2 + font.get_ascent(size)
    var tall := [0.86, 0.1] if chinese.search(thing.words) else [0.76, 0.02]
    var from := by * Vector2(left, base - size * tall[0])
    var to := by * Vector2(left + wide, base + size * tall[1])
    var rows := [[roundi(from.x), roundi(from.y), roundi(to.x), roundi(to.y)]]
    var plate := _plate(index, rows)
    if plate.is_empty() or _clipped(node, thing.canvas, rows):
        return {}
    var text := _said(index, thing, rows, paint, node.get_theme_constant("outline_size") * by.y.y)
    plate.merge({"font": [size, snappedf(by.y.y, 0.001)], "pin": [pin, 0.5], "wraps": false})
    text.plate = plate
    return text

func _style(node: Control) -> StyleBox:
    if node is Button:
        var name: String = {BaseButton.DRAW_PRESSED: "pressed", BaseButton.DRAW_HOVER: "hover", BaseButton.DRAW_DISABLED: "disabled", BaseButton.DRAW_HOVER_PRESSED: "hover_pressed"}.get(node.get_draw_mode(), "normal")
        return null if node.flat and name == "normal" else node.get_theme_stylebox(name)
    return node.get_theme_stylebox("panel")

# The painted plate these words lie on, and how its picture is drawn there: the nearest thing under their middle, when that is a picture.
func _plate(index: int, rows: Array) -> Dictionary:
    var place := Rect2(rows[0][0], rows[0][1], 0, 0)
    for row in rows:
        place = place.expand(Vector2(row[0], row[1])).expand(Vector2(row[2], row[3]))
    var at := place.get_center()
    # The plate of the starters (ui/painted_frame.gd) draws itself, so it is not in the list.
    var own: Node = watcher.order[index].node.get_parent()
    while own and not (own is Container and own.has_method("_fit") and own.get("_plate") is Dictionary and own._plate.get("box") is StyleBoxTexture):
        own = own.get_parent()
    for below in range(index, -1, -1):
        var thing: Dictionary = watcher.order[below]
        var node: CanvasItem = thing.node
        if own and not own.is_ancestor_of(node):
            break
        if thing.alpha < 0.5 or not thing.box.has_point(at) or below == index and not node is Button:
            continue
        if node is Panel or node is PanelContainer or node is Button:
            var style := _style(node)
            if style is StyleBoxTexture and style.texture and style.draw_center:
                return _drawn(thing, style.texture, style.region_rect, Rect2(Vector2.ZERO, node.size).grow_individual(style.expand_margin_left, style.expand_margin_top, style.expand_margin_right, style.expand_margin_bottom), [style.texture_margin_left, style.texture_margin_top, style.texture_margin_right, style.texture_margin_bottom])
            if style is StyleBoxFlat and style.draw_center and style.bg_color.a * thing.alpha >= 0.5:
                return {}
        elif _there(thing, at):
            if node is NinePatchRect:
                return _drawn(thing, node.texture, node.region_rect, Rect2(Vector2.ZERO, node.size), [node.patch_margin_left, node.patch_margin_top, node.patch_margin_right, node.patch_margin_bottom])
            if node is Sprite2D:
                var size: Vector2 = (node.region_rect.size if node.region_enabled else node.texture.get_size()) / Vector2(node.hframes, node.vframes)
                return _drawn(thing, node.texture, Rect2((node.region_rect.position if node.region_enabled else Vector2.ZERO) + size * Vector2(node.frame_coords), size), node.get_rect(), [0, 0, 0, 0])
            if (node is TextureRect or node is TextureButton) and node.stretch_mode != TextureRect.STRETCH_TILE:
                return _drawn(thing, node.texture if node is TextureRect else node.texture_normal, Rect2(), _shown(node), [0, 0, 0, 0])
            return {}
    if own:
        var plate := _drawn({"node": own, "canvas": watcher.order[index].canvas}, own._plate.box.texture, Rect2(), Rect2(Vector2.ZERO, own.size), own._plate.corners, own._fit(own.size).shown)
        if not plate.is_empty():
            plate.grows = [false, false]
        return plate
    return {}

# Where a picture that keeps its shape lies in its box.
func _shown(node: Control) -> Rect2:
    var size: Vector2 = (node.texture if node is TextureRect else node.texture_normal).get_size()
    var by := node.size / size
    match int(node.stretch_mode):
        TextureRect.STRETCH_SCALE:
            return Rect2(Vector2.ZERO, node.size)
        TextureRect.STRETCH_KEEP_ASPECT, TextureRect.STRETCH_KEEP_ASPECT_CENTERED:
            size *= minf(by.x, by.y)
        TextureRect.STRETCH_KEEP_ASPECT_COVERED:
            size *= maxf(by.x, by.y)
    return Rect2(Vector2.ZERO if int(node.stretch_mode) in [TextureRect.STRETCH_KEEP, TextureRect.STRETCH_KEEP_ASPECT] else (node.size - size) / 2, size)

# The corners are in pixels of the picture, and shown is how large they are drawn.
func _drawn(thing: Dictionary, texture: Texture2D, part: Rect2, area: Rect2, corners: Array, shown := 1.0) -> Dictionary:
    var node: CanvasItem = thing.node
    var by: Transform2D = thing.canvas * node.get_global_transform()
    if absf(by.x.y) + absf(by.y.x) > 0.01 or by.x.x <= 0 or by.y.y <= 0 or texture is ViewportTexture or texture is GradientTexture1D or texture is GradientTexture2D:
        return {}
    # A painting that fills the window is no plate, nor is a wide piece of one from its top to its bottom, and a copy of it takes time.
    var share: Vector2 = Vector2(area.size.x * by.x.x, area.size.y * by.y.y) / watcher.window
    if minf(share.x, share.y) >= 0.85 or maxf(share.x, share.y) >= 0.98 and minf(share.x, share.y) >= 0.35:
        return {}
    if not part.has_area():
        part = Rect2(Vector2.ZERO, texture.get_size())
    var copy := _small(str("plate", texture.get_instance_id(), part), texture, part)
    if copy == 0:
        return {}
    var from := by * area.position
    var to := by * area.end
    var x := [from.x, from.x + corners[0] * shown * by.x.x, to.x - corners[2] * shown * by.x.x, to.x]
    var y := [from.y, from.y + corners[1] * shown * by.y.y, to.y - corners[3] * shown * by.y.y, to.y]
    if node.get("flip_h"):
        x.reverse()
    if node.get("flip_v"):
        y.reverse()
    var least: Vector2 = node.get_combined_minimum_size() if node is Control else Vector2.INF
    var grows := func(axis: String) -> bool: return (node is Container or node is Button) and node.size[axis] <= least[axis] + 0.5 and node.custom_minimum_size[axis] < node.size[axis] - 0.5
    var tenth := func(end: float) -> float: return snappedf(end, 0.1)
    # A picture made while the game runs has no file, and most of what shows one has no name either.
    var name: String = "" if str(node.name).begins_with("@") and (texture.resource_path == "" or texture.resource_path.contains("::")) and not (texture is AtlasTexture and texture.atlas and texture.atlas.resource_path != "") else watcher._title(node, texture)
    return {"name": name.left(${GAME_LOOK_LIMITS.name}), "copy": copy, "x": x.map(tenth), "y": y.map(tenth), "slice": [snappedf(corners[0] / part.size.x, 0.0001), snappedf(1 - corners[2] / part.size.x, 0.0001), snappedf(corners[1] / part.size.y, 0.0001), snappedf(1 - corners[3] / part.size.y, 0.0001)],
        "unit": snappedf(by.y.y, 0.001), "grows": [grows.call("x"), grows.call("y")]}

# Whether nothing solid lies on top of these rows, at five points of each.
func _bare(index: int, rows: Array) -> bool:
    var place := Rect2(rows[0][0], rows[0][1], 0, 0)
    for row in rows:
        place = place.expand(Vector2(row[0], row[1])).expand(Vector2(row[2], row[3]))
    for other in range(index + 1, watcher.order.size()):
        var thing: Dictionary = watcher.order[other]
        if thing.alpha < 0.9 or not thing.box.intersects(place):
            continue
        for row in rows:
            for part in [0.1, 0.3, 0.5, 0.7, 0.9]:
                if _there(thing, Vector2(lerpf(row[0], row[2], part), (row[1] + row[3]) / 2.0)):
                    return false
    return true

# The places of the letters of a label, and of the lines of a rich text. Older engines cannot say them.
func _letters(label: Label) -> Array:
    var places := []
    if label.has_method("get_character_bounds"):
        for index in mini(label.get_total_character_count() if label.visible_characters < 0 else label.visible_characters, ${T.letters}):
            var place: Rect2 = label.call("get_character_bounds", index)
            if place.size.x >= 1 and place.size.y >= 1:
                places.append(place)
    return places

func _lines(label: RichTextLabel, size: int) -> Array:
    var places := []
    if label.has_method("get_line_width") and (label.visible_characters < 0 or label.visible_characters >= label.get_total_character_count()):
        var centred: bool = "[center]" in label.text or label.get("horizontal_alignment") == HORIZONTAL_ALIGNMENT_CENTER
        var lower: float = maxf(0, label.size.y - label.get_content_height()) * {VERTICAL_ALIGNMENT_CENTER: 0.5, VERTICAL_ALIGNMENT_BOTTOM: 1.0}.get(label.get("vertical_alignment"), 0.0) - label.get_v_scroll_bar().value
        for line in mini(label.get_line_count(), ${T.rows}):
            var wide := float(label.call("get_line_width", line))
            if wide >= size * 0.5:
                places.append(Rect2((label.size.x - wide) / 2 if centred else 0.0, label.get_line_offset(line) + lower, wide, size))
    return places

# What a frame cuts off inside the window is a list that scrolls, or was shortened on purpose.
func _clipped(label: Control, canvas: Transform2D, rows: Array) -> bool:
    if label is Label and label.text_overrun_behavior != TextServer.OVERRUN_NO_TRIMMING:
        return true
    var parent: Node = label
    while parent:
        if parent is CanvasItem and parent.clip_children != CanvasItem.CLIP_CHILDREN_DISABLED:
            return true
        if parent is Control and (parent.clip_contents or parent is Label and parent.clip_text):
            var frame: Rect2 = (canvas * parent.get_global_transform() * Rect2(Vector2.ZERO, parent.size)).grow(2)
            if rows.any(func(row): return not frame.encloses(Rect2(row[0], row[1], row[2] - row[0], row[3] - row[1]).intersection(Rect2(Vector2.ZERO, watcher.window)))):
                return true
        parent = parent.get_parent()
    return false

func _key(line: Dictionary) -> String:
    return line.kind + "|" + line.name + "|" + line.axis

# The name of a picture to take now, because a line is due that was hardly looked at.
func wants(frame: int) -> String:
    if asked >= ${GAME_LOOK_LIMITS.pictures}:
        return ""
    for line in see(frame, false):
        var long := 0.0
        for span in line.open:
            long += span[1] - span[0]
        if long >= 100 and int(looked.get(_key(line), 0)) < 3 and frame - int(last.get(_key(line), -1000000)) >= ${2 * GAME_LOOK_LIMITS.everyMs * GODOT_MOVIE_FPS / 1000}:
            asked += 1
            return "pixo-look#" + str(asked)
    return ""

func _there(thing: Dictionary, at: Vector2) -> bool:
    if thing.alpha < 0.5:
        return false
    if thing.node is ColorRect:
        return thing.node.color.a * thing.alpha >= 0.5 and thing.box.has_point(at)
    if thing.node is Panel or thing.node is PanelContainer:
        var style: StyleBox = thing.node.get_theme_stylebox("panel")
        return thing.box.has_point(at) and (style is StyleBoxTexture and style.draw_center or style is StyleBoxFlat and style.draw_center and style.bg_color.a * thing.alpha >= 0.5)
    if thing.node is TextureRect and thing.node.stretch_mode == TextureRect.STRETCH_TILE:
        return thing.box.has_point(at)
    return thing.one.mask != "" and thing.one.flags == 0 and watcher._covers(thing, at)

func _above(index: int, at: Vector2) -> bool:
    for other in range(index + 1, watcher.order.size()):
        if watcher.order[other].alpha >= 0.9 and _there(watcher.order[other], at):
            return true
    return false

# Pieces of a line that nothing hides, from one end of it to the other.
func _open(from: float, to: float, free: Callable) -> Array:
    var found := []
    var start := -1.0
    var at := from + ${P.step / 2}
    while true:
        var ok: bool = at < to and free.call(at)
        if ok and start < 0:
            start = at - ${P.step / 2}
        if not ok and start >= 0:
            found.append([snappedf(start, 0.1), snappedf(minf(to, at - ${P.step / 2}), 0.1)])
            start = -1.0
        if at >= to:
            return found
        at += ${P.step}
    return found

func _seam(lines: Array, index: int, name: String, axis: String, at: float, from: float, to: float, tile: float, beside := "") -> void:
    var upright := axis == "x"
    if lines.size() >= ${P.lines} or at < ${P.border} or at > (watcher.window.x if upright else watcher.window.y) - ${P.border}:
        return
    lines.append({"kind": "repeat", "name": name, "beside": beside if beside != name else "", "axis": axis, "at": snappedf(at, 0.1), "tile": snappedf(tile, 0.1),
        "open": _open(maxf(0, from), minf(watcher.window.y if upright else watcher.window.x, to), func(other: float) -> bool: return not _above(index, Vector2(at, other) if upright else Vector2(other, at)))})

# How often a mode is set nearer to the top counts for everything below it.
func _mode(node: Node) -> int:
    while node is CanvasItem:
        if node.texture_repeat != CanvasItem.TEXTURE_REPEAT_PARENT_NODE:
            return node.texture_repeat
        node = node.get_parent()
    return int(ProjectSettings.get_setting("rendering/textures/canvas_textures/default_texture_repeat", 0)) + 1

# A layer that is drawn again and again beside itself: how far apart, in its own units.
func _again(node: Node) -> Dictionary:
    while node:
        if node is Parallax2D and node.repeat_size != Vector2.ZERO:
            return {"node": node, "size": node.repeat_size}
        if node is ParallaxLayer and node.motion_mirroring != Vector2.ZERO:
            return {"node": node, "size": node.motion_mirroring}
        node = node.get_parent()
    return {}

# A painting that begins again: tiled by the engine, or its whole layer comes again.
func _repeats(index: int, thing: Dictionary, lines: Array) -> bool:
    var node: CanvasItem = thing.node
    var tile := Vector2.ZERO
    var first := Vector2.ZERO
    var part := Vector2.ZERO
    var flips := [false, false]
    var box: Rect2 = thing.box
    if node is Sprite2D and node.region_enabled and node.texture and _mode(node) == CanvasItem.TEXTURE_REPEAT_ENABLED and not node.texture is AtlasTexture:
        tile = node.texture.get_size()
        first = -node.region_rect.position
        part = node.region_rect.size
        flips = [node.flip_h, node.flip_v]
    elif node is TextureRect and node.stretch_mode == TextureRect.STRETCH_TILE and node.texture:
        tile = node.texture.get_size()
        part = node.size
    var tiled := tile != Vector2.ZERO and (part.x > tile.x + 1 or part.y > tile.y + 1)
    var again := {} if tiled else _again(node)
    if not tiled and again.is_empty():
        return false
    for axis in ["x", "y"]:
        var size: float = box.size[axis]
        var low: float = box.position[axis]
        var across: float = watcher.window[axis]
        var other := "y" if axis == "x" else "x"
        var step := 0.0
        var start := low
        var reach := [low, low + size]
        if tiled:
            var unit: float = size / part[axis]
            step = tile[axis] * unit
            start = low + size - first[axis] * unit if flips[0 if axis == "x" else 1] else low + first[axis] * unit
        elif again.size[axis] > 0:
            var by: Transform2D = thing.canvas * again.node.get_global_transform()
            step = absf(again.size[axis] * (by.x.x if axis == "x" else by.y.y))
            # A tree in a layer that comes again has no ends that ought to meet. A painting as wide as the step has.
            if absf(size - step) > maxf(3.0, step * 0.01):
                continue
            reach = [0.0, across]
        if step < across * ${P.tile} or reach[1] - reach[0] < across * 0.6 or box.size[other] < watcher.window[other] * 0.25:
            continue
        var k := ceilf((maxf(0, reach[0]) - start) / step)
        while start + k * step < minf(across, reach[1]):
            if start + k * step > reach[0] + 1:
                _seam(lines, index, thing.one.name, axis, start + k * step, box.position[other], box.end[other], step)
            k += 1
    return true

func _in_rows(index: int, thing: Dictionary, rows: Dictionary) -> void:
    for axis in ["x", "y"]:
        var other := "y" if axis == "x" else "x"
        if thing.box.size[axis] < watcher.window[axis] * ${P.tile} or thing.box.size[other] < watcher.window[other] * 0.35:
            continue
        var key := "|".join([axis, str(thing.node.get_canvas()), watcher.number_end.sub(thing.one.name, ""), str(roundi(thing.box.position[other] / 6)), str(roundi(thing.box.end[other] / 6))])
        if not rows.has(key):
            rows[key] = []
        rows[key].append({"index": index, "axis": axis, "low": thing.box.position[axis], "high": thing.box.end[axis], "from": thing.box.position[other], "to": thing.box.end[other], "name": thing.one.name})

# Several pictures of one family side by side. Only what goes on from one end of the window to the other is a background.
func _row(row: Array, lines: Array) -> void:
    row.sort_custom(func(a, b): return a.low < b.low)
    var across: float = watcher.window[row[0].axis]
    if row.size() < 2 or row[0].low > across * 0.03 or row[-1].high < across * 0.97:
        return
    for k in range(1, row.size()):
        var one: Dictionary = row[k]
        var before: Dictionary = row[k - 1]
        var gap: float = one.low - before.high
        var from := maxf(one.from, before.from)
        var to := minf(one.to, before.to)
        # Where one lies over the other a little, the line is at the end of the upper one. Cards lie over each other too, so that counts only for what fills the window.
        var over: bool = gap <= -4 and gap > -0.2 * (one.high - one.low) and from <= 4 and to >= (watcher.window.y if one.axis == "x" else watcher.window.x) - 4
        if over or gap > -4 and gap < 3:
            _seam(lines, maxi(one.index, before.index), one.name, one.axis, (one.low + before.high) / 2 if not over else one.low if one.index > before.index else before.high, from, to, one.high - one.low, before.name)

func _bit(mask: String, x: int, y: int) -> bool:
    var cell := y * N + x
    return mask.substr(cell >> 2, 1).hex_to_int() & (8 >> (cell & 3)) != 0

# One side of its painted part is straight and the other is not: it may have been cut off there.
func _cut(index: int, thing: Dictionary, lines: Array) -> void:
    var node: CanvasItem = thing.node
    var window: Vector2 = watcher.window
    if lines.size() >= ${P.lines} or not (node is Sprite2D or node is AnimatedSprite2D) or (node is Sprite2D and node.region_enabled) or thing.box.size.y < window.y * 0.15 or thing.box.size.x < window.x * 0.04 or thing.box.size.x > window.x * 1.5:
        return
    var parent := node.get_parent()
    while parent:
        if (parent is Control and parent.clip_contents) or (parent is CanvasItem and parent.clip_children != CanvasItem.CLIP_CHILDREN_DISABLED):
            return
        parent = parent.get_parent()
    var one: Dictionary = thing.one
    if not one.has("sides"):
        one.sides = _sides(one.mask)
    var sides: Array = one.sides
    if sides.is_empty():
        return
    var place := [thing.canvas * thing.from, thing.canvas * (thing.from + thing.across + thing.down)]
    var column: int = sides[0]
    var inner: float = (place[1].x - place[0].x) / N * (1 if sides[1] == "left" else -1)
    var x: float = place[0].x + (place[1].x - place[0].x) * (column + 0.5) / N
    if x < ${P.end} or x > window.x - ${P.end}:
        return
    var high: float = place[1].y - place[0].y
    # Beyond the line there has to be what also lies behind the picture. Something that only begins there covers the cut or belongs to it.
    var free := func(y: float) -> bool:
        var row := floori((y - place[0].y) / high * N)
        if row < 0 or row >= N or not _bit(one.mask, column, row) or _above(index, Vector2(x + inner, y)) or _above(index, Vector2(x - inner, y)):
            return false
        for other in range(index - 1, -1, -1):
            if _there(watcher.order[other], Vector2(x - inner * 1.5, y)):
                return _there(watcher.order[other], Vector2(x + inner * 1.5, y))
        return true
    var copy := _copy(node, one)
    if copy > 0:
        lines.append({"kind": "cut", "name": one.name, "axis": "x", "at": snappedf(x, 0.1), "tile": snappedf(thing.box.size.x, 0.1), "copy": copy, "side": sides[1],
            "place": [snappedf(place[0].x, 0.1), snappedf(place[1].x, 0.1), snappedf(place[0].y, 0.1), snappedf(place[1].y, 0.1)],
            "open": _open(maxf(0, minf(place[0].y, place[1].y)), minf(window.y, maxf(place[0].y, place[1].y)), free)})

# A figure painted only down to a straight line: its lowest painted row is wide and its topmost one is not. Small ones
# count too, a bust in a ring is 48 px high.
func _foot(index: int, thing: Dictionary, lines: Array) -> void:
    var node: CanvasItem = thing.node
    var window: Vector2 = watcher.window
    if lines.size() >= ${P.lines} or not (node is Sprite2D or node is AnimatedSprite2D or node is TextureRect) or (node is Sprite2D and node.region_enabled) or thing.box.size.y < window.y * 0.06 or thing.box.size.x < window.x * 0.035 or thing.box.size.x > window.x * 1.5:
        return
    var one: Dictionary = thing.one
    if not one.has("foot"):
        one.foot = _lowest(one.mask)
    var lowest: int = one.foot
    if lowest < 0:
        return
    var parent := node.get_parent()
    while parent:
        if (parent is Control and parent.clip_contents) or (parent is CanvasItem and parent.clip_children != CanvasItem.CLIP_CHILDREN_DISABLED):
            return
        parent = parent.get_parent()
    var first: Vector2 = thing.canvas * thing.from
    var second: Vector2 = thing.canvas * (thing.from + thing.across + thing.down)
    if node is TextureRect:
        # A picture that is cut by its own box, or laid out as tiles, ends there on purpose.
        var part := _shown(node)
        if int(node.stretch_mode) == TextureRect.STRETCH_TILE or not Rect2(Vector2.ZERO, node.size).grow(1).encloses(part):
            return
        var by: Transform2D = thing.canvas * node.get_global_transform()
        first = by * Vector2(part.end.x if node.flip_h else part.position.x, part.end.y if node.flip_v else part.position.y)
        second = by * Vector2(part.position.x if node.flip_h else part.end.x, part.position.y if node.flip_v else part.end.y)
    var row := (second.y - first.y) / N
    var y := first.y + row * (lowest + 0.5)
    if row <= 0 or y < ${P.end} or y > window.y - ${P.end}:
        return
    var inner := maxf(row, 4)
    # Only what lies near the line is asked about each of its points. In a full scene that saves most of the time.
    var strip := Rect2(minf(first.x, second.x), y - inner * 1.5, absf(second.x - first.x), inner * 3).grow(1)
    var over := []
    var under := []
    for other in watcher.order.size():
        if other != index and watcher.order[other].box.intersects(strip):
            if other < index:
                under.push_front(watcher.order[other])
            elif watcher.order[other].alpha >= 0.9:
                over.append(watcher.order[other])
    var free := func(x: float) -> bool:
        var column := floori((x - first.x) / (second.x - first.x) * N)
        if column < 0 or column >= N or not _bit(one.mask, column, lowest):
            return false
        for other in over:
            if _there(other, Vector2(x, y - inner)) or _there(other, Vector2(x, y + inner)):
                return false
        for other in under:
            if _there(other, Vector2(x, y - inner * 1.5)):
                return _there(other, Vector2(x, y + inner * 1.5))
        return true
    var pieces := _open(maxf(0, minf(first.x, second.x)), minf(window.x, maxf(first.x, second.x)), free)
    if pieces.is_empty():
        return
    var copy := _copy(node, one)
    if copy > 0:
        lines.append({"kind": "cut", "name": one.name, "axis": "y", "at": snappedf(y, 0.1), "tile": snappedf(thing.box.size.y, 0.1), "copy": copy, "side": "bottom",
            "place": [snappedf(first.x, 0.1), snappedf(second.x, 0.1), snappedf(first.y, 0.1), snappedf(second.y, 0.1)], "open": pieces})

func _lowest(mask: String) -> int:
    var rows := []
    var columns := {}
    for y in N:
        var sum := 0
        for x in N:
            if _bit(mask, x, y):
                sum += 1
                columns[x] = true
        rows.append(sum)
    var filled := range(N).filter(func(y): return rows[y] > 1)
    if filled.size() < 4 or rows[filled[-1]] * 2 < columns.size() or rows[filled[0]] * 2 > columns.size():
        return -1
    return filled[-1]

func _sides(mask: String) -> Array:
    var columns := []
    columns.resize(N)
    columns.fill(0)
    var painted := 0
    for y in N:
        var any := 0
        for x in N:
            if _bit(mask, x, y):
                columns[x] += 1
                any = 1
        painted += any
    var filled := range(N).filter(func(x): return columns[x] > 1)
    if filled.size() < 4 or painted == 0:
        return []
    var left: float = float(columns[filled[0]]) / painted
    var right: float = float(columns[filled[-1]]) / painted
    if maxf(left, right) < 0.5 or minf(left, right) > 0.5:
        return []
    return [filled[0], "left"] if left > right else [filled[-1], "right"]

# A small copy of a picture, once, for the shape of its sides.
func _copy(node: CanvasItem, one: Dictionary) -> int:
    if sent.has(one.id):
        return sent[one.id]
    var texture: Texture2D = node.texture if node is Sprite2D or node is TextureRect else node.sprite_frames.get_frame_texture(node.animation, node.frame)
    var size := texture.get_size() / (Vector2(node.hframes, node.vframes) if node is Sprite2D else Vector2.ONE)
    return _small(one.id, texture, Rect2(size * Vector2(node.frame_coords) if node is Sprite2D else Vector2.ZERO, size))

func _small(key: Variant, texture: Texture2D, part: Rect2) -> int:
    if sent.has(key):
        return sent[key]
    sent[key] = 0
    var kept: Image = null if texture is ViewportTexture else texture.get_image()
    if kept == null or kept.is_empty() or copies.size() >= ${GAME_LOOK_LIMITS.copies}:
        return 0
    var image: Image = kept.duplicate()
    if image.is_compressed() and image.decompress() != OK:
        return 0
    if part.size != Vector2(image.get_size()):
        image = image.get_region(Rect2i(part))
    if image.is_empty():
        return 0
    image.convert(Image.FORMAT_RGBA8)
    var by := minf(1.0, ${P.copy}.0 / maxi(image.get_width(), image.get_height()))
    image.resize(maxi(1, roundi(image.get_width() * by)), maxi(1, roundi(image.get_height() * by)), Image.INTERPOLATE_TRILINEAR)
    sent[key] = copies.size() + 1
    copies.append([sent[key], Marshalls.raw_to_base64(image.save_png_to_buffer())])
    return sent[key]

func write(file: String) -> void:
    var output := FileAccess.open(file, FileAccess.WRITE)
    if output:
        output.store_string(JSON.stringify({"notes": notes, "copies": copies}))
        output.close()
`;

/** Puts it beside the watcher, whose list it reads. */
export async function addGodotLooker(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_look.gd'), GODOT_LOOKER, { flag: 'wx' });
}

/** What the game's process wrote down, read field by field. `atMs` turns a frame into game time as for the pictures. */
export async function readGodotLook(copy: string, name: string, atMs: (frame: unknown) => number): Promise<GameLookNotes | null> {
  const bytes = await readPlaybackBytes(copy, name + '.look.json', GAME_LOOK_LIMITS.chars).catch(() => null);
  try {
    const value = JSON.parse(bytes?.toString('utf8') ?? 'null') as { notes?: unknown; copies?: unknown } | null; if (!value || !Array.isArray(value.notes)) return null;
    const notes = (value.notes as { frame?: unknown; lines?: unknown; texts?: unknown }[]).slice(0, GAME_LOOK_LIMITS.notes).map(note => parseGameLookNote({ lines: note?.lines, texts: note?.texts }, atMs(note?.frame)).note).filter(note => note.lines.length || note.texts);
    return notes.length ? { notes, copies: parseGameLookNote({ copies: value.copies }, 0).copies.slice(0, GAME_LOOK_LIMITS.copies) } : null;
  } catch { return null; }
}
