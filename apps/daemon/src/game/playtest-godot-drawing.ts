import { randomUUID } from 'node:crypto';
import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_DRAWING_MAX_CHARS, GAME_DRAWING_MAX_ITEMS, GAME_DRAWING_MAX_STRETCH, parseGameDrawing, type GameDrawing } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';

/**
 * What a Godot game really draws on a screen, in the numbers of `GAME_DRAWING_PROBE` for a web game.
 *
 * Fourteen screens of 堕天 (2026-12-29) were each put beside their picture, and what came out at another size or
 * too small to read was left to the agent's eye. A driver in the private copy of a game can walk its scene tree
 * and write down each picture and text with its size. It only reads. The rules are in `game-drawing.ts` and
 * `picture-match.ts`.
 *
 * What a game paints by itself in `_draw()`, tile maps, particles and 3D have no node with a picture and a size,
 * so nothing is said about them.
 */
const GODOT_DRAWING_EYE = `extends RefCounted

const NEAREST := [CanvasItem.TEXTURE_FILTER_NEAREST, CanvasItem.TEXTURE_FILTER_NEAREST_WITH_MIPMAPS, CanvasItem.TEXTURE_FILTER_NEAREST_WITH_MIPMAPS_ANISOTROPIC]
const FULL := "${'f'.repeat(64)}"
var view: Rect2
var items := []
var covers := []
var looks := {}
# Pictures the game repeats as its ground.
var grounds := {}
# Of the node being looked at.
var place: Transform2D
var clip: Rect2
var alpha: float
var nearest: bool
var partly: bool
var depth: Vector2i
var turn := 0

func look(root: Window) -> String:
    view = root.get_visible_rect()
    items = []
    covers = []
    grounds = {}
    turn = 0
    _walk(root, Transform2D.IDENTITY, view, 1.0, root.canvas_item_default_texture_filter in [Viewport.DEFAULT_CANVAS_ITEM_TEXTURE_FILTER_NEAREST, Viewport.DEFAULT_CANVAS_ITEM_TEXTURE_FILTER_NEAREST_WITH_MIPMAPS], Vector2i.ZERO)
    items = items.filter(_is_seen)
    items.sort_custom(func(a, b): return a.box[2] * a.box[3] > b.box[2] * b.box[3])
    var kept := []
    var many := {}
    for item in items:
        var key := str(item.kind, "/", item.name, "/", item.scale)
        many[key] = many.get(key, 0) + 1
        if many[key] <= 2 and kept.size() < ${GAME_DRAWING_MAX_ITEMS}:
            if item.has("texture"):
                if grounds.has(item.texture) and item.has("control"):
                    item.ground = true
                item.erase("texture")
            item.erase("depth")
            item.erase("turn")
            kept.append(item)
    return JSON.stringify({"width": roundi(view.size.x), "height": roundi(view.size.y), "items": kept})

# \`outer\` leads from the node's own viewport to the screen, \`open\` is the part of the screen it can show on.
func _walk(node: Node, outer: Transform2D, open: Rect2, strength: float, sharp: bool, layer: Vector2i) -> void:
    if items.size() >= 4000:
        return
    if node is CanvasItem:
        strength = node.modulate.a * (1.0 if node.top_level else strength)
        layer.y = node.z_index + (layer.y if node.z_as_relative else 0)
        if node.texture_filter != CanvasItem.TEXTURE_FILTER_PARENT_NODE:
            sharp = node.texture_filter in NEAREST
        place = outer * node.get_global_transform_with_canvas()
        clip = open
        alpha = strength * node.self_modulate.a
        nearest = sharp
        partly = false
        depth = layer
        turn += 1
        if node.is_visible_in_tree() and alpha >= 0.15 and not (node.material is CanvasItemMaterial and node.material.blend_mode == CanvasItemMaterial.BLEND_MODE_ADD):
            _note(node)
        if node is Control and node.clip_contents:
            open = open.intersection(outer * node.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, node.size))
    elif node is CanvasLayer:
        strength = 1.0
        layer = Vector2i(node.layer, 0)
    for child in node.get_children():
        if child is SubViewport:
            if node is SubViewportContainer and node.is_visible_in_tree():
                var shown: Vector2 = node.size if node.stretch else Vector2(child.size)
                _walk(child, outer * node.get_global_transform_with_canvas() * Transform2D(0, shown / child.get_visible_rect().size, 0, Vector2.ZERO), open, strength, sharp, layer)
        elif child is Window:
            if child.visible and child.is_embedded():
                _walk(child, outer * Transform2D(0, Vector2(child.position)), open, 1.0, sharp, Vector2i(1000, 0))
        else:
            _walk(child, outer, open, strength, sharp, layer)

func _note(node: CanvasItem) -> void:
    if node is Sprite2D and node.texture:
        var part: Rect2 = node.region_rect if node.region_enabled else Rect2(Vector2.ZERO, node.texture.get_size())
        if node.region_enabled and not Rect2(Vector2.ZERO, node.texture.get_size()).encloses(part):
            grounds[_base(node.texture)] = true
        part.size /= Vector2(node.hframes, node.vframes)
        part.position += part.size * Vector2(node.frame_coords)
        _picture(node, node.texture, part, node.get_rect(), Vector2.ONE, node.flip_h, node.flip_v)
    elif node is Polygon2D and node.texture and _repeats(node):
        grounds[_base(node.texture)] = true
    elif node is AnimatedSprite2D and node.sprite_frames and node.sprite_frames.has_animation(node.animation):
        var texture: Texture2D = node.sprite_frames.get_frame_texture(node.animation, node.frame)
        if texture:
            var size := texture.get_size()
            _picture(node, texture, Rect2(Vector2.ZERO, size), Rect2(node.offset - (size / 2 if node.centered else Vector2.ZERO), size), Vector2.ONE, node.flip_h, node.flip_v)
    elif node is TextureRect and node.texture:
        _fitted(node, node.texture)
    elif node is TextureButton:
        var texture: Texture2D = node.get(["texture_normal", "texture_pressed", "texture_hover", "texture_disabled", "texture_pressed"][node.get_draw_mode()])
        if texture or node.texture_normal:
            _fitted(node, texture if texture else node.texture_normal)
    elif node is NinePatchRect and node.texture:
        _framed(node, node.texture, node.region_rect, Rect2(Vector2.ZERO, node.size), Vector2(node.patch_margin_left + node.patch_margin_right, node.patch_margin_top + node.patch_margin_bottom),
            Vector2(node.axis_stretch_horizontal, node.axis_stretch_vertical))
    elif node is TextureProgressBar:
        _bar(node)
    elif node is ColorRect:
        if node.color.a > 0.95:
            _cover(node, _seen(place * Rect2(Vector2.ZERO, node.size)), FULL)
    elif node is Panel or node is PanelContainer:
        _style(node, node.get_theme_stylebox("panel"))
    elif node is Button:
        if not node.flat:
            _style(node, node.get_theme_stylebox(["normal", "pressed", "hover", "disabled", "hover_pressed"][node.get_draw_mode()]))
        _text(node, node.text, node.get_theme_font("font"), node.get_theme_font_size("font_size"), node.alignment, VERTICAL_ALIGNMENT_CENTER)
    elif node is Label and node.visible_characters != 0:
        var own: LabelSettings = node.label_settings
        _text(node, node.text, own.font if own and own.font else node.get_theme_font("font"), own.font_size if own else node.get_theme_font_size("font_size"),
            node.horizontal_alignment, node.vertical_alignment, node.autowrap_mode != TextServer.AUTOWRAP_OFF)
    elif node is RichTextLabel and node.visible_characters != 0:
        # Lines higher than the theme's letters have a size of their own in the text.
        var letters: Font = node.get_theme_font("normal_font")
        if letters and node.get_content_height() <= 1.25 * node.get_line_count() * (letters.get_height(node.get_theme_font_size("normal_font_size")) + node.get_theme_constant("line_separation")):
            _text(node, node.get_parsed_text(), letters, node.get_theme_font_size("normal_font_size"), HORIZONTAL_ALIGNMENT_LEFT, VERTICAL_ALIGNMENT_TOP, true)
    elif node is LineEdit:
        _text(node, node.text if node.text and not node.secret else node.placeholder_text, node.get_theme_font("font"), node.get_theme_font_size("font_size"), node.alignment, VERTICAL_ALIGNMENT_CENTER)

# TextureButton counts its ways to fit a picture as TextureRect does.
func _fitted(node: Control, texture: Texture2D) -> void:
    var own := texture.get_size()
    var shown := Rect2(Vector2.ZERO, node.size)
    var mode: int = node.stretch_mode
    if mode == TextureRect.STRETCH_KEEP or mode == TextureRect.STRETCH_KEEP_CENTERED:
        shown.size = own
    elif mode >= TextureRect.STRETCH_KEEP_ASPECT:
        var fit := node.size / own
        shown.size = own * (maxf(fit.x, fit.y) if mode == TextureRect.STRETCH_KEEP_ASPECT_COVERED else minf(fit.x, fit.y))
    if mode in [TextureRect.STRETCH_KEEP_CENTERED, TextureRect.STRETCH_KEEP_ASPECT_CENTERED, TextureRect.STRETCH_KEEP_ASPECT_COVERED]:
        shown.position = (node.size - shown.size) / 2
    if mode == TextureRect.STRETCH_KEEP_ASPECT_COVERED:
        clip = clip.intersection(place * Rect2(Vector2.ZERO, node.size))
    # Tiles keep their own size however large the node is.
    _picture(node, texture, Rect2(Vector2.ZERO, own), shown, own / shown.size if mode == TextureRect.STRETCH_TILE else Vector2.ONE, node.flip_h, node.flip_v)

func _style(node: Control, style: StyleBox) -> void:
    if style is StyleBoxFlat and style.draw_center and style.bg_color.a > 0.95:
        _cover(node, _seen(place * Rect2(Vector2.ZERO, node.size)), FULL)
    elif style is StyleBoxTexture and style.texture and style.modulate_color.a >= 0.15:
        alpha *= style.modulate_color.a
        _framed(node, style.texture, style.region_rect, Rect2(Vector2.ZERO, node.size).grow_individual(style.expand_margin_left, style.expand_margin_top, style.expand_margin_right, style.expand_margin_bottom),
            Vector2(style.texture_margin_left + style.texture_margin_right, style.texture_margin_top + style.texture_margin_bottom), Vector2(style.axis_stretch_horizontal, style.axis_stretch_vertical))

# A frame cut into nine parts, or one that repeats, keeps the size of its pixels at the edges. One that does neither is
# pulled to the node's size, and one with clearly less room than its edges need loses some of them.
func _framed(node: Control, texture: Texture2D, part: Rect2, shown: Rect2, edges: Vector2, repeats: Vector2) -> void:
    if not part.has_area():
        part = Rect2(Vector2.ZERO, texture.get_size())
    var keeps := Vector2.ONE
    for axis in 2:
        if edges[axis] + repeats[axis] > 0 and edges[axis] <= shown.size[axis] * ${GAME_DRAWING_MAX_STRETCH}:
            keeps[axis] = part.size[axis] / maxf(1, shown.size[axis])
    _picture(node, texture, part, shown, keeps, false, false)

# A bar shows up to three pictures, at their own size or pulled to that of the node. Its level is another one than in the
# picture beside it, so it is not looked for there.
func _bar(node: TextureProgressBar) -> void:
    var strength := alpha
    partly = true
    for layer in ["under", "progress", "over"]:
        var texture: Texture2D = node.get("texture_" + layer)
        var fills: bool = layer == "progress"
        alpha = strength * node.get("tint_" + layer).a
        if texture == null or alpha < 0.15 or (fills and node.ratio <= 0):
            continue
        if node.nine_patch_stretch:
            _framed(node, texture, Rect2(), Rect2(Vector2.ZERO, node.size), Vector2(node.stretch_margin_left + node.stretch_margin_right, node.stretch_margin_top + node.stretch_margin_bottom), Vector2.ZERO)
        else:
            var own := Rect2(node.texture_progress_offset if fills else Vector2.ZERO, texture.get_size())
            _picture(node, texture, Rect2(Vector2.ZERO, own.size), own, Vector2.ONE, false, false)

# \`part\` of the texture fills \`shown\` of the node. \`keeps\` takes back what does not enlarge its pixels.
func _picture(node: CanvasItem, texture: Texture2D, part: Rect2, shown: Rect2, keeps: Vector2, flip_h: bool, flip_v: bool) -> void:
    if texture is ViewportTexture or part.size.x < 1 or part.size.y < 1 or not shown.has_area():
        return
    var area := place * shown
    var box := _seen(area)
    if not box.has_area():
        return
    var scale := shown.size / part.size * keeps * Vector2(place.x.length(), place.y.length())
    var item := {"kind": "picture", "name": _title(texture, node), "scale": [snappedf(scale.x, 0.001), snappedf(scale.y, 0.001)], "source": [roundi(part.size.x), roundi(part.size.y)], "texture": _base(texture)}
    if node is Control:
        item.control = true
    if box.size.x * box.size.y >= 0.002:
        var seen := _looks(texture, part)
        var shape: String = seen.shape
        if seen.soft:
            item.soft = true
        # Where the figure is in its picture, without the empty air around it.
        if keeps == Vector2.ONE and seen.solid.has_area():
            var solid: Rect2 = seen.solid
            if flip_h:
                solid.position.x = 1 - solid.end.x
            if flip_v:
                solid.position.y = 1 - solid.end.y
            area = place * Rect2(shown.position + shown.size * solid.position, shown.size * solid.size)
            box = _seen(area)
            if flip_h != (place.x.x < 0):
                shape = _mirrored(shape)
        else:
            shape = FULL
        if partly or not clip.grow(1).encloses(area) or flip_v or absf(place.x.y) > 0.02 * absf(place.x.x):
            item.cut = true
        elif seen.solid.has_area():
            item.shape = shape
            if seen.opaque:
                _cover(node, box, shape)
    if nearest:
        item.pixelated = true
    _add(node, item, box)

func _text(node: Control, said: String, font: Font, size: int, across: int, down: int, wraps := false) -> void:
    var words := node.tr(said).strip_edges()
    if words == "" or font == null:
        return
    var needs := font.get_multiline_string_size(words, HORIZONTAL_ALIGNMENT_LEFT, node.size.x if wraps else -1.0, size).min(node.size)
    var free := (node.size - needs) * Vector2([0, 0.5, 1, 0][across], [0, 0.5, 1, 0][down])
    _add(node, {"kind": "text", "name": " ".join(words.split("\\n", false)).left(40), "scale": [snappedf(place.x.length(), 0.001), snappedf(place.y.length(), 0.001)],
        "size": snappedf(size * place.y.length(), 0.001)}, _seen(place * Rect2(free, needs)))

func _add(node: CanvasItem, item: Dictionary, box: Rect2) -> void:
    if not box.has_area():
        return
    if node is BaseButton and not node.disabled:
        item.pressable = true
    item.box = [box.position.x, box.position.y, box.size.x, box.size.y].map(func(value): return snappedf(value, 0.0001))
    item.depth = depth
    item.turn = turn
    items.append(item)

# The part of the screen, as parts of its size. Empty where the node is outside of it.
func _seen(area: Rect2) -> Rect2:
    var inside := area.intersection(clip)
    return Rect2(inside.position / view.size, inside.size / view.size) if inside.size.x >= 2 and inside.size.y >= 2 else Rect2()

# A shader may leave holes, so what it draws hides nothing.
func _cover(node: CanvasItem, box: Rect2, shape: String) -> void:
    if alpha > 0.95 and box.has_area() and not node.material is ShaderMaterial and not node.use_parent_material:
        covers.append({"box": box, "shape": shape, "depth": depth, "turn": turn})

# Leaves out what stands behind something else and marks what does in part.
func _is_seen(item: Dictionary) -> bool:
    var over := covers.filter(func(cover): return cover.depth > item.depth or (cover.depth == item.depth and cover.turn > item.turn))
    var hidden := 0
    for i in 64:
        var at := Vector2(item.box[0] + (i % 8 + 0.5) / 8 * item.box[2], item.box[1] + (i / 8 + 0.5) / 8 * item.box[3])
        for cover in over:
            if cover.box.has_point(at) and _fills(cover.shape, (at - cover.box.position) / cover.box.size):
                hidden += 1
                break
    if hidden > 6 and item.erase("shape"):
        item.cut = true
    return hidden < 58

func _fills(shape: String, at: Vector2) -> bool:
    var cell := Vector2i(at * 16).min(Vector2i(15, 15))
    return shape.substr(cell.y * 4, 4).hex_to_int() >> (15 - cell.x) & 1 == 1

func _repeats(node: Node) -> bool:
    while node is CanvasItem and node.texture_repeat == CanvasItem.TEXTURE_REPEAT_PARENT_NODE:
        node = node.get_parent()
    return node is CanvasItem and node.texture_repeat != CanvasItem.TEXTURE_REPEAT_DISABLED

# The file behind a picture that was cut from a sheet.
func _base(texture: Texture2D) -> int:
    return texture.atlas.get_instance_id() if texture is AtlasTexture and texture.atlas else texture.get_instance_id()

func _title(texture: Texture2D, node: Node) -> String:
    var from := texture.resource_path
    if texture is AtlasTexture and texture.atlas and (from == "" or from.contains("::")):
        from = texture.atlas.resource_path
    return str(node.name).left(80) if from == "" or from.contains("::") else from.trim_prefix("res://").right(80)

# Whether a picture has no edges, only light or a fill, which part of it is not empty, and whether one can see through that part.
func _looks(texture: Texture2D, part: Rect2) -> Dictionary:
    var key := str(texture.get_instance_id(), part)
    if not looks.has(key):
        looks[key] = {"soft": texture is GradientTexture1D or texture is GradientTexture2D or texture is NoiseTexture2D, "solid": Rect2(), "shape": "", "opaque": false}
        var kept := texture.get_image()
        # Godot may keep that one and hand it to the game as well.
        var image: Image = kept.duplicate() if kept and not kept.is_empty() else null
        if image and (not image.is_compressed() or image.decompress() == OK):
            # A part larger than its texture repeats it.
            _read(image.get_region(Rect2i(part)) if Rect2(Vector2.ZERO, image.get_size()).encloses(part) else image, looks[key])
    return looks[key]

func _read(image: Image, into: Dictionary) -> void:
    image.convert(Image.FORMAT_RGBA8)
    image.resize(mini(image.get_width(), 96), mini(image.get_height(), 96), Image.INTERPOLATE_TRILINEAR)
    var w := image.get_width()
    var h := image.get_height()
    var data := image.get_data()
    var edges := 0
    var filled := 0
    var opaque := 0
    var first := Vector2i(w, h)
    var last := Vector2i(-1, -1)
    for y in h:
        for x in w:
            var at := (y * w + x) * 4
            if data[at + 3] > 40:
                filled += 1
                opaque += 1 if data[at + 3] > 230 else 0
                first = first.min(Vector2i(x, y))
                last = last.max(Vector2i(x, y))
            if x < w - 1 and y < h - 1 and maxi(_apart(data, at, at + 4), _apart(data, at, at + w * 4)) > 40:
                edges += 1
    into.soft = into.soft or edges < w * h * 0.002
    into.opaque = filled > 0 and opaque > filled * 0.85
    if filled == 0:
        return
    var size := last - first + Vector2i.ONE
    into.solid = Rect2(Vector2(first) / Vector2(w, h), Vector2(size) / Vector2(w, h))
    # Which cells of a 16 by 16 grid over the figure it fills, a row to four digits. Rounded corners do not count.
    var rows := ""
    var cells := 0
    for row in 16:
        var bits := 0
        for column in 16:
            var at := (first.y + int((row + 0.5) * size.y / 16.0)) * w + first.x + int((column + 0.5) * size.x / 16.0)
            bits = bits * 2 + (1 if data[at * 4 + 3] > 40 else 0)
            cells += bits & 1
        rows += "%04x" % bits
    into.shape = rows if cells < 230 else FULL

func _apart(data: PackedByteArray, a: int, b: int) -> int:
    var most := absi(data[a + 3] - data[b + 3])
    for i in 3:
        most = maxi(most, absi(data[a + i] * data[a + 3] - data[b + i] * data[b + 3]) / 255)
    return most

func _mirrored(shape: String) -> String:
    var rows := ""
    for row in shape.length() / 4:
        var bits := shape.substr(row * 4, 4).hex_to_int()
        var turned := 0
        for i in 16:
            turned = turned * 2 + (bits >> i & 1)
        rows += "%04x" % turned
    return rows
`;

/**
 * For the drivers. A project may turn script warnings into errors, and then its rules refuse the eye. The game is
 * compared without measures, and the refusal is none of its own errors.
 */
export const GODOT_LOOK = `
var eye: RefCounted

func _write_look(eye_file: String, file: String) -> void:
    var printed := Engine.print_error_messages
    Engine.print_error_messages = false
    if eye == null:
        var script: GDScript = load(eye_file)
        if script != null and script.can_instantiate():
            eye = script.new()
    if eye != null:
        var output := FileAccess.open(file, FileAccess.WRITE)
        output.store_string(str(eye.call("look", get_tree().root)))
        output.close()
    Engine.print_error_messages = printed
`;

/** Runs beside a plain capture and looks at the frame that becomes the screenshot. */
const GODOT_SCREEN_WATCHER = `extends Node

var tick := 0

func _ready() -> void:
    process_mode = Node.PROCESS_MODE_ALWAYS

func _process(_delta: float) -> void:
    if tick == FRAME:
        RenderingServer.frame_pre_draw.connect(_look, CONNECT_ONE_SHOT)
    tick += 1

func _look() -> void:
    _write_look("res://NAME_eye.gd", "res://NAME.json")
${GODOT_LOOK}`;

/** The eye beside a driver of the same name. */
export const addGodotEye = (copy: string, name: string): Promise<void> => writeFile(path.join(copy, `${name}_eye.gd`), GODOT_DRAWING_EYE, { flag: 'wx' });

/** What the eye wrote down. Null when it did not, and when the game has nothing that can be measured. */
export async function readGodotDrawing(copy: string, file: string): Promise<GameDrawing | null> {
  const drawing = parseGameDrawing((await readPlaybackBytes(copy, file, GAME_DRAWING_MAX_CHARS).catch(() => null))?.toString('utf8'));
  return drawing?.items.length ? drawing : null;
}

/** Has the private copy in `config`'s folder measure one frame of its recording. */
export async function watchGodotScreen(copy: string, config: string, frame: number): Promise<() => Promise<GameDrawing | null>> {
  const name = 'pixo_screen_' + randomUUID().replaceAll('-', '');
  await addGodotEye(copy, name);
  await writeFile(path.join(copy, name + '.gd'), GODOT_SCREEN_WATCHER.replace('FRAME', String(Math.round(frame))).replaceAll('NAME', name), { flag: 'wx' });
  await appendFile(config, `\n[autoload]\n${name}="*res://${name}.gd"\n`);
  return () => readGodotDrawing(copy, name + '.json');
}
