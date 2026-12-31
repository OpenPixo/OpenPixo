import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_HIDDEN } from '@openpixo/contracts';

/**
 * Lists what a Godot game draws at one moment, in the order of its scene tree: each thing with its picture and with its
 * painted box in the world. `playtest-godot-hidden.ts` works out from it what stands in front of the hero.
 */
const GODOT_DRAWN = `extends RefCounted

# Cells of a picture that are looked at in each direction.
const FINE := 32
var root: Window
var shown := {}
var painted := {}
var number_end := RegEx.create_from_string("[-_ ]*[0-9]+$")

func places() -> Dictionary:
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
    var title := _title(node, texture)
    var kind := number_end.sub(title, "")
    var thing := {"node": node, "at": to_world.origin, "canvas": node.get_canvas(), "lens": outer * node.get_canvas_transform(), "kind": kind if kind != "" else title}
    if texture and part.has_area() and area.has_area():
        var look := _painted(texture, part)
        var firm: Rect2 = look.box
        if flips[0]:
            firm.position.x = 1 - firm.end.x
        if flips[1]:
            firm.position.y = 1 - firm.end.y
        thing.box = to_world * Rect2(area.position + area.size * firm.position, area.size * firm.size)
        var glows: bool = node.material is CanvasItemMaterial and node.material.blend_mode == CanvasItemMaterial.BLEND_MODE_ADD
        var turn := Vector2(-1 if flips[0] else 1, -1 if flips[1] else 1)
        # Its id only, so that nothing here holds on to a picture of the game.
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
        image.resize(mini(image.get_width(), FINE), mini(image.get_height(), FINE), Image.INTERPOLATE_TRILINEAR)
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
        return (from.get_base_dir().get_file() + "/" + from.get_file().get_basename()).right(${GAME_HIDDEN.name})
    while node and str(node.name).begins_with("@") and node.get_parent():
        node = node.get_parent()
    return str(node.name).left(${GAME_HIDDEN.name})
`;

export async function addGodotDrawn(copy: string, name: string): Promise<void> {
  await writeFile(path.join(copy, name + '_drawn.gd'), GODOT_DRAWN, { flag: 'wx' });
}
