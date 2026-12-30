extends Label
## Words where the picture has some: as high as the painted ones, and smaller only when they would run into the next icon or the frame of
## their plate. Set `text`. `pixo game picture` writes this file anew.

@export var letters := 24.0 ## how high the painted letters are

var _seen := ""
var _low := 0.0


func _notification(what: int) -> void:
	if what == NOTIFICATION_READY or what == NOTIFICATION_RESIZED or what == NOTIFICATION_THEME_CHANGED or what == NOTIFICATION_DRAW and text != _seen:
		_fit.call_deferred()


func _fit() -> void:
	_seen = text
	var tall := false # Chinese, Japanese and Korean letters fill nearly the whole height of a line, digits and capitals less
	for i in text.length():
		tall = tall or text.unicode_at(i) > 0x2E7F
	var wish := letters / (0.88 if tall else 0.72)
	var edge := get_theme_constant("outline_size") * 1.0
	var wide := get_theme_font("font").get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, 100).x / 100.0
	var fits := maxi(1, floori(minf(wish, (size.x - edge) / wide if wide > 0.0 else wish)))
	if fits != get_theme_font_size("font_size"):
		add_theme_font_size_override("font_size", fits)
	# Fonts keep more room above their letters than below, or the other way round. The letters stand in the middle, as the painted ones do.
	var font := get_theme_font("font")
	var low := roundf(font.get_ascent(fits) - fits * 0.375 - font.get_height(fits) / 2.0) * 2.0
	if is_equal_approx(low, _low): return
	_low = low
	var room := StyleBoxEmpty.new()
	room.content_margin_bottom = maxf(low, 0.0)
	room.content_margin_top = maxf(-low, 0.0)
	add_theme_stylebox_override("normal", room)
