# OpenPixo Map

Reads the map files of isometric games: one JSON file for each place, with its ground, its things, its
people, spawn points and exits. From it a game knows what is solid, which way leads where, how far a blow, a
shot or a look gets, what stands in front of what, and what the small map shows. The walls of a room come from
the shape of its floor, so they are among the things without standing in the file. Neither reader draws anything.

- `godot/pixo_map.gd` for Godot 4.
- `web/pixo-map.ts` for Phaser, Three.js and plain web games. It uses no engine and no other file.

`pixo game map <name>` copies the one that fits into a game and keeps it up to date until somebody changes
it. Both have the same functions and give the same answers. A test compares them with the checks of the
command, so a way that the command finds is one the hero can walk.

The guide for agents, with the format of the file, is
[isometric-map.md](../../skills/game-art-set/references/isometric-map.md).
