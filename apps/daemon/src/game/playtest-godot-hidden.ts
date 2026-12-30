import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_HIDDEN, GAME_HIDDEN_PAGE } from '@openpixo/contracts';

/**
 * Tells how much of the hero of a Godot game lies behind something else at one moment, and behind what.
 * The same measures as `GAME_HIDER` in `game-hidden-page.ts` takes for web games: change both together.
 *
 * The walker gives it what is drawn, in the order of the tree. What is in front of what also depends on layers,
 * `z_index` and `y_sort_enabled` here, so two things are compared by all of them.
 */
const GODOT_HIDER = `extends RefCounted

const FIGURE := ${GAME_HIDDEN_PAGE.figure}
var root: Window
var grids := {}
var known := {}
var rooms := {}
var was: Variant = null
var first := true

# How strongly a picture is painted, cell by cell. Null when it cannot be read.
func _grid(id: int, part: Rect2, wide: int, high: int) -> Variant:
    var key := str(id, part, wide, "x", high)
    if grids.has(key):
        return grids[key]
    grids[key] = null
    var texture := instance_from_id(id) as Texture2D
    var kept: Image = null if texture == null or texture is ViewportTexture else texture.get_image()
    var image: Image = kept.duplicate() if kept and not kept.is_empty() else null
    if image and (not image.is_compressed() or image.decompress() == OK) and Rect2(Vector2.ZERO, image.get_size()).encloses(part) and int(part.size.x) > 0 and int(part.size.y) > 0:
        image = image.get_region(Rect2i(part))
        image.convert(Image.FORMAT_RGBA8)
        image.resize(wide, high, Image.INTERPOLATE_TRILINEAR)
        var data := image.get_data()
        var cells := PackedByteArray()
        cells.resize(wide * high)
        for i in wide * high:
            cells[i] = data[i * 4 + 3]
        grids[key] = {"wide": wide, "high": high, "cells": cells}
    return grids[key]

func _picture(thing: Dictionary) -> bool:
    return thing.has("cut") and not thing.soft

func _mine(node: Node, group: Dictionary) -> bool:
    while node:
        if group.has(node):
            return true
        node = node.get_parent()
    return false

# Drawn by a rule of its own or cut out by something, it may well leave the hero out, so nobody can tell from here.
func _plain(node: CanvasItem) -> bool:
    var own: Node = node
    while own.use_parent_material and own.get_parent() is CanvasItem:
        own = own.get_parent()
    if own.material != null and not (own.material is CanvasItemMaterial and own.material.blend_mode == CanvasItemMaterial.BLEND_MODE_MIX):
        return false
    return not (node is TextureRect and node.stretch_mode != TextureRect.STRETCH_SCALE) and not _masked(node)

func _masked(node: Node) -> bool:
    var up := node.get_parent()
    while up is CanvasItem:
        if up.clip_children != CanvasItem.CLIP_CHILDREN_DISABLED or (up is Control and up.clip_contents):
            return true
        up = up.get_parent()
    return false

# ---- What is drawn later.
func _depth(node: Node) -> int:
    var z := 0
    while node is CanvasItem:
        z += node.z_index
        if not node.z_as_relative or node.top_level:
            break
        node = node.get_parent()
    return z

func _layer(node: Node) -> int:
    while node:
        if node is CanvasLayer:
            return node.layer
        if node is Viewport:
            return 0
        node = node.get_parent()
    return 0

func _over(a: CanvasItem, b: CanvasItem) -> bool:
    if a.get_viewport() != b.get_viewport():
        return false
    if _layer(a) != _layer(b):
        return _layer(a) > _layer(b)
    if _depth(a) != _depth(b):
        return _depth(a) > _depth(b)
    var ways := [[a], [b]]
    for way in ways:
        while way[-1].get_parent():
            way.append(way[-1].get_parent())
        way.reverse()
    var at := 0
    while at < ways[0].size() and at < ways[1].size() and ways[0][at] == ways[1][at]:
        at += 1
    # One of them holds the other.
    if at == ways[0].size():
        return ways[1][at].show_behind_parent if ways[1][at] is CanvasItem else false
    if at == ways[1].size():
        return not (ways[0][at] is CanvasItem and ways[0][at].show_behind_parent)
    var x: Node = ways[0][at]
    var y: Node = ways[1][at]
    var both: Node = ways[0][at - 1]
    if both is CanvasItem and both.y_sort_enabled and x is CanvasItem and y is CanvasItem:
        # Those inside a sorted node are sorted with everybody else around it.
        var feet := []
        for way in ways:
            var index := at
            while index < way.size() - 1 and way[index].y_sort_enabled and way[index + 1] is CanvasItem:
                index += 1
            feet.append(way[index].get_global_transform().origin.y)
        if not is_equal_approx(feet[0], feet[1]):
            return feet[0] > feet[1]
    elif x is CanvasItem and y is CanvasItem and x.show_behind_parent != y.show_behind_parent:
        return y.show_behind_parent
    return x.get_index() > y.get_index()

# ---- How strongly a thing is painted at a place of the window.
func _open(thing: Dictionary) -> Dictionary:
    var cut: Transform2D = thing.cut
    var side := func(value: float) -> int: return maxi(4, mini(${GAME_HIDDEN_PAGE.most}, nearest_po2(ceili(value / ${GAME_HIDDEN_PAGE.cell}.0))))
    var from: Variant = null if is_zero_approx(cut.determinant()) else _grid(thing.texture, thing.part, side.call(cut.x.length()), side.call(cut.y.length()))
    return {"thing": thing, "from": from, "back": cut.affine_inverse() if from else Transform2D.IDENTITY, "alpha": thing.alpha / 255.0}

func _at(cover: Dictionary, place: Vector2) -> float:
    var on: Vector2 = cover.back * place
    if on.x < 0 or on.x >= 1 or on.y < 0 or on.y >= 1:
        return 0.0
    var from: Dictionary = cover.from
    return from.cells[int(on.y * from.high) * from.wide + int(on.x * from.wide)] * cover.alpha

# The painted places of a figure in the window, and how much each of them counts. Null when it cannot be read.
func _points(thing: Dictionary) -> Variant:
    var cut: Transform2D = thing.cut
    var most := maxf(cut.x.length(), cut.y.length())
    if most <= 0:
        return null
    var from: Variant = _grid(thing.texture, thing.part, maxi(3, roundi(FIGURE * cut.x.length() / most)), maxi(3, roundi(FIGURE * cut.y.length() / most)))
    if from == null:
        return null
    var found := []
    var room: float = cut.x.length() * cut.y.length() / from.cells.size()
    for v in from.high:
        for u in from.wide:
            var ink: float = from.cells[v * from.wide + u] / 255.0
            if ink >= 0.35:
                found.append([cut * Vector2((u + 0.5) / from.wide, (v + 0.5) / from.high), ink * room])
    return found

# Somebody's bar, ring or shadow is not the figure.
func _tall(box: Rect2) -> bool:
    return box.size.y > box.size.x * 0.5

func _figure(places: Dictionary, group: Dictionary) -> Array:
    var body := places.values().filter(func(thing): return _picture(thing) and thing.alpha > 0.3 and _tall(thing.on) and _mine(thing.node, group))
    body.sort_custom(func(a, b): return a.on.size.y > b.on.size.y)
    return body

# Of the figure made of these nodes: the hidden part from 0 to 1, what hides most of it, and its box. Null when nobody can tell.
func see(places: Dictionary, group: Dictionary, ms: int) -> Variant:
    for thing in places.values():
        if thing.has("cut"):
            thing.on = thing.lens * thing.box
    var body := _figure(places, group)
    var tallest: Dictionary = body[0] if not body.is_empty() else {}
    var whole: Rect2 = tallest.get("on", Rect2())
    # What came up right over the hero is a menu, a curtain or a flash of light, until the hero got out of it.
    for node in places:
        var over: bool = body.is_empty() or (places[node].has("on") and places[node].on.intersects(whole))
        if not known.has(node):
            known[node] = {"up": not first and over, "ms": -1000, "at": Vector2.ZERO, "with": 0, "moved": false}
        elif known[node].up and not over:
            known[node].up = false
    if known.size() > places.size():
        for node in known.keys():
            if not places.has(node):
                known.erase(node)
    first = false
    if body.is_empty():
        was = null
        return null
    var by: Vector2 = tallest.at - was.at if was and was.node == tallest.node else Vector2.ZERO
    was = {"node": tallest.node, "at": tallest.at}
    if body.any(func(thing): return _masked(thing.node)):
        return null
    var parts := body.filter(func(thing): return thing.on.intersects(whole))
    var covers := []
    for thing in places.values():
        if not _picture(thing) or not thing.on.intersects(whole) or _mine(thing.node, group) or not _over(thing.node, tallest.node):
            continue
        # What goes where the hero goes is held by the hero or is the outline that shows through.
        var one: Dictionary = known[thing.node]
        var still: bool = ms - one.ms < 350
        var went: Vector2 = thing.at - one.at
        one.moved = still and (one.moved or went.length() > 0.5)
        one.with = 0 if not still else one.with if by.length() <= 1 else one.with + 1 if went.distance_to(by) < 0.7 else 0
        one.at = thing.at
        one.ms = ms
        if one.with > 1 or (thing.texture == tallest.texture and thing.part == tallest.part):
            if _tall(thing.on):
                parts.append(thing)
            continue
        if one.up or not _plain(thing.node):
            continue
        var cover := _open(thing)
        if cover.from:
            cover.still = not one.moved
            cover.share = 0.0
            covers.append(cover)
    var all := 0.0
    var gone := 0.0
    var window := Rect2(Vector2.ZERO, root.get_visible_rect().size)
    for part in parts:
        var points: Variant = _points(part)
        if points == null:
            return null
        var above := covers if part == tallest else covers.filter(func(cover): return _over(cover.thing.node, part.node))
        for point in points:
            if not window.has_point(point[0]):
                continue
            var through := 1.0
            for cover in above:
                var strong := _at(cover, point[0])
                if strong > 0:
                    through *= 1 - strong
                    cover.share += strong * point[1]
            all += point[1]
            gone += (1 - through) * point[1]
    if all <= 0:
        return null
    var shares := {}
    for cover in covers:
        shares[cover.thing.kind] = shares.get(cover.thing.kind, 0.0) + cover.share
    var name := ""
    for kind in shares:
        if shares[kind] > shares.get(name, 0.0):
            name = kind
    var found := {"part": snappedf(gone / all, 0.01), "name": name.left(${GAME_HIDDEN.name}), "box": whole}
    if found.part >= ${GAME_HIDDEN.back}:
        var cover: Dictionary = covers.filter(func(one): return one.thing.kind == name).reduce(func(a, b): return b if b.share > a.share else a)
        if cover.still and cover.thing.canvas == tallest.canvas:
            # In one pose there is room to stay behind it and in another not, so a no is asked again.
            var last: Dictionary = rooms.get(cover.thing.node, {"ms": -1000, "yes": false})
            if not last.yes and ms - last.ms >= 300:
                last = {"ms": ms, "yes": behind(places, group, cover.thing.node) != null}
                rooms[cover.thing.node] = last
            if not last.yes:
                found.part = 0.0
    return found

# In a round nobody says who the hero is: the figure that goes where the held keys point, more than one way, and stands while none is held.
var tracks := {}
var held_before := Vector2.ZERO
var asked := -1000
var moved_at := -1000000

func follow(places: Dictionary, ms: int) -> Variant:
    var to := Vector2(int(Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT)) - int(Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT)), int(Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN)) - int(Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP)))
    var same := to == held_before and ms - asked < 400
    held_before = to
    asked = ms
    var size := root.get_visible_rect().size
    var hero: Variant = null
    var most := 0
    var moves := false
    for thing in places.values():
        if not _picture(thing):
            continue
        var one: Dictionary = tracks.get(thing.node, {"right": 0, "wrong": 0, "ways": {}, "at": thing.at, "ms": ms})
        var by: Vector2 = thing.at - one.at if same and ms - one.ms < 400 else Vector2.ZERO
        var went := by.length() > 2
        if went and to != Vector2.ZERO and by.normalized().dot(to.normalized()) > 0.6:
            one.right += 1
            one.ways[to] = true
        elif went:
            one.wrong += 1
        one.at = thing.at
        one.ms = ms
        tracks[thing.node] = one
        if one.right >= 12 and one.right > most and one.ways.size() > 1 and one.wrong < one.right * 0.2 and _tall(thing.lens * thing.box) and (thing.lens * thing.box).get_area() < size.x * size.y * 0.2:
            hero = thing
            most = one.right
            moves = went
    if tracks.size() > places.size() + 200:
        for node in tracks.keys():
            if not places.has(node):
                tracks.erase(node)
    var seen: Variant = see(places, {hero.node: true} if hero else {}, ms)
    # A menu holds the hero still, and what lies over them then is meant to.
    if moves:
        moved_at = ms
    return [ms, seen.part, seen.name, roundi(hero.at.x), roundi(hero.at.y)] if hero and seen and seen.part >= ${GAME_HIDDEN.back} and ms - moved_at < 2500 else null

# How far it is, in the world, to where the figure would be gone behind a thing: halfway up and as far up as it goes, as its foot
# may be solid. Null where half a step aside would show it again.
func behind(places: Dictionary, group: Dictionary, node: CanvasItem) -> Variant:
    var thing: Dictionary = places.get(node, {})
    if thing.is_empty() or not _picture(thing) or not thing.has("on") or not _plain(node):
        return null
    var body := _figure(places, group).filter(func(one): return one.canvas == thing.canvas)
    if body.is_empty() or _masked(body[0].node):
        return null
    var points: Variant = _points(body[0])
    var cover := _open(thing)
    if not points or cover.from == null:
        return null
    var all := 0.0
    var left := INF
    var right := -INF
    for point in points:
        all += point[1]
        left = minf(left, point[0].x)
        right = maxf(right, point[0].x)
    var box: Rect2 = thing.on
    var own: Rect2 = body[0].on
    var wide := right - left
    var step := maxf(2, wide / 12)
    var rows := []
    # Nobody stands behind something with the feet in front of its own.
    var low := box.end.y - box.size.y * 0.2
    while low > box.position.y + own.size.y * 0.6:
        var best: Variant = null
        var room := 0.0
        var run := 0
        var start := 0.0
        var x := box.position.x - wide / 2
        while x <= box.end.x + wide / 2:
            var by := Vector2(x - (left + right) / 2, low - own.end.y)
            var shows := 0.0
            for point in points:
                shows += (1 - _at(cover, point[0] + by)) * point[1]
                if shows > all * ${Math.round((1 - GAME_HIDDEN.gone) * 100) / 100}:
                    break
            if shows <= all * ${Math.round((1 - GAME_HIDDEN.gone) * 100) / 100}:
                if run == 0:
                    start = by.x
                run += 1
                if run * step > room:
                    room = run * step
                    best = thing.lens.affine_inverse().basis_xform(Vector2((start + by.x) / 2, by.y))
            else:
                run = 0
            x += step
        if room >= wide * ${GAME_HIDDEN.room}:
            rows.append(best)
        low -= step * 2
    return null if rows.is_empty() else {"name": thing.kind.left(${GAME_HIDDEN.name}), "by": [rows[rows.size() / 2]] + ([rows[-1]] if rows.size() > 1 else [])}
`;

export async function addGodotHider(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_hidden.gd'), GODOT_HIDER, { flag: 'wx' });
}
