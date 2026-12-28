extends Control
## The first scene a player sees. It shows the name set as config/name in
## project.godot.

const GAME_SCENE := "res://game/game.tscn"
const SETTINGS_SCREEN := preload("res://ui/settings_screen.tscn")


func _ready() -> void:
	# A plain recording starts in the game. One that replays a script starts here, like a player,
	# and so does a later return to the title.
	if (OS.has_feature("movie") or get_tree().has_meta("replays_preset")) and not get_tree().has_meta("replays_script") and not get_tree().has_meta("movie_started"):
		get_tree().set_meta("movie_started", true)
		_start_game.call_deferred()
		return
	%Title.text = ProjectSettings.get_setting("application/config/name")
	%Continue.visible = SaveGame.load_game()
	%Continue.pressed.connect(_continue_game)
	%NewGame.pressed.connect(_start_game)
	%SettingsButton.pressed.connect(_open_settings)
	%Quit.pressed.connect(get_tree().quit)
	(%Continue if %Continue.visible else %NewGame).grab_focus()
	MenuFeel.open(%Menu)


func _continue_game() -> void:
	get_tree().change_scene_to_file(GAME_SCENE)


func _start_game() -> void:
	SaveGame.start_new()
	get_tree().change_scene_to_file(GAME_SCENE)


func _open_settings() -> void:
	%Menu.hide()
	var screen := SETTINGS_SCREEN.instantiate()
	screen.closed.connect(_on_settings_closed)
	add_child(screen)


func _on_settings_closed() -> void:
	%Menu.show()
	%SettingsButton.grab_focus()
	MenuFeel.open(%Menu)
