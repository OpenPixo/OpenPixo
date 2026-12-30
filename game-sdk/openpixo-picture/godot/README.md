# From a cut picture to a Godot screen

`<name>/<name>.tscn` opens as the picture it was cut from. Run it once and look at it beside the picture, then make it the screen: every plate, icon and figure in it is the painting itself, so draw none of them again.
`pixo game picture <name>` writes these files anew. Put your own scenes and scripts elsewhere and use this one inside them.

```gdscript
extends Node2D

@onready var screen := preload("res://art/cut/cellar/cellar.tscn").instantiate()

func _ready() -> void:
	add_child(screen)
	var keeper: Sprite2D = screen.get_node("%keeper")
	var purse: Label = screen.get_node("%purse-words1")
	purse.text = "36"
	screen.get_node("%open").pressed.connect(func(): keeper.hide())
```

- **A place with a player** is a `Node2D`: `Backdrop`, then `Things` with everything that stands in it (the origin of each is at its feet), then `Interface/Page` with the plates, buttons and words over the window: those painted near a side hang on that side when the window has another shape. `Camera` shows the painted view until a camera of yours follows somebody (`make_current()`). **Any other picture**, such as a result or a shop, is a `Control` as large as the window, and stays together around its middle. Put it into a `CanvasLayer` to open it over the game.
- **Names**: every part has its id from the list, three coins are `coin1` to `coin3`. The words on a plate are `<plate>-words1`, `-words2` and so on, as one reads them, and those on nothing `page-words1`. Reach them with `get_node("%id")`.
- **Words** are labels where the picture has some, in its size, colours and place. Set `text`: they shrink before they run into the next icon or the frame. Give them the game's font through the theme. Where they stand is in `scene.json` under `writing`.
- **A bar or sign over somebody** is in `Above` when the list says who it belongs to (`"with"`). Move it along with them.
- **What moves**: give a figure its script or put its sprite under a `CharacterBody2D` at the same place. `<id>.walk1.png` to `<id>.walk4.png` are its walking pictures and `<id>.piece0.png` and so on the pieces it breaks into, when the list asked for them.
- **More of the same**, such as a sixth card or a fourth coin: `duplicate()` the part and move the copy.
- **A plate that has to grow** with what is on it: `PaintedFrame.around(preload("res://art/cut/shop/list.png"), rows)` keeps its corners.
- **Nothing changes in place**: while a painted value is a whole picture, such as a full bar, cut it with its frame and draw the live amount over the painted one.
