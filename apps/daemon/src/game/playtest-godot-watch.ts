import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_WATCH_COST, GAME_WATCH_FLAGS, GAME_WATCH_LIMITS, GAME_WATCH_MASK, GAME_WATCH_NOTES, GAME_WATCH_STATE_MS } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';
import { GODOT_MOVIE_FPS } from './playtest-godot-movie.js';

/**
 * Writes down what a Godot game draws while a fast playtest runs, and tells a player what is on the screen.
 * The same notes as `GAME_WATCHER` in `game-watch-page.ts` makes for web games: change both together.
 */
const GODOT_WATCHER = `extends RefCounted

const N := ${GAME_WATCH_MASK}
const SOFT := ${GAME_WATCH_FLAGS.soft}
const TEXT := ${GAME_WATCH_FLAGS.text}
const SHAPE := ${GAME_WATCH_FLAGS.shape}
const SPARKS := ${GAME_WATCH_FLAGS.sparks}
var root: Window
# The window as the input script and the player count it.
var window := Vector2(1280, 720)
var output: FileAccess
var written := 0
var pictures := {}
var layers := {}
var _known := {}
var fields := {}
var order := []
var ids := 0
var stamp := 0
var seen_at := -1
var due := -1
var state_due := -1
var every := 1
var cost := 0
var looks := 0
var since := 0
var changed := []
var words := []
var drawn := {}
var number_end := RegEx.create_from_string("[-_ ./]*[0-9]+$")
var spaces := RegEx.create_from_string("\\\\s+")

func _say(note: Array) -> void:
    if output == null or written > ${GAME_WATCH_LIMITS.bytes}:
        return
    var line := JSON.stringify(note)
    written += line.length() + 1
    output.store_line(line)

func input(ms: int, kind: String, what: Variant) -> void:
    _say(["i", ms, kind, [what.x, what.y] if what is Vector2 else what, under(what).map(func(thing): return thing.id) if what is Vector2 else []])

# One look at frame \`tick\`. \`read\` gives the state of the game.
func look(tick: int, ms: int, read: Callable) -> void:
    if tick < due:
        return
    var began := Time.get_ticks_usec()
    due = tick + every
    see(ms)
    if ms >= state_due:
        state_due = ms + ${GAME_WATCH_STATE_MS} - 1
        var flat := {}
        _flat(read.call(), "", 0, flat)
        var news := {}
        for key in flat:
            if not fields.has(key) or typeof(fields[key]) != typeof(flat[key]) or fields[key] != flat[key]:
                fields[key] = flat[key]
                news[key] = flat[key]
        if not news.is_empty():
            _say(["f", news])
    # A full screen of monsters must not make the playtest slow: then it looks less often.
    cost += Time.get_ticks_usec() - began
    looks += 1
    if looks % 60 == 0:
        if since > 0 and cost > maxf((Time.get_ticks_usec() - since) * 0.12, every * 60 * 1000000.0 / ${GODOT_MOVIE_FPS} * ${GAME_WATCH_COST}) and every < 4:
            every += 1
        since = Time.get_ticks_usec()
        cost = 0

func _flat(value: Variant, path: String, deep: int, found: Dictionary) -> void:
    if found.size() >= ${GAME_WATCH_NOTES.fields}:
        return
    if value is int or value is float:
        if is_finite(value):
            found[path.left(80)] = snappedf(value, 0.01)
    elif value is String or value is StringName:
        found[path.left(80)] = str(value).left(40)
    elif value is bool:
        found[path.left(80)] = value
    elif deep < 3 and value is Dictionary:
        for key in value:
            _flat(value[key], str(key) if path == "" else path + "." + str(key), deep + 1, found)
    elif deep < 3 and value is Array:
        if value.size() > 24:
            found[(path + ".length").left(80)] = value.size()
        else:
            for index in value.size():
                var item: Variant = value[index]
                _flat(item, path + "." + str(item.get("id", item.get("name", index)) if item is Dictionary else index), deep + 1, found)

# Goes through everything drawn, and writes down what is not as it was.
func see(ms: int) -> void:
    stamp += 1
    seen_at = ms
    order = []
    changed = []
    words = []
    var by := root.get_final_transform()
    var size := Vector2(root.size)
    _visit(root, by.scaled(window / size), Color.WHITE, 0)
    var gone := []
    for node in _known.keys():
        if _known[node].stamp != stamp:
            if not _known[node].last.is_empty():
                gone.append(_known[node].id)
            _known.erase(node)
    # Even when nothing changed: that is what a click in vain looks like.
    _say(["s", ms, changed, gone])
    for item in words:
        _say(item)

func _visit(node: Node, outer: Transform2D, tint: Color, group: int) -> void:
    if order.size() >= ${GAME_WATCH_NOTES.things}:
        return
    if node is CanvasItem:
        if not node.visible:
            return
        tint = node.modulate if node.top_level else tint * node.modulate
        if tint.a < 0.04:
            return
        if node is Node2D or node is Control:
            group = _note(node, outer, tint * node.self_modulate, group)
    elif node is CanvasLayer:
        if not node.visible:
            return
        tint = Color.WHITE
        group = 0
    for child in node.get_children():
        if child is SubViewport:
            if node is SubViewportContainer and node.is_visible_in_tree():
                var size: Vector2 = node.size if node.stretch else Vector2(child.size)
                _visit(child, outer * node.get_global_transform_with_canvas() * Transform2D(0, size / child.get_visible_rect().size, 0, Vector2.ZERO), tint, 0)
        elif not child is Window:
            _visit(child, outer, tint, group)

# Writes down one node, and says which group its children belong to.
func _note(node: CanvasItem, outer: Transform2D, tint: Color, group: int) -> int:
    var one: Variant = null
    var area := Rect2()
    var turned := [false, false]
    var version := 0
    if node is Sprite2D and node.texture:
        var part: Rect2 = node.region_rect if node.region_enabled else Rect2(Vector2.ZERO, node.texture.get_size())
        part.size /= Vector2(node.hframes, node.vframes)
        part.position += part.size * Vector2(node.frame_coords)
        one = _picture(node, node.texture, part, "", node.frame if node.hframes * node.vframes > 1 else -1)
        area = node.get_rect()
        turned = [node.flip_h, node.flip_v]
    elif node is AnimatedSprite2D and node.sprite_frames and node.sprite_frames.has_animation(node.animation):
        var texture: Texture2D = node.sprite_frames.get_frame_texture(node.animation, node.frame)
        if texture:
            one = _picture(node, texture, Rect2(Vector2.ZERO, texture.get_size()), str(node.animation), -1)
            area = Rect2(node.offset - (texture.get_size() / 2 if node.centered else Vector2.ZERO), texture.get_size())
            turned = [node.flip_h, node.flip_v]
    elif (node is TextureRect or node is NinePatchRect) and node.texture:
        one = _picture(node, node.texture, Rect2(Vector2.ZERO, node.texture.get_size()), "", -1)
        area = Rect2(Vector2.ZERO, node.size)
    elif node is TextureButton and node.texture_normal:
        one = _picture(node, node.texture_normal, Rect2(Vector2.ZERO, node.texture_normal.get_size()), "", -1)
        area = Rect2(Vector2.ZERO, node.size)
    elif node is Label or node is RichTextLabel or node is Button:
        one = _plain("text", TEXT)
        area = Rect2(Vector2.ZERO, node.size)
    elif node is GPUParticles2D or node is CPUParticles2D:
        one = _plain("sparks", SPARKS)
        version = 1 if node.emitting else 0
    elif node is ColorRect or node is Range or node is Panel or node is PanelContainer or node is Polygon2D or node is Line2D:
        one = _plain(node.get_class().to_lower(), SHAPE)
        area = Rect2(Vector2.ZERO, node.size) if node is Control else Rect2()
        version = roundi(node.value * 100) if node is Range else node.color.to_rgba32() if node is ColorRect or node is Polygon2D else node.default_color.to_rgba32() if node is Line2D else 0
    elif node.has_method("_draw"):
        # What it draws cannot be seen from outside, only that it drew something anew.
        one = _plain("drawing", SHAPE)
        if not drawn.has(node.get_instance_id()):
            drawn[node.get_instance_id()] = 0
            node.draw.connect(_drew.bind(node.get_instance_id()))
        version = drawn[node.get_instance_id()]
    var thing: Dictionary = _known.get(node, {})
    if thing.is_empty():
        ids += 1
        thing = {"id": ids, "last": [], "text": null, "node": node}
        _known[node] = thing
    thing.stamp = stamp
    var inside := group
    if node.get_child_count() > 0:
        inside = thing.id
        if thing.get("inside") != group:
            thing.inside = group
            _say(["g", thing.id, group, "" if str(node.name).begins_with("@") else str(node.name).left(60)])
    if one == null:
        return inside
    var canvas := outer * node.get_canvas_transform()
    var layer := _layer(node.get_canvas(), canvas)
    var place := node.get_global_transform()
    var from := place * Vector2(area.end.x if turned[0] else area.position.x, area.end.y if turned[1] else area.position.y)
    var across := place.basis_xform(Vector2(-area.size.x if turned[0] else area.size.x, 0))
    var down := place.basis_xform(Vector2(0, -area.size.y if turned[1] else area.size.y))
    var glows: bool = node.material is CanvasItemMaterial and node.material.blend_mode == CanvasItemMaterial.BLEND_MODE_ADD
    var box := Rect2(canvas * from, Vector2.ZERO).expand(canvas * (from + across)).expand(canvas * (from + down)).expand(canvas * (from + across + down))
    if not Rect2(Vector2.ZERO, window).grow(80).intersects(box, true) and one.flags & (SHAPE | SPARKS) == 0:
        thing.stamp = 0
        return inside
    thing.merge({"one": one, "from": from, "across": across, "down": down, "canvas": canvas, "box": box, "alpha": tint.a, "glows": glows, "group": group}, true)
    order.append(thing)
    var now := [one.id, layer, group, snappedf(across.x, 0.1), snappedf(across.y, 0.1), snappedf(down.x, 0.1), snappedf(down.y, 0.1), snappedf(from.x, 0.1), snappedf(from.y, 0.1), roundi(tint.a * 50) * 2, tint.to_rgba32() >> 8, version]
    # For how long it has stood where it is, as strong as it is. Its words may change meanwhile.
    if thing.last.is_empty() or layers[node.get_canvas()].since == seen_at or now.slice(3, 10) != thing.last.slice(3, 10):
        thing.since = seen_at
    if now != thing.last:
        thing.last = now
        changed.append([thing.id] + now)
    if one.flags == TEXT and (thing.text == null or thing.text != node.text):
        thing.text = node.text
        thing.words = spaces.sub(node.get_parsed_text() if node is RichTextLabel else node.tr(node.text), " ", true).strip_edges().left(60)
        words.append(["t", thing.id, thing.words])
    return inside

func _drew(id: int) -> void:
    drawn[id] += 1

func _layer(canvas: RID, by: Transform2D) -> int:
    if not layers.has(canvas):
        ids += 1
        layers[canvas] = {"id": ids, "at": [], "moved": 0, "since": 0}
    var at := [snappedf(by.x.x, 0.001), snappedf(by.origin.x, 0.1), snappedf(by.y.y, 0.001), snappedf(by.origin.y, 0.1)]
    if at != layers[canvas].at:
        layers[canvas].at = at
        layers[canvas].moved += 1
        layers[canvas].since = seen_at
        _say(["l", layers[canvas].id] + at)
    return layers[canvas].id

func _plain(name: String, flags: int) -> Dictionary:
    return pictures[name] if pictures.has(name) else _new_picture(name, name, name, Vector2.ZERO, "", flags)

func _new_picture(key: String, name: String, kind: String, size: Vector2, mask: String, flags: int) -> Dictionary:
    pictures[key] = {"id": pictures.size() + 1, "name": name.left(60), "mask": mask, "flags": flags}
    _say(["p", pictures[key].id, name.left(60), kind.left(60), roundi(size.x), roundi(size.y), mask, flags])
    return pictures[key]

func _picture(node: CanvasItem, texture: Texture2D, part: Rect2, move: String, frame: int) -> Dictionary:
    var light: bool = node.material is CanvasItemMaterial and node.material.blend_mode == CanvasItemMaterial.BLEND_MODE_ADD
    var key := str(texture.get_instance_id(), part, move, light)
    if pictures.has(key):
        return pictures[key]
    var name := _title(node, texture)
    var kind := number_end.sub(name, "")
    if frame >= 0:
        name += " " + str(frame)
    if move != "":
        kind = (kind if kind != "" else name) + " " + move
    var bits := PackedByteArray()
    var firm := 0
    var painted := 0
    var kept: Image = null if texture is ViewportTexture else texture.get_image()
    var image: Image = kept.duplicate() if kept and not kept.is_empty() else null
    if image and (not image.is_compressed() or image.decompress() == OK) and Rect2(Vector2.ZERO, image.get_size()).encloses(part) and int(part.size.x) > 0 and int(part.size.y) > 0:
        image = image.get_region(Rect2i(part))
        image.convert(Image.FORMAT_RGBA8)
        image.resize(N, N, Image.INTERPOLATE_TRILINEAR)
        var data := image.get_data()
        bits.resize(N * N / 8)
        for i in N * N:
            var alpha := data[i * 4 + 3]
            if alpha > 90:
                bits[i >> 3] |= 128 >> (i & 7)
                painted += 1
            if alpha > 190:
                firm += 1
    var soft: bool = bits.size() > 0 and firm <= N * N * 0.04 or texture is GradientTexture1D or texture is GradientTexture2D or texture is NoiseTexture2D
    return _new_picture(key, name, kind if kind != "" else name, part.size, bits.hex_encode() if painted else "", SOFT if soft or light else 0)

func _title(node: Node, texture: Texture2D) -> String:
    var from := texture.resource_path
    if texture is AtlasTexture and texture.atlas and (from == "" or from.contains("::")):
        from = texture.atlas.resource_path
    if from != "" and not from.contains("::"):
        var file := from.get_file().get_basename()
        # Files of one figure are often called a01, so its folder says who it is.
        return file if number_end.sub(file, "").length() > 2 else from.get_base_dir().get_file() + " " + file
    while node and str(node.name).begins_with("@") and node.get_parent():
        node = node.get_parent()
    return str(node.name)

# Whether a place in the window lies on what is painted of a thing.
func _covers(thing: Dictionary, at: Vector2) -> bool:
    if not thing.box.has_point(at):
        return false
    if thing.one.flags & TEXT:
        return true
    var cut := Transform2D(thing.across, thing.down, thing.from)
    if thing.one.mask == "" or is_zero_approx(cut.determinant()):
        return false
    var place: Vector2 = cut.affine_inverse() * (thing.canvas.affine_inverse() * at)
    if place.x < 0 or place.x >= 1 or place.y < 0 or place.y >= 1:
        return false
    var cell := int(place.y * N) * N + int(place.x * N)
    return thing.one.mask.substr(cell >> 2, 1).hex_to_int() & (8 >> (cell & 3)) != 0

func under(at: Vector2) -> Array:
    var found := []
    for index in range(order.size() - 1, -1, -1):
        var thing: Dictionary = order[index]
        # Light and shadows are drawn over things without hiding them.
        if (thing.one.flags & TEXT or thing.one.mask != "" and thing.one.flags & SOFT == 0 and thing.alpha > 0.3) and _covers(thing, at):
            found.append(thing)
            if found.size() >= 6:
                break
    return found

# ---- What a player sees now, the topmost first. Given to play() as its third argument.
var _listed := -1
var _list := []
var now := 0

var things: Array:
    get:
        if _listed != now:
            if seen_at != now:
                see(now)
            _listed = now
            _list = []
            for index in range(order.size() - 1, -1, -1):
                var thing: Dictionary = order[index]
                if _list.size() >= ${GAME_WATCH_NOTES.seen}:
                    break
                if thing.alpha < 0.3 or thing.one.flags & ~TEXT or (thing.one.mask == "" and thing.one.flags & TEXT == 0) or not Rect2(Vector2.ZERO, window).intersects(thing.box):
                    continue
                if thing.one.flags & TEXT and thing.words == "":
                    continue
                var item := {"name": thing.one.name, "box": [roundi(thing.box.position.x), roundi(thing.box.position.y), roundi(thing.box.size.x), roundi(thing.box.size.y)], "at": [roundi(thing.box.get_center().x), roundi(thing.box.get_center().y)], "id": thing.id}
                if thing.one.flags & TEXT:
                    item.text = thing.words
                    item.name = str(thing.node.name)
                if thing.node is BaseButton and not thing.node.disabled:
                    item.press = true
                _list.append(item)
        return _list

func find(what: String) -> Array:
    var wanted := what.to_lower()
    return things.filter(func(item): return item.name.to_lower().contains(wanted) or str(item.get("text", "")).to_lower().contains(wanted))

func spot(what: Variant) -> Variant:
    var items: Array = [what] if what is Dictionary else find(str(what))
    # The biggest first: a figure often has a small picture of itself in a list.
    items.sort_custom(func(a, b): return a.box[2] * a.box[3] > b.box[2] * b.box[3])
    for item in items:
        for thing in order:
            if thing.id == item.get("id"):
                var at: Variant = _spot(thing)
                if at != null:
                    return at
    return null

func _spot(thing: Dictionary) -> Variant:
    var tries := [Vector2.ZERO]
    for far in [0.12, 0.24, 0.36, 0.46]:
        for index in 8:
            tries.append(Vector2.from_angle(index * PI / 4) * far)
    for by in tries:
        var at: Vector2 = (thing.box.get_center() + by * thing.box.size).round()
        if not Rect2(Vector2.ONE, window - Vector2.ONE * 2).has_point(at) or not _covers(thing, at):
            continue
        var above := under(at).filter(func(other): return other.one.flags & TEXT == 0)
        if above.is_empty() or above[0].id == thing.id or thing.one.flags & TEXT or (thing.group > 0 and above[0].group == thing.group):
            return [at.x, at.y]
    return null
`;

/** Puts the watcher beside the input driver, which loads it by this name. */
export async function addGodotWatcher(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_watch.gd'), GODOT_WATCHER, { flag: 'wx' });
}

/** The notes of a round, as the game's process left them. A line that was cut off at the end is left out. */
export async function readGodotWatch(copy: string, name: string): Promise<unknown[]> {
  const bytes = await readPlaybackBytes(copy, name + '.watch.jsonl', GAME_WATCH_LIMITS.bytes + 1024 * 1024).catch(() => null);
  const notes: unknown[] = [];
  for (const line of bytes?.toString('utf8').split('\n') ?? []) if (line) try { notes.push(JSON.parse(line)); } catch { break; }
  return notes;
}
