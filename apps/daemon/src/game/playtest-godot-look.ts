import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_LOOK_LIMITS, GAME_LOOK_PAGE as P, GAME_LOOK_TEXT_PAGE as T, GAME_WATCH_FLAGS, parseGameLookNote, type GameLookNotes } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';
import { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';

/**
 * Says where a line could be seen that should not be there, at the moment a picture of a Godot game is taken.
 * The same as `GAME_LOOKER` in `game-look-page.ts` for web games: change both together. It reads the list of what is
 * drawn that the watcher made (`playtest-godot-watch.ts`), and names only places. The picture decides, in `game-look.ts`.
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
        if not (thing.node is Label or thing.node is RichTextLabel) or thing.alpha < ${T.alpha} or thing.words == "" or thing.across.x <= 0 or thing.down.y <= 0 or absf(thing.across.y) + absf(thing.down.x) >= 0.5:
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
            found.append({"words": thing.words, "rows": rows, "colour": [paint.r8, paint.g8, paint.b8], "rim": ceili(rim * by.y.y / 2.0), "stood": clampi(watcher.seen_at - int(thing.since), 0, 9999), "fixed": watcher.layers[label.get_canvas()].moved <= 1,
                "open": _bare(index, rows)})
    return found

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

func _seam(lines: Array, index: int, name: String, axis: String, at: float, from: float, to: float, tile: float) -> void:
    var upright := axis == "x"
    if lines.size() >= ${P.lines} or at < ${P.border} or at > (watcher.window.x if upright else watcher.window.y) - ${P.border}:
        return
    lines.append({"kind": "repeat", "name": name, "axis": axis, "at": snappedf(at, 0.1), "tile": snappedf(tile, 0.1),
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
        if one.low - before.high > -4 and one.low - before.high < 3:
            _seam(lines, maxi(one.index, before.index), one.name, one.axis, (one.low + before.high) / 2, maxf(one.from, before.from), minf(one.to, before.to), one.high - one.low)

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
    if x < ${P.border} or x > window.x - ${P.border}:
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
    sent[one.id] = 0
    var texture: Texture2D = node.texture if node is Sprite2D else node.sprite_frames.get_frame_texture(node.animation, node.frame)
    var kept: Image = null if texture is ViewportTexture else texture.get_image()
    if kept == null or kept.is_empty() or copies.size() >= ${GAME_LOOK_LIMITS.copies}:
        return 0
    var image: Image = kept.duplicate()
    if image.is_compressed() and image.decompress() != OK:
        return 0
    if node is Sprite2D and node.hframes * node.vframes > 1:
        var size := Vector2i(image.get_width() / node.hframes, image.get_height() / node.vframes)
        image = image.get_region(Rect2i(node.frame_coords * size, size))
    image.convert(Image.FORMAT_RGBA8)
    var by := minf(1.0, ${P.copy}.0 / maxi(image.get_width(), image.get_height()))
    image.resize(maxi(1, roundi(image.get_width() * by)), maxi(1, roundi(image.get_height() * by)), Image.INTERPOLATE_TRILINEAR)
    sent[one.id] = copies.size() + 1
    copies.append([sent[one.id], Marshalls.raw_to_base64(image.save_png_to_buffer())])
    return sent[one.id]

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
