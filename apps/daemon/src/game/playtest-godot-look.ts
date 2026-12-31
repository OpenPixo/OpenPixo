import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_LOOK_LIMITS, GAME_LOOK_TEXT_PAGE as T, parseGameLookNote, type GameLookNotes } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';

/**
 * Says which words stand where at the moment a picture of a Godot game is taken, and what lies under and over them.
 * The same as `GAME_LOOKER` in `game-look-page.ts` for web games: change both together. It reads the list of what is
 * drawn that the watcher made (`playtest-godot-watch.ts`), and names only places. The picture decides.
 */
const GODOT_LOOKER = `extends RefCounted

var watcher: Object
var notes := []
var copies := []
var sent := {}
var chinese := RegEx.create_from_string(r"[\\x{2E80}-\\x{FFEF}]")

func see(frame: int) -> void:
    var texts := _texts()
    if not texts.is_empty() and notes.size() < ${GAME_LOOK_LIMITS.notes}:
        notes.append({"frame": frame, "texts": texts})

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

# A small copy of a picture, once.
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
    var by := minf(1.0, ${GAME_LOOK_LIMITS.copy}.0 / maxi(image.get_width(), image.get_height()))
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
    const notes = (value.notes as { frame?: unknown; texts?: unknown }[]).slice(0, GAME_LOOK_LIMITS.notes).map(note => parseGameLookNote({ texts: note?.texts }, atMs(note?.frame)).note).filter(note => note.texts.length);
    return notes.length ? { notes, copies: parseGameLookNote({ copies: value.copies }, 0).copies.slice(0, GAME_LOOK_LIMITS.copies) } : null;
  } catch { return null; }
}
