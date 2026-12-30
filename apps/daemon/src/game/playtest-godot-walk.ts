import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_HIDDEN, GAME_WALK_FLIES, GAME_WALK_HEALTH, GAME_WALK_LIMITS } from '@openpixo/contracts';
import { addGodotHider } from './playtest-godot-hidden.js';
import { readPlaybackBytes } from './playtest-godot-input.js';

/**
 * The player of a Godot game's walk, in the private copy of the game. The same steps in the same order as
 * `GAME_WALKER` for web games: change both together. It reads the scene tree and presses keys, nothing else.
 */
const GODOT_WALKER = `extends RefCounted

signal asked

const SETS := [{"right": "D", "left": "A", "down": "S", "up": "W"}, {"right": "ArrowRight", "left": "ArrowLeft", "down": "ArrowDown", "up": "ArrowUp"}]
const SIGNS := {"right": Vector2.RIGHT, "left": Vector2.LEFT, "down": Vector2.DOWN, "up": Vector2.UP}
var trace := {"ended": "time", "views": [], "trail": [], "stops": [], "lost": [], "hits": []}
var root: Window
# The project's own player answers its menus. Where to go is decided here.
var helper: Object
var hider: Object
var seen_by_helper: Object
var health := ""
var wish := {}
var state := {}
var now := 0
var over := false
var began := false
var helped := 0

var hero: Node
var group := {}
var foot := Vector2.ZERO
var tall := 0.0
var wide := 0.0
var keys: Dictionary = SETS[0]
var way := {}
var leap := INF
var jump := ""
var turned := false
var held := ""
var came: Variant = null
var trail_last: Variant = null

var seen := 0
var away := 0
var stepped := 0
var life: Variant = null
var last_hit := -1000000
var moved_at := 0
var moved := Vector2.ZERO
var stops_then := 0
var lost_apart := 0.0
var known := {}
var touches := {}
var hit_kinds := {}
var painted := {}
# Cells of a picture that are looked at in each direction.
var fine := 96
var health_name := RegEx.create_from_string("(?i)${GAME_WALK_HEALTH}")
var number_end := RegEx.create_from_string("[-_ ]*[0-9]+$")

func play(fields: Dictionary, ms: int) -> Dictionary:
    now = ms
    state = fields
    if not over:
        _watch()
        _look_for()
    if helper and not over:
        var help: Variant = helper.callv("play", [fields, ms] + ([seen_by_helper] if seen_by_helper else []))
        if help is Dictionary and (help.get("press") != null or help.get("click") != null):
            helped += 1
            help.erase("hold")
            help.erase("done")
            return help
    if over:
        return {"done": true}
    wish = {}
    if began:
        asked.emit()
    else:
        began = true
        _walk()
    return {"done": true} if over else wish

func written() -> Dictionary:
    var touched := touches.values().filter(func(touch): return touch.seconds >= 0.3)
    touched.sort_custom(func(a, b): return a.seconds > b.seconds if a.lost == b.lost else a.lost > b.lost)
    var all := trace.duplicate()
    all.merge({"lostApart": snappedf(lost_apart, 0.1), "unseen": snappedf(float(away) / seen, 0.001) if seen else 0.0, "crossed": _count("through"), "stoppedBy": _count("stopped"),
        "touched": touched.slice(0, ${GAME_WALK_LIMITS.things}).map(func(touch): return {"name": touch.name, "seconds": snappedf(touch.seconds, 0.1), "lost": snappedf(touch.lost, 0.1), "pushed": snappedf(touch.pushed, 0.1)})})
    var folk_seen := _everybody()
    if not folk_seen.is_empty():
        all.others = folk_seen
    return all

func _count(what: String) -> Array:
    var names := {}
    if trace.get("way") == "all":
        for one in known.values():
            if not one.moved and int(one[what]) > (1 if what == "through" else 0):
                names[one.name] = names.get(one.name, 0) + 1
    var found := names.keys().map(func(id): return {"name": id, "count": names[id]})
    found.sort_custom(func(a, b): return a.count > b.count)
    return found.slice(0, ${GAME_WALK_LIMITS.things})

# ---- What is drawn now: each thing with its place and painted box in the world.
var shown_at := -1
var shown := {}

func _places() -> Dictionary:
    if shown_at != now:
        shown_at = now
        shown = {}
        _visit(root, Transform2D.IDENTITY, 1.0)
    return shown

func _visit(node: Node, outer: Transform2D, strength: float) -> void:
    if shown.size() >= 3000 or node is Parallax2D or node is ParallaxBackground:
        return
    if node is CanvasItem:
        if not node.visible:
            return
        strength = node.modulate.a * (1.0 if node.top_level else strength)
        if strength < 0.15:
            return
        if node is Node2D or node is TextureRect:
            _note(node, outer, strength * node.self_modulate.a)
    elif node is CanvasLayer:
        if not node.visible:
            return
        strength = 1.0
    for child in node.get_children():
        if child is SubViewport:
            if node is SubViewportContainer and node.is_visible_in_tree():
                var size: Vector2 = node.size if node.stretch else Vector2(child.size)
                _visit(child, outer * node.get_global_transform_with_canvas() * Transform2D(0, size / child.get_visible_rect().size, 0, Vector2.ZERO), strength)
        elif not child is Window:
            _visit(child, outer, strength)

func _note(node: CanvasItem, outer: Transform2D, alpha: float) -> void:
    var texture: Texture2D
    var part := Rect2()
    var area := Rect2()
    var flips := [false, false]
    if node is Sprite2D and node.texture:
        texture = node.texture
        part = node.region_rect if node.region_enabled else Rect2(Vector2.ZERO, texture.get_size())
        part.size /= Vector2(node.hframes, node.vframes)
        part.position += part.size * Vector2(node.frame_coords)
        area = node.get_rect()
        flips = [node.flip_h, node.flip_v]
    elif node is AnimatedSprite2D and node.sprite_frames and node.sprite_frames.has_animation(node.animation):
        texture = node.sprite_frames.get_frame_texture(node.animation, node.frame)
        if texture:
            part = Rect2(Vector2.ZERO, texture.get_size())
            area = Rect2(node.offset - (part.size / 2 if node.centered else Vector2.ZERO), part.size)
            flips = [node.flip_h, node.flip_v]
    elif node is TextureRect and node.texture:
        texture = node.texture
        part = Rect2(Vector2.ZERO, texture.get_size())
        area = Rect2(Vector2.ZERO, node.size)
    var to_world: Transform2D = node.get_global_transform()
    var thing := {"node": node, "at": to_world.origin, "canvas": node.get_canvas(), "lens": outer * node.get_canvas_transform(), "lean": absf(atan2(to_world.x.y, absf(to_world.x.x))), "picture": false, "name": _title(node, texture), "look": str(texture.get_instance_id(), part) if texture else ""}
    thing.kind = number_end.sub(thing.name, "") if number_end.sub(thing.name, "") != "" else thing.name
    if texture and part.has_area() and area.has_area():
        var look := _painted(texture, part)
        var firm: Rect2 = look.box
        if flips[0]:
            firm.position.x = 1 - firm.end.x
        if flips[1]:
            firm.position.y = 1 - firm.end.y
        thing.box = to_world * Rect2(area.position + area.size * firm.position, area.size * firm.size)
        var glows: bool = node.material is CanvasItemMaterial and node.material.blend_mode == CanvasItemMaterial.BLEND_MODE_ADD
        thing.picture = not look.soft and not glows and alpha > 0.5
        var turn := Vector2(-1 if flips[0] else 1, -1 if flips[1] else 1)
        # Its id only: the walk is still waiting for its next turn when the game quits, and a picture it held on to would count as leaked.
        thing.merge({"texture": texture.get_instance_id(), "part": part, "alpha": alpha, "soft": look.soft or glows,
            "cut": thing.lens * to_world * Transform2D(Vector2(area.size.x * turn.x, 0), Vector2(0, area.size.y * turn.y), Vector2(area.end.x if flips[0] else area.position.x, area.end.y if flips[1] else area.position.y))})
    shown[node] = thing

# The part of a picture that is painted, in parts of it, and whether it is only a soft light or a shadow.
func _painted(texture: Texture2D, part: Rect2) -> Dictionary:
    var key := str(texture.get_instance_id(), part)
    if painted.has(key):
        return painted[key]
    painted[key] = {"box": Rect2(0, 0, 1, 1), "soft": texture is GradientTexture1D or texture is GradientTexture2D or texture is NoiseTexture2D}
    var kept: Image = null if texture is ViewportTexture else texture.get_image()
    var image: Image = kept.duplicate() if kept and not kept.is_empty() else null
    if image and (not image.is_compressed() or image.decompress() == OK) and Rect2(Vector2.ZERO, image.get_size()).encloses(part) and int(part.size.x) > 0 and int(part.size.y) > 0:
        image = image.get_region(Rect2i(part))
        image.convert(Image.FORMAT_RGBA8)
        image.resize(mini(image.get_width(), fine), mini(image.get_height(), fine), Image.INTERPOLATE_TRILINEAR)
        var w := image.get_width()
        var h := image.get_height()
        var data := image.get_data()
        var first := Vector2(w, h)
        var last := Vector2(-1, -1)
        var firm := 0
        for y in h:
            for x in w:
                var a := data[(y * w + x) * 4 + 3]
                if a > 100:
                    first = first.min(Vector2(x, y))
                    last = last.max(Vector2(x, y))
                    firm += 1 if a > 200 else 0
        if last.x < 0:
            painted[key].soft = true
        else:
            painted[key] = {"box": Rect2(first / Vector2(w, h), (last + Vector2.ONE - first) / Vector2(w, h)), "soft": firm < w * h * 0.05}
    return painted[key]

func _title(node: Node, texture: Texture2D) -> String:
    var from := texture.resource_path if texture else ""
    if texture is AtlasTexture and texture.atlas and (from == "" or from.contains("::")):
        from = texture.atlas.resource_path
    if from != "" and not from.contains("::"):
        # Files of one figure are often called a01, so its folder says who it is.
        return (from.get_base_dir().get_file() + "/" + from.get_file().get_basename()).right(${GAME_WALK_LIMITS.name})
    while node and str(node.name).begins_with("@") and node.get_parent():
        node = node.get_parent()
    return str(node.name).left(${GAME_WALK_LIMITS.name})

# How a place of the world gets into the picture, as [across, start, down, start] in parts of it.
func _lens(thing: Dictionary) -> Array:
    var size := root.get_visible_rect().size
    var by: Transform2D = thing.lens
    return [by.x.x / size.x, by.origin.x / size.x, by.y.y / size.y, by.origin.y / size.y]

func _feet() -> Variant:
    var thing: Variant = _places().get(hero) if is_instance_valid(hero) else null
    return {"thing": thing, "at": thing.at + foot} if thing else null

func _health() -> Variant:
    if health != "":
        var value: Variant = state
        for key in health.split("."):
            value = value.get(key) if value is Dictionary else null
        return {"name": health, "value": float(value)} if value is int or value is float else null
    var from := [["", state]]
    for key in state:
        if str(key).to_lower() in ["player", "hero"] and state[key] is Dictionary:
            from.append([str(key) + ".", state[key]])
    for item in from:
        for key in item[1]:
            if health_name.search(str(key)) and (item[1][key] is int or item[1][key] is float):
                return {"name": item[0] + str(key), "value": float(item[1][key])}
    return null

# ---- One moment of the walk: holds the keys, then notes where the feet are, what they went through and what touches the hero.
# Of several that touch it, the one that moves most that way pushed it.
func _step(hold: Array) -> Variant:
    await _view()
    wish = {"hold": hold}
    await asked
    if gone and not waiting and now - gone.from >= 250 and stood.get(gone.name, 0) < 2 and not await _wait_unseen(gone.name):
        return null
    var here: Variant = _feet()
    if here == null:
        return null
    var thing: Dictionary = here.thing
    var at: Vector2 = here.at
    _learn_way(hold, at)
    if at.distance_to(moved) > 3:
        moved = at
        moved_at = now
        stops_then = trace.stops.size()
    var k := _lens(thing)
    var shove := _pushed(hold, at, now - stepped)
    var pusher := ""
    var most := -INF
    var took := mini(500, now - stepped)
    stepped = now
    seen += 1
    var on := Vector2(at.x * k[0] + k[1], at.y * k[2] + k[3])
    if on.x < 0 or on.x > 1 or on.y < 0 or on.y > 1.02:
        away += 1
    if trace.trail.size() < ${GAME_WALK_LIMITS.trail} and (trail_last == null or at.distance_to(trail_last) > 3):
        if trail_last != null and at.distance_to(trail_last) > leap:
            # Up out of a hole and back where it was before, it starts over. Anything else that moves it, such as a door or its own way down, is no loss.
            if trace.way == "sides" and trail_last.y - at.y > tall * 0.5 and absf(trail_last.x - at.x) > wide * 0.5 and trace.trail.any(func(been): return been != null and at.distance_to(Vector2(been[0], been[1])) < leap):
                _lose(trail_last, false)
            trace.trail.append(null)
        trace.trail.append([snappedf(at.x, 0.1), snappedf(at.y, 0.1)])
        trail_last = at
    _note_place(thing.node)
    var body := Rect2(at.x - wide * 0.35, at.y - tall * 0.85, wide * 0.7, tall * 0.75)
    var names := {}
    for other in _places().values():
        if group.has(other.node) or not other.picture or other.canvas != thing.canvas:
            continue
        if not known.has(other.node):
            known[other.node] = {"name": other.name, "from": other.at, "last": other.at, "moved": false, "through": 0, "stopped": false}
        var one: Dictionary = known[other.node]
        var went: Vector2 = other.at - one.last
        one.last = other.at
        if not one.moved and other.at.distance_to(one.from) > 4:
            one.moved = true
        var b: Rect2 = other.box
        if one.moved:
            if b.intersects(body) and b.size.x * k[0] < 0.6:
                names[other.kind] = true
                if went.dot(shove) > most:
                    most = went.dot(shove)
                    pusher = other.kind
        elif _solid(other, k) and _in_foot(at, b):
            one.through += 1
    for id in names.keys().slice(0, 8):
        if not touches.has(id):
            touches[id] = {"name": id, "seconds": 0.0, "lost": 0.0, "last": -1000000, "pushed": 0.0, "shove": 0.0, "hurt": false}
        var touch: Dictionary = touches[id]
        if now - touch.last > 300:
            touch.shove = 0.0
            touch.hurt = false
        touch.seconds += took / 1000.0
        touch.last = now
        if id == pusher:
            touch.shove += shove.length()
    var left: Variant = _health()
    if left:
        trace.health = left.name
        if life != null and left.value < life:
            var lost: float = life - left.value
            var near := touches.values().filter(func(touch): return now - touch.last <= 300)
            for touch in near:
                touch.lost += lost
                touch.hurt = true
            if near.is_empty():
                lost_apart += lost
            var by := near.map(func(touch): return touch.name)
            by.sort()
            # One picture of each kind of hit, and a few of those that nothing seems to have dealt.
            await _shoot(hold, at, k, lost, by, 3 if near.is_empty() else 1)
        life = left.value
        for touch in touches.values():
            if touch.last == now and not touch.hurt and touch.shove > touch.pushed:
                touch.pushed = touch.shove
                if touch.shove > tall:
                    await _shoot(hold, at, k, 0.0, [touch.name], 1)
    return at

# All that the game's camera may show. A side without a limit is none.
func _note_place(node: Node) -> void:
    var camera := node.get_viewport().get_camera_2d()
    if camera == null or camera.get("limit_enabled") == false:
        return
    var across: bool = camera.limit_right > camera.limit_left and camera.limit_right - camera.limit_left < 1000000
    var down: bool = camera.limit_bottom > camera.limit_top and camera.limit_bottom - camera.limit_top < 1000000
    if not across:
        return
    var now_is := [camera.limit_left, camera.limit_top if down else 0, camera.limit_right, camera.limit_bottom if down else 0]
    var p: Array = trace.get("place", now_is)
    trace.place = [mini(p[0], now_is[0]), mini(p[1], now_is[1]), maxi(p[2], now_is[2]), maxi(p[3], now_is[3])]

# The hero is gone or starts over. Where it fell, the ground ended before that, and there it jumps the next time.
var edges := []
func _lose(last: Vector2, is_gone: bool) -> void:
    var edge := last
    var index: int = trace.trail.size() - 1
    while index > 0 and trace.trail[index] != null and trace.trail[index - 1] != null and trace.trail[index - 1][1] < trace.trail[index][1]:
        index -= 1
        edge = Vector2(trace.trail[index][0], trace.trail[index][1])
    var fell := last.y - edge.y > tall * 0.8
    if not is_gone and not fell:
        return
    var x := edge.x if fell else last.x
    var v: float = way.across.length() if way.across != null else way.down.length()
    # A jump that fell short began at the edge it knows.
    var known := edges.filter(func(one): return absf(one.x - x) < v * 0.8)
    if known.is_empty():
        edges.append({"x": x, "fell": fell, "times": 1})
    else:
        known[0].times += 1
    if trace.lost.size() < ${GAME_WALK_LIMITS.lost}:
        trace.lost.append([last.x, last.y])

func _shoot(hold: Array, at: Vector2, k: Array, lost: float, by: Array, most: int) -> void:
    var kind := str(by) + ("" if lost else " pushes")
    var before: int = hit_kinds.get(kind, 0)
    if trace.hits.size() >= ${GAME_WALK_LIMITS.hits} or before >= most or now - last_hit < 1500:
        return
    last_hit = now
    hit_kinds[kind] = before + 1
    var picture := "pixo-hit#" + str(trace.hits.size())
    trace.hits.append({"picture": picture, "lost": snappedf(lost, 0.1), "by": by.slice(0, 8), "box": [(at.x - wide / 2) * k[0] + k[1], (at.y - tall) * k[2] + k[3], (at.x + wide / 2) * k[0] + k[1], at.y * k[2] + k[3]]})
    wish = {"hold": hold, "view": picture}
    await asked

# ---- Whether a player can see the hero. Something that turns see-through needs a moment, so the hero stops where it is gone.
var gone: Variant = null
var waiting := false
var stood := {}

func _look_for() -> void:
    var seen_now: Variant = hider.see(_places(), group, now)
    var here: Variant = _feet() if seen_now and hero and now - moved_at < 2500 else null
    if here == null or seen_now.part < ${GAME_HIDDEN.back}:
        gone = null
        return
    if not trace.has("hidden"):
        trace.hidden = {"moments": [], "shots": []}
    if trace.hidden.moments.size() < ${GAME_HIDDEN.moments}:
        trace.hidden.moments.append([now, seen_now.part, seen_now.name, snappedf(here.at.x, 0.1), snappedf(here.at.y, 0.1)])
    gone = null if gone == null and seen_now.part < ${GAME_HIDDEN.gone} else {"name": seen_now.name, "from": gone.from if gone and gone.name == seen_now.name else now, "box": seen_now.box}

func _wait_unseen(name: String) -> bool:
    stood[name] = stood.get(name, 0) + 1
    waiting = true
    var here := true
    var until: int = gone.from + ${GAME_HIDDEN.leastMs}
    while here and gone and now < until:
        here = await _step([]) != null
    if here and gone and trace.hidden.shots.size() < ${GAME_HIDDEN.shots} and not trace.hidden.shots.any(func(shot): return shot.name == name):
        var picture := "pixo-hidden#" + str(trace.hidden.shots.size())
        var size := root.get_visible_rect().size
        trace.hidden.shots.append({"picture": picture, "name": name, "box": [gone.box.position.x / size.x, gone.box.position.y / size.y, gone.box.end.x / size.x, gone.box.end.y / size.y].map(func(value): return snappedf(value, 0.0001))})
        wish = {"view": picture}
        await asked
    # Whoever counts how long a key moves it nowhere begins anew, as after a menu.
    waiting = false
    helped += 1
    return here

# Goes behind the things that are big enough to hide the hero: on the way from here to there it mostly passes in front of them.
var tried_behind := {}

func _behind(most: int) -> String:
    var near := Vector2(maxf(6, way.across.length() * 0.05), maxf(6, way.down.length() * 0.05))
    for turn in most:
        var here: Variant = _feet()
        if here == null:
            return "hero-gone"
        var k := _lens(here.thing)
        var goal: Variant = null
        var best := INF
        for thing in _places().values():
            if group.has(thing.node) or tried_behind.has(thing.node) or not thing.picture or thing.canvas != here.thing.canvas or (known.has(thing.node) and known[thing.node].moved) or not _solid(thing, k) or thing.box.size.y < tall * 0.8:
                continue
            var far: float = Vector2(thing.box.get_center().x, thing.box.end.y).distance_to(here.at)
            if far >= best:
                continue
            var spots: Variant = hider.behind(_places(), group, thing.node)
            if spots == null or tried_behind.get(spots.name, 0) >= 3 or stood.get(spots.name, 0) >= 2:
                tried_behind[thing.node] = 1
                continue
            best = far
            goal = {"node": thing.node, "name": spots.name, "box": thing.box, "by": spots.by}
        if goal == null:
            return ""
        tried_behind[goal.node] = 1
        tried_behind[goal.name] = tried_behind.get(goal.name, 0) + 1
        var b: Rect2 = goal.box
        for spot in goal.by:
            var to: Vector2 = here.at + spot
            var side := Vector2(b.position.x - wide * 0.6 if absf(here.at.x - b.position.x) < absf(here.at.x - b.end.x) else b.end.x + wide * 0.6, to.y)
            var before: int = stood.get(goal.name, 0)
            for goes in [side, to]:
                var got: String = await _go(goes, near, 1200 + best / minf(way.across.length(), way.down.length()) * 1500)
                if got in ENDS:
                    return ENDS[got]
            var until := now + 400
            while now < until or (gone and now < until + ${GAME_HIDDEN.leastMs}):
                if await _step([]) == null:
                    return "hero-gone"
            if stood.get(goal.name, 0) != before:
                break
    return ""

# The way the hero went beyond what the held keys do. In a side view a jump and a fall are its own.
var was: Variant = null

func _pushed(hold: Array, at: Vector2, took: int) -> Vector2:
    var by: Vector2 = at - was if was != null and took < 300 else Vector2.ZERO
    was = at
    var own := Vector2.ZERO
    for item in [["right", "across", 1], ["left", "across", -1], ["down", "down", 1], ["up", "down", -1]]:
        if way.get(item[1]) != null and keys[item[0]] in hold:
            own += way[item[1]] * item[2] * took / 1000.0
    if trace.get("way") == "sides":
        by.y = 0
        own.y = 0
    if by.dot(own) < 0:
        return by
    return by - own if by.length() > own.length() * 1.3 else Vector2.ZERO

# The first try of the keys may have slid along a wall. A longer free way shows where they really lead.
func _learn_way(hold: Array, at: Vector2) -> void:
    if hold.size() != 1 or hold[0] != held or came == null:
        held = hold[0] if hold.size() == 1 else ""
        came = {"at": at, "ms": now} if held != "" else null
        return
    var took: int = now - came.ms
    if took < 190:
        return
    var by: Vector2 = at - came.at
    came = {"at": at, "ms": now}
    var side: String = keys.find_key(held)
    var axis := "across" if side in ["right", "left"] else "down"
    var along := 0 if axis == "across" else 1
    var is_now := by * (-1.0 if side in ["left", "up"] else 1.0) / took * 1000.0
    var old: Variant = way.get(axis)
    if old == null or by.length() > leap * 2 or is_now[along] < old[along] * 1.08 or is_now[along] < is_now.length() * 0.4:
        return
    if is_now.dot(old) < is_now.length() * old.length() * 0.985:
        turned = true
    way[axis] = is_now

# What a player would take for a thing that stands there: neither the scenery behind everything nor a pebble.
func _solid(thing: Dictionary, k: Array, than := tall) -> bool:
    var size: Vector2 = thing.box.size
    return size.x * k[0] < 0.6 and size.y * k[2] < 0.9 and size.x > than * 0.4 and size.y > than * 0.3

# Whether feet are in the foot of a thing and not beside or behind it.
func _in_foot(at: Vector2, b: Rect2) -> bool:
    return at.x > b.position.x + b.size.x * 0.2 and at.x < b.end.x - b.size.x * 0.2 and at.y > b.end.y - minf(b.size.y * 0.35, b.size.x * 0.4) and at.y < b.end.y - b.size.y * 0.04

func _view(place: Variant = null) -> void:
    var here: Variant = place if place else _feet()
    if here == null or trace.views.size() >= ${GAME_WALK_LIMITS.views}:
        return
    var at := _lens(here.thing)
    for other in trace.views:
        var on := Vector2(here.at.x * other.at[0] + other.at[1], here.at.y * other.at[2] + other.at[3])
        if maxf(absf(other.at[1] - at[1]), absf(other.at[3] - at[3])) < 0.3 or (on.x > 0.03 and on.x < 0.97 and on.y > 0.03 and on.y < 0.97):
            return
    var picture := "pixo-walk#" + str(trace.views.size())
    trace.views.append({"picture": picture, "at": at})
    wish = {"view": picture}
    await asked

# ---- Everybody else who walks there. The game does not say who they are, and a leaf is better left out than taken for a guest: a figure is about as large as the
# hero, stays upright, goes somewhere for a while, and meanwhile changes its picture or is drawn by where it stands. A bat does all that, so its name has to tell.
var flies := RegEx.create_from_string("(?i)${GAME_WALK_FLIES}")
var humps := RegEx.create_from_string("([a-z])([A-Z])")
var others := {}
var folk := {}
var alone := false
var busy := 0
var hero_at: Variant = null
var watched := 0

func _is_figure(t: Variant) -> bool:
    return t != null and t.ms >= 1500 and t.reach >= t.tall / t.ticks * 0.8 and (t.pictures.size() > 2 or t.depths.size() > 3) and t.leans < t.ticks * 0.2 and t.glued < t.moves * 0.5 and t.part < t.moves * 0.5 \\
        and (t.ms >= 4000 or t.reach < t.way * 0.97) # A ball flies straight as well, but not for long.

# Reckons with one that is gone, or whose object the game now uses for the next one.
func _leave(one: Dictionary) -> void:
    var t: Variant = one.track
    one.track = null
    if t == null:
        return
    busy -= 1
    if not _is_figure(t):
        return
    if not folk.has(one.kind):
        folk[one.kind] = {"name": one.kind, "count": 0, "way": 0.0, "through": {}, "ways": []}
    var kind: Dictionary = folk[one.kind]
    kind.count += 1
    kind.way += t.way
    for id in t.through:
        kind.through[id] = kind.through.get(id, 0.0) + t.through[id]
    kind.ways.append(t)
    kind.ways.sort_custom(func(a, b): return a.way > b.way)
    kind.ways.resize(mini(kind.ways.size(), 12))

func _watch() -> void:
    var led := trace.has("hero")
    var place: Variant = _feet() if led else null
    var went: Vector2 = place.at - hero_at if place and hero_at != null else Vector2.ZERO
    var took := mini(500, now - watched)
    hero_at = place.at if place else null
    watched = now
    if place == null if led else not alone:
        return
    for id in others.keys():
        if now - others[id].seen > 350:
            _leave(others[id])
            others.erase(id)
    var near: Variant = _lens(place.thing) if place else null
    var window := root.get_visible_rect().size
    var stands := []
    var goes := []
    var steps := []
    for thing in _places().values():
        if not thing.picture or group.has(thing.node) or (place and thing.canvas != place.thing.canvas):
            continue
        var b: Rect2 = thing.box
        var h := b.size.y
        var at := Vector2(b.get_center().x, b.end.y)
        var id: int = thing.node.get_instance_id()
        if others.has(id) and at.distance_to(others[id].at) > h * 1.5 + 20:
            _leave(others[id])
            others.erase(id)
        if not others.has(id):
            others[id] = {"from": at, "at": at, "origin": thing.at, "track": null}
        var one: Dictionary = others[id]
        var by: Vector2 = thing.at - one.origin
        var before: Vector2 = one.at
        var k: Array = near if near else _lens(thing)
        one.merge({"thing": thing, "at": at, "origin": thing.at, "seen": now}, true)
        if one.track == null:
            if at.distance_to(one.from) <= maxf(4, h * 0.1):
                stands.append(thing)
                continue
            var part: float = h / tall if place else h * k[2] * window.y / minf(window.x, window.y) * 9
            if busy >= 60 or part < 0.35 or part > 3.5 or b.size.x > h * 2.2 or flies.search(humps.sub(thing.kind, "$1 $2", true)):
                continue
            busy += 1
            # Named by the picture it walks in, not the one it sat in. There may have been no room for it until now.
            one.kind = thing.kind
            one.from = before
            one.track = {"points": [[snappedf(one.from.x, 0.1), snappedf(one.from.y, 0.1)]], "kept": one.from, "last": one.from, "gap": maxf(3, h * 0.1), "keep": h * 0.12, "way": 0.0, "reach": 0.0, "ms": 0, "ticks": 0, "moves": 0, "tall": 0.0, "leans": 0, "glued": 0, "part": 0, "pictures": {}, "depths": {}, "through": {}}
        var t: Dictionary = one.track
        t.ticks += 1
        t.tall += h
        t.reach = maxf(t.reach, at.distance_to(one.from))
        if thing.lean > 0.35:
            t.leans += 1
        if t.pictures.size() < 9:
            t.pictures[thing.look] = true
        if t.depths.size() < 9:
            t.depths[_depth(thing.node)] = true
        if by.length() > 0.5:
            t.ms += took
            t.moves += 1
            goes.append({"thing": thing, "t": t, "by": by, "h": h})
            if went.length() > 1 and by.distance_to(went) < 1.5:
                t.glued += 1
        if at.distance_to(t.last) > t.gap:
            steps.append({"t": t, "at": at, "h": h, "k": k})
    # A hat goes where its head goes. Only the largest picture of a body counts.
    for i in goes.size():
        for j in goes.size():
            if i != j and (goes[j].h > goes[i].h or (goes[j].h == goes[i].h and j < i)) and goes[i].by.distance_to(goes[j].by) < 1 and goes[i].thing.box.intersects(goes[j].thing.box):
                goes[i].t.part += 1
                break
    for step in steps:
        var t: Dictionary = step.t
        var far: float = step.at.distance_to(t.last)
        t.way += far
        t.last = step.at
        # Too long to keep every step of it: first every other one goes, and in the end it has been everywhere.
        if step.at.distance_to(t.kept) > t.keep and t.points.size() < ${GAME_WALK_LIMITS.steps}:
            t.points.append([snappedf(step.at.x, 0.1), snappedf(step.at.y, 0.1)])
            t.kept = step.at
        if t.points.size() == ${GAME_WALK_LIMITS.steps} and t.keep < step.h * 0.4:
            t.points = range(0, t.points.size(), 2).map(func(index): return t.points[index])
            t.keep *= 2
        var through := {}
        for thing in stands:
            if _in_foot(step.at, thing.box) and _solid(thing, step.k, step.h):
                through[thing.name] = true
        for id in through:
            t.through[id] = t.through.get(id, 0.0) + far

# What Godot sorts by its place is as good as a depth of its own at each step.
func _depth(node: Node) -> int:
    var depth := 0
    while node is CanvasItem:
        depth += node.z_index
        if node.y_sort_enabled:
            return now
        node = node.get_parent()
    return depth

func _everybody() -> Array:
    for one in others.values():
        _leave(one)
    others = {}
    var all := folk.values()
    all.sort_custom(func(a, b): return a.way > b.way)
    all = all.slice(0, ${GAME_WALK_LIMITS.others})
    var ways := all.map(func(_kind): return [])
    # The longest way of each kind first, then the next ones, as many as a picture can show.
    var left := ${GAME_WALK_LIMITS.ways}
    for turn in 12:
        for index in all.size():
            if left > 0 and all[index].ways.size() > turn:
                left -= 1
                ways[index].append(all[index].ways[turn].points)
    var found := []
    for index in all.size():
        var kind: Dictionary = all[index]
        var through := []
        for id in (kind.through if trace.get("way") != "sides" else {}):
            if kind.through[id] / kind.way >= 0.01:
                through.append({"name": id, "part": snappedf(kind.through[id] / kind.way, 0.001)})
        through.sort_custom(func(a, b): return a.part > b.part)
        found.append({"name": kind.name, "count": kind.count, "through": through.slice(0, ${GAME_WALK_LIMITS.through}), "ways": ways[index]})
    return found

# Nobody answers to the keys, as in a tower defence. Whoever walks there all the same is watched for a while.
func _look_on() -> void:
    alone = true
    var from := now
    var found := false
    while now - from < (60000 if found else 20000):
        for one in others.values():
            if _is_figure(one.track):
                found = true
                await _view(one)
                break
        wish = {}
        await asked

# No key moves it for a while: a menu, or the end of a round. What seemed to stop it since then was no wall.
func _frozen() -> bool:
    if now - moved_at < 6000:
        return false
    trace.stops.resize(mini(trace.stops.size(), stops_then))
    return true

func _stop(at: Vector2, to: Vector2) -> void:
    var one := [snappedf(at.x, 0.1), snappedf(at.y, 0.1), snappedf(to.x, 0.01), snappedf(to.y, 0.01)]
    if trace.stops.size() < ${GAME_WALK_LIMITS.stops} and not trace.stops.any(func(other): return Vector2(other[0], other[1]).distance_to(at) < 4 and other[2] == one[2] and other[3] == one[3]):
        trace.stops.append(one)

const ENDS := {"gone": "hero-gone", "frozen": "keys-stopped"}

func _wait(ms: int, hold := []) -> void:
    var until := now + ms
    while now < until:
        wish = {"hold": hold}
        await asked

# ---- Which thing on the screen answers to the keys, and which way each of them moves it.
func _learn() -> bool:
    var proof := [{}, {}]
    var took := 400
    for choice in 8:
        var set: Dictionary = SETS[choice % 2]
        var seen_by: Dictionary = proof[choice % 2]
        var helps := helped
        var before := _places()
        await _wait(300)
        var after := _places()
        var idle := {}
        var moves := {}
        for node in after:
            if before.has(node):
                idle[node] = after[node].at - before[node].at
                moves[node] = {}
        for side in SIGNS:
            before = _places()
            await _wait(took / 2, [set[side]])
            var half := _places()
            await _wait(took / 2, [set[side]])
            after = _places()
            for node in moves.keys():
                if after.has(node) and before.has(node):
                    var by: Vector2 = after[node].at - before[node].at
                    moves[node][side] = {"by": by, "right": by.dot(SIGNS[side]), "from": before[node].at.y, "steady": half.has(node) and (after[node].at - half[node].at).dot(SIGNS[side]) > 3}
                else:
                    moves.erase(node)
            # What jumped comes down again.
            await _wait(700 if side == "up" else 150)
        # Somebody answered a menu meanwhile, so the keys did not reach the hero all the time.
        if helped != helps:
            continue
        # A blow or a wall can spoil a try, so the best of several counts and one bad try in four is forgiven.
        for node in moves:
            if not seen_by.has(node):
                seen_by[node] = {"bad": 0, "tries": 0, "own": 0, "move": {}}
            var one: Dictionary = seen_by[node]
            one.tries += 5
            if idle[node].length() >= 3:
                one.bad += 1
            # An orc on its road is as fast without a key, and a bend may look like an answer.
            var own: float = idle[node].length() / 300 * took
            var paces: Array = moves[node].values().map(func(trial): return trial.by.length())
            paces.sort()
            if own > 8 and own > paces[paces.size() / 2] * 0.5:
                one.own += 5
            for side in moves[node]:
                if moves[node][side].right <= -6:
                    one.bad += 1
                elif not one.move.has(side) or moves[node][side].right > one.move[side].right:
                    one.move[side] = moves[node][side]
        var all := _places()
        # The cursor of a menu jumps once. A hero goes on for as long as the key is held.
        var answers := seen_by.keys().filter(func(node):
            var one: Dictionary = seen_by[node]
            return is_instance_valid(node) and all.has(node) and one.bad <= one.tries / 4.0 and one.own <= one.tries / 2.0 and one.move.values().any(func(trial): return trial.steady) and one.move.values().filter(func(trial): return trial.right > 6).size() >= 2)
        for node in answers:
            for side in SIGNS:
                if not seen_by[node].move.has(side):
                    seen_by[node].move[side] = {"by": Vector2.ZERO, "right": 0.0, "from": 0.0}
        var drawn := answers.filter(func(node):
            var k := _lens(all[node])
            return all[node].has("box") and all[node].box.get_area() * k[0] * k[2] < 0.2)
        if drawn.is_empty():
            # A hero that paints itself has no picture, only the shape it collides with.
            for node in answers:
                if node is CollisionObject2D:
                    for child in node.get_children():
                        if child is CollisionShape2D and child.shape:
                            all[node].box = child.get_global_transform() * child.shape.get_rect()
                            drawn = [node]
        if drawn.is_empty():
            wish = {"press": ["Enter", "Space", "E", "R"][choice % 4]}
            await asked
            continue
        # What runs after the hero answers to the keys too, only slower.
        var pace := func(node) -> float: return seen_by[node].move.values().reduce(func(sum, trial): return sum + maxf(0, trial.right), 0.0)
        var quickest: float = drawn.map(pace).max()
        drawn = drawn.filter(func(node): return pace.call(node) > quickest * 0.85)
        drawn.sort_custom(func(a, b): return all[a].box.get_area() > all[b].box.get_area() if all[a].picture == all[b].picture else all[a].picture)
        hero = drawn[0]
        var move: Dictionary = seen_by[hero].move
        var thing: Dictionary = all[hero]
        group = {hero: true}
        for node in answers:
            if SIGNS.keys().all(func(side): return seen_by[node].move[side].by.distance_to(move[side].by) < 8):
                group[node] = true
        var body := _body(thing, all)
        foot = Vector2(thing.box.get_center().x, body.end.y) - thing.at
        tall = body.size.y
        wide = thing.box.size.x
        if not trace.has("hero"):
            trace.hero = {"name": thing.kind, "size": [snappedf(wide, 0.1), snappedf(tall, 0.1)]}
        keys = set
        way = {"across": _speed(move.right, move.left, took), "down": _speed(move.down, move.up, took)}
        jump = ""
        # A jump comes back down by itself, so it is no way to walk.
        if way.down != null and move.down.right < 3 and way.across != null and absf(thing.at.y - move.up.from) < 6:
            way.down = null
            jump = set.up
        leap = maxf(way.across.length() if way.across != null else 0.0, way.down.length() if way.down != null else 0.0) * 0.25 + 12
        trace.way = "all" if way.across != null and way.down != null else "sides"
        life = null
        moved_at = now
        stops_then = trace.stops.size()
        return way.across != null or way.down != null
    return false

# A hero of several pictures stands on the lowest of them. A flat ring or shadow under it is not its feet.
func _body(thing: Dictionary, all: Dictionary) -> Rect2:
    var body: Rect2 = thing.box
    for node in group:
        var other: Variant = all.get(node)
        if other and other.picture and other.box.size.y > other.box.size.x * 0.5 and other.box.intersects(thing.box) and other.box.size.y < thing.box.size.y * 2:
            body = body.merge(other.box)
    return body

func _speed(there: Dictionary, back: Dictionary, took: int) -> Variant:
    var by: Vector2 = there.by if there.right >= back.right else -back.by
    return by / took * 1000.0 if maxf(there.right, back.right) > 6 else null

# ---- A way in the world as lengths along the two keys, so it also fits an isometric game.
func _along(v: Vector2) -> Vector2:
    var cross: float = way.across.cross(way.down)
    return Vector2(v.cross(way.down) / cross * way.across.length(), way.across.cross(v) / cross * way.down.length())

# Holds the keys toward a place until the feet are there ("there") or get no nearer ("stopped"). "gone" and "frozen" end the walk.
func _go(to: Vector2, near: Vector2, ms: float) -> String:
    var until := now + int(ms)
    var best := INF
    var since := now
    var signs := Vector2.ZERO
    var helps := helped
    while now < until:
        # The game stood still behind a menu.
        if helped != helps:
            helps = helped
            since = now
            until = now + int(ms)
        var here: Variant = _feet()
        if here == null:
            return "gone"
        var off := _along(to - here.at)
        var far := maxf(absf(off.x) / near.x, absf(off.y) / near.y)
        if far < 1:
            return "there"
        if far < best - 0.1:
            best = far
            since = now
        elif now - since > 350:
            if _frozen():
                return "frozen"
            var push: Vector2 = (way.across * signs.x + way.down * signs.y).normalized()
            _stop(here.at, push)
            return "stopped"
        var hold := []
        signs = Vector2.ZERO
        if absf(off.x) > near.x * 0.7:
            hold.append(keys["right" if off.x > 0 else "left"])
            signs.x = signf(off.x)
        if absf(off.y) > near.y * 0.7:
            hold.append(keys["down" if off.y > 0 else "up"])
            signs.y = signf(off.y)
        if await _step(hold) == null:
            return "gone"
    return "late"

# Goes up to the painted things first, nearest first and a few of each kind, and tries to walk through their foot.
var tried := {}
var kinds := {}

func _meet() -> String:
    var near := Vector2(maxf(6, way.across.length() * 0.06), maxf(6, way.down.length() * 0.06))
    for turn in 40:
        var here: Variant = _feet()
        if here == null:
            return "hero-gone"
        var k := _lens(here.thing)
        var goal: Variant = null
        var best := INF
        for thing in _places().values():
            if group.has(thing.node) or tried.has(thing.node) or not thing.picture or thing.canvas != here.thing.canvas or (known.has(thing.node) and known[thing.node].moved) or kinds.get(thing.name, 0) >= 2 or not _solid(thing, k):
                continue
            var far: float = Vector2(thing.box.get_center().x, thing.box.end.y).distance_to(here.at)
            if far < best:
                best = far
                goal = thing
        if goal == null:
            return ""
        var node: Node = goal.node
        tried[node] = true
        kinds[goal.name] = kinds.get(goal.name, 0) + 1
        var b: Rect2 = goal.box
        var to := Vector2(b.get_center().x, b.end.y - minf(b.size.y * 0.2, b.size.x * 0.2))
        for detour in 4:
            var got: String = await _go(to, near, 1500 + best / minf(way.across.length(), way.down.length()) * 1500)
            var at: Variant = _feet()
            if got in ENDS:
                return ENDS[got]
            if at == null:
                return "hero-gone"
            if got == "there":
                if known.has(node):
                    known[node].through += 2
                break
            if at.at.x > b.position.x - wide and at.at.x < b.end.x + wide and at.at.y > b.position.y - tall * 0.3 and at.at.y < b.end.y + tall * 0.6:
                if known.has(node):
                    known[node].stopped = true
                break
            # Something else is in the way: around it, once on each side.
            var off := _along(to - at.at)
            var axis: Vector2 = way.down if absf(off.x) > absf(off.y) else way.across
            var aside: String = await _go(at.at + axis * (-0.9 if detour % 2 else 0.5), near, 900)
            if aside in ENDS:
                return ENDS[aside]
    return ""

# ---- Spreads out from where it stands, cell by cell, and tries every side of each.
var cells := {}
var start := Vector2.ZERO
var cell := Vector2.ONE

func _cell(at: Vector2i) -> Dictionary:
    if not cells.has(at):
        cells[at] = {"c": at, "tried": {}, "links": {}, "dead": false}
    return cells[at]

func _spot() -> Variant:
    var here: Variant = _feet()
    return Vector2i((_along(here.at - start) / cell).round()) if here else null

func _here() -> Variant:
    var at: Variant = _spot()
    return _cell(at) if at != null else null

# New places first. Then the walls between places it knows, or a thin one would stay unseen.
var between := false
var been := false
var heading := Vector2i.RIGHT

func _open(item: Dictionary) -> Variant:
    if not item.dead:
        for side in [heading, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT, Vector2i.UP]:
            if not item.tried.has(side) and (not cells.has(item.c + side) or (between and not item.links.has(item.c + side))):
                return side
    return null

func _world(c: Vector2i) -> Vector2:
    return start + way.across.normalized() * c.x * cell.x + way.down.normalized() * c.y * cell.y

func _explore() -> String:
    var here: Variant = _feet()
    if here == null:
        return "hero-gone"
    cells = {}
    start = here.at
    cell = Vector2(maxf(maxf(20, wide * 0.6), way.across.length() * 0.2), maxf(maxf(16, wide * 0.4), way.down.length() * 0.2))
    turned = false
    between = false
    var near := cell * 0.4
    var from: Variant = _here()
    while true:
        if turned:
            return "again"
        if from == null:
            return "hero-gone"
        # The nearest cell with a side that nobody tried, along ways that were walked before. Failing that, straight on.
        var by := {from.c: null}
        var queue := [from]
        var goal: Variant = null
        var path := []
        var index := 0
        while index < queue.size():
            var item: Dictionary = queue[index]
            index += 1
            if _open(item) != null:
                goal = item
                break
            for id in item.links:
                if not by.has(id):
                    by[id] = item
                    queue.append(cells[id])
        if goal != null:
            var item: Variant = goal
            while item.c != from.c:
                path.push_front(item)
                item = by[item.c]
        else:
            for item in cells.values():
                if _open(item) != null and (goal == null or Vector2(item.c).distance_to(from.c) < Vector2(goal.c).distance_to(from.c)):
                    goal = item
            if goal == null and between:
                return "everywhere"
            if goal == null:
                between = true
                been = true
                trace.ended = "everywhere"
                continue
            path = [goal]
        var ok := true
        for next in path:
            var got: String = await _go(_world(next.c), near, 1500 + Vector2(next.c).distance_to(from.c) * 400)
            if got in ENDS:
                return ENDS[got]
            if got == "there":
                from = next
                continue
            if path.size() == 1 and not from.links.has(next.c):
                next.dead = true
            from.links.erase(next.c)
            next.links.erase(from.c)
            from = _here()
            ok = false
            break
        if ok:
            var side: Vector2i = _open(from)
            var to: Vector2i = from.c + side
            from.tried[side] = true
            heading = side
            var got: String = await _go(_world(to), near, 1200)
            if got in ENDS:
                return ENDS[got]
            # Stopped on the way, so it is not there yet, however near. Something thinner than a cell lies between.
            var at: Variant = _spot()
            if at == null:
                return "hero-gone"
            if got == "there":
                _cell(to).tried[-side] = true
            elif at == to:
                continue
            var next := _cell(to if got == "there" else at)
            if next.c != from.c:
                next.links[from.c] = true
                from.links[next.c] = true
                from = next
    return "everywhere"

func _everywhere() -> String:
    for turn in 4:
        var ended: String = await _explore()
        if ended != "again":
            return ended
    return "keys-stopped"

# A side view: runs to both ends, and jumps where it is stopped or where it was lost before.
func _sideways() -> String:
    var v: float = way.across.length() if way.across != null else way.down.length()
    var begin: Variant = _feet()
    var went := 0.0
    var hop_from := -1000000
    var hop_twice := false
    for side in ["right", "left"]:
        var first: Variant = _feet()
        if first == null:
            return "hero-gone"
        var last: Vector2 = first.at
        var since := now
        var tries := 0
        var helps := helped
        var ahead_is := 1.0 if side == "right" else -1.0
        while tries < 4:
            var place: Variant = _feet()
            var near := edges.filter(func(one): return (one.x - place.at.x) * ahead_is > -v * 0.1 and (one.x - place.at.x) * ahead_is < v * (0.12 if one.fell else 0.35)) if place != null else []
            # Over a gap it jumps as late as it can, and every other time once more in the air.
            if not near.is_empty() and now - hop_from > 1000:
                hop_from = now
                hop_twice = near[0].times % 2 == 0
            var air := now - hop_from
            var up_now := air < 450 or hop_twice and air >= 550 and air < 950
            var at: Variant = await _step([keys[side], jump if jump != "" else "Space"] if up_now else [keys[side]])
            if at == null:
                return "hero-gone"
            var ahead: float = (at.x - last.x) * ahead_is
            went = maxf(went, absf(at.x - begin.at.x))
            if ahead > 8 or ahead < -tall:
                last = at
                since = now
                if ahead > tall:
                    tries = 0
                continue
            if helped != helps:
                helps = helped
                since = now
            if now - since < 500:
                continue
            if _frozen():
                return "keys-stopped"
            _stop(at, Vector2(ahead_is, 0))
            tries += 1
            for up in ([jump] if jump != "" else ["Space", keys.up]):
                var until := now + 450
                while now < until:
                    if await _step([keys[side], up]) == null:
                        return "hero-gone"
            since = now
    return "everywhere" if went > tall else "keys-stopped"

# Whether any key moves it again.
func _free() -> bool:
    for side in keys:
        var before: Variant = _feet()
        await _wait(200, [keys[side]])
        var after: Variant = _feet()
        if before and after and before.at.distance_to(after.at) > 3:
            return true
    return false

func _walk() -> void:
    await _rounds()
    over = true

func _rounds() -> void:
    # Where something can hurt the hero it goes on after it has been everywhere, so that more of it gets a chance.
    var ready := false
    var all := false
    for life_number in 12:
        if not ready and not await _learn():
            if not trace.has("hero"):
                trace.ended = "no-hero"
                await _look_on()
                if trace.views.is_empty():
                    wish = {"view": "pixo-walk#0"}
                    await asked
            return
        trace.ended = "everywhere" if all else "time"
        var ended := ""
        if trace.way == "all":
            ended = await _behind(2)
            if ended == "":
                ended = await _meet()
            if ended == "":
                ended = await _behind(6)
            if ended == "":
                ended = await _everywhere()
        else:
            ended = await _sideways()
        ready = ended == "everywhere"
        all = all or ready or been
        trace.ended = "everywhere" if all else ended
        if ready:
            if not trace.has("health") or touches.is_empty():
                return
            continue
        if trail_last != null and ended == "hero-gone":
            _lose(trail_last, true)
        trace.trail.append(null)
        trail_last = null
        # Most games start over on one of these.
        for press in (["Escape"] if ended == "keys-stopped" else []) + ["Enter", "Space", "E", "R"]:
            await _wait(900)
            if _feet() != null and (ended == "hero-gone" or await _free()):
                break
            wish = {"press": press}
            await asked
        await _wait(1200)
`;

export async function addGodotWalker(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_walk.gd'), GODOT_WALKER, { flag: 'wx' });
  await addGodotHider(copy, name);
}

/** What the walk wrote down and its pictures, by name. Checked later as a web game's is. */
export async function readGodotWalk(copy: string, name: string, pictureBytes: number): Promise<{ walk: string; pictures: { label: string; picture: Buffer }[] } | null> {
  const walk = (await readPlaybackBytes(copy, name + '.walk.json', GAME_WALK_LIMITS.chars))?.toString('utf8');
  if (!walk) return null;
  const pictures: { label: string; picture: Buffer }[] = [];
  for (const [kind, most] of [['pixo-walk', GAME_WALK_LIMITS.views], ['pixo-hit', GAME_WALK_LIMITS.hits], ['pixo-hidden', GAME_HIDDEN.shots]] as const) for (let index = 0; index < most; index++) {
    const picture = await readPlaybackBytes(copy, `${name}.${kind}-${index}.jpg`, pictureBytes);
    if (picture) pictures.push({ label: `${kind}#${index}`, picture });
  }
  return { walk, pictures };
}
