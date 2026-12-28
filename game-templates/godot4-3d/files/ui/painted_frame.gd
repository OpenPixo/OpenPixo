extends RefCounted
## Painted panels, cards and buttons that keep their corners at any size: only the straight edges
## and the plain middle grow. A panel made this way is as big as what is in it, so a box with
## three lines of text is not half empty and a long one does not run over its edge.
##
##	const PaintedFrame := preload("res://ui/painted_frame.gd")
##	var box := PanelContainer.new()
##	box.add_theme_stylebox_override("panel", PaintedFrame.look(load("res://art/ui/panel.png"), 40, 20))
##	box.add_child(lines) # a VBoxContainer with one Label for each line
##
## A Button takes a look under "normal", "hover", "pressed" and "disabled". A crest or an
## illustrated button has one shape: show it with STRETCH_KEEP_ASPECT_CENTERED instead.


## `corner`: how far the border and its corners reach into the picture, in the picture's pixels.
## `inside`: the room between the edge of the box and what is in it.
## `shown`: how big the border is drawn. 0.5 suits a picture painted at twice the size.
static func look(picture: Texture2D, corner: int, inside := 0, shown := 1.0) -> StyleBoxTexture:
	if shown != 1.0:
		var image := picture.get_image()
		if image.is_compressed():
			image.decompress()
		var size := (Vector2(image.get_size()) * shown).round().max(Vector2.ONE)
		image.resize(int(size.x), int(size.y), Image.INTERPOLATE_LANCZOS if shown < 1.0 else Image.INTERPOLATE_NEAREST)
		picture = ImageTexture.create_from_image(image)
	var box := StyleBoxTexture.new()
	box.texture = picture
	# Corners that met in the middle would leave nothing to grow.
	box.set_texture_margin_all(clampf(corner * shown, 1.0, maxf(1.0, minf(picture.get_width(), picture.get_height()) / 2.0 - 1.0)))
	box.set_content_margin_all(inside)
	return box
