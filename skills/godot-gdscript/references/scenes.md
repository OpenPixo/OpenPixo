# Screens and places as real scenes

A screen built in `_ready()` works, but its scene file is empty: whoever opens it in Godot sees nothing and can move nothing. A screen, a place and a part that repeats belong in a `.tscn`. What the game fills in while it runs (the items in a bag, drops, numbers) stays in GDScript.

Typing a large `.tscn` by hand breaks easily. Let Godot write it: build the nodes once in a script and save them. Checked on Godot 4.7.1.

## Make a scene

Import the project first (`pixo game verify --steps check`), so that pictures and scripts load. Put the script in `tools/` and run it with the project's Godot:

`godot --headless --path . --script res://tools/make_shop_screen.gd`

```gdscript
extends SceneTree

func _init() -> void:
	var screen := Control.new()
	screen.name = "ShopScreen"
	screen.set_anchors_preset(Control.PRESET_FULL_RECT)
	screen.set_script(load("res://ui/shop_screen.gd"))
	var slots := GridContainer.new()
	slots.name = "Slots"
	slots.unique_name_in_owner = true # %Slots in shop_screen.gd
	slots.columns = 4
	screen.add_child(slots)
	for i in 8:
		var slot: Node = load("res://ui/slot.tscn").instantiate(PackedScene.GEN_EDIT_STATE_INSTANCE)
		slot.name = "Slot%d" % (i + 1)
		slots.add_child(slot)
	var close := Button.new()
	close.name = "Close"
	close.pressed.connect(Callable(screen, "_on_close_pressed"), CONNECT_PERSIST)
	screen.add_child(close)
	save(screen, "res://ui/shop_screen.tscn")
	quit()


func save(root: Node, path: String) -> void:
	own(root, root)
	var scene := PackedScene.new()
	var error := scene.pack(root)
	if error == OK:
		error = ResourceSaver.save(scene, path)
	if error != OK:
		push_error("%s: %s" % [path, error_string(error)])
	root.free()


func own(node: Node, root: Node) -> void:
	for child in node.get_children():
		child.owner = root
		if child.scene_file_path.is_empty():
			own(child, root)
```

- Only a node whose `owner` is the root is written. The inside of an instanced scene keeps its own owner.
- `GEN_EDIT_STATE_INSTANCE` keeps a repeated part linked to its scene. Without it every copy carries its own picture and script.
- Give every node a name. One without is saved as `@TextureButton@2`.
- `CONNECT_PERSIST` writes the connection into the scene. Other connections belong in the screen's script.

## Change a scene later

Never run the maker again once the scene exists: the user may have moved something in Godot, and it would be lost. Delete the maker when it is done. For a small change edit the `.tscn`. For a larger one load it, change it and save it with the same `save()`:

```gdscript
var root: Node = load("res://ui/shop_screen.tscn").instantiate(PackedScene.GEN_EDIT_STATE_MAIN)
root.get_node("%Slots").columns = 5
```

Then check the game and look at the screen in it.
