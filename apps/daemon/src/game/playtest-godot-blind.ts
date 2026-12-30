import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_BLIND_TRY_MS, GAME_BLIND_WORDS, checkedGameBlindRound, type GameBlindPlayer, type GameBlindRound } from '@openpixo/contracts';
import { readPlaybackBytes } from './playtest-godot-input.js';

const words = (kind: keyof typeof GAME_BLIND_WORDS) => `RegEx.create_from_string(${JSON.stringify('(?i)' + GAME_BLIND_WORDS[kind])})`;
const ending = '_player.gd';

/** The players that see nothing, for a Godot game. The same steps as `gameBlindPlayer` in `game-blind-players.ts` takes in a web game: change both together. */
const godotBlindPlayer = (name: GameBlindPlayer): string => `extends RefCounted

const WHO := ${JSON.stringify(name)}
const KEYS := [["D", "ArrowRight"], ["S", "ArrowDown"], ["A", "ArrowLeft"], ["W", "ArrowUp"]]
const TRIES := ["", "Enter", "", "Space", "1", "E"]
var has := {${(Object.keys(GAME_BLIND_WORDS) as (keyof typeof GAME_BLIND_WORDS)[]).map(kind => `"${kind}": ${words(kind)}`).join(', ')}}
var menus := 0
var played := 0
var over := false
var screen := ""
var now := 0
var asked := false
var tries := 0
var tried := -1000000
var begun := false
var ended := -1
var sight := ""
var looked := -1000000
var stirred := 0
var beat := 0

func _is(said: Array, kind: String) -> bool:
    return said.any(func(word): return has[kind].search(word) != null)

func _area(thing: Dictionary) -> float:
    return float(thing.box[2]) * thing.box[3]

func _answer(seen: RefCounted) -> Dictionary:
    var step := tries % TRIES.size()
    tries += 1
    var own: Array = seen.things.filter(func(thing): return has.avoid.search(str(thing.get("text", thing.name))) == null and _area(thing) < seen.window.x * seen.window.y * 0.6)
    var found: Array = []
    if step == 0:
        found = own.filter(func(thing): return thing.has("text") and thing.text.length() <= 24 and has.go.search(thing.text) != null)
        found.sort_custom(func(a, b): return a.has("press") and not b.has("press") or a.has("press") == b.has("press") and _area(a) > _area(b))
        found = found.slice(0, 1)
    if step == 2:
        found = own.filter(func(thing): return thing.has("press"))
        found.sort_custom(func(a, b): return _area(a) > _area(b))
    if found.is_empty():
        return {"press": TRIES[step] if TRIES[step] != "" else "Enter"}
    var thing: Dictionary = found[(tries / TRIES.size()) % found.size()]
    var at: Variant = seen.spot(thing)
    return {"click": at if at != null else thing.at}

func play(state: Dictionary, ms: int, seen: RefCounted) -> Dictionary:
    var passed := ms - now
    now = ms
    var said := []
    var flagged := false
    for key in state:
        var value: Variant = state[key]
        if (value is String or value is StringName) and str(value) != "" and has.screen.search(str(key)) != null:
            if not str(value) in said:
                said.append(str(value))
        elif value is bool and value and has.asks.search(str(key)) != null:
            flagged = true
    var before := screen
    screen = ", ".join(said).left(80)
    if begun and _is(said, "over"):
        if ended < 0:
            ended = ms
        # The page that ends a round comes in slowly. A picture of it says more than its first frame.
        if ms - ended < 1500:
            return {}
        over = true
        return {"done": true}
    ended = -1
    if ms - looked >= 500:
        looked = ms
        var shown := "|".join(seen.things.map(func(thing): return "%s%d,%d%s" % [thing.name, roundi(thing.box[0] / 6.0), roundi(thing.box[1] / 6.0), thing.get("text", "")]))
        if shown != sight:
            sight = shown
            stirred = ms
    # A game whose state does not say what is on the screen: at first it is a title, and later whatever stands still.
    if _is(said, "over") or _is(said, "menu") or flagged or not _is(said, "play") and (not begun and tries < 8 or ms - stirred >= 1500):
        if not asked or screen != before:
            menus += 1
            tries = 0
        asked = true
        if ms - tried < ${GAME_BLIND_TRY_MS}:
            return {}
        tried = ms
        return _answer(seen)
    asked = false
    begun = true
    played += passed
    var turn := (ms / 300) % 8
    match WHO:
        "onward":
            return {"hold": KEYS[0]}
        "circles":
            return {"hold": KEYS[turn / 2] + (KEYS[(turn / 2 + 1) % 4] if turn % 2 else [])}
        "masher":
            beat += 1
            var next: String = ["J", "", "K", "Space"][beat % 4]
            return {"press": next} if next != "" else {"click": [floori(seen.window.x / 2), floori(seen.window.y / 2)]}
    return {}

func report() -> Dictionary:
    return {"player": WHO, "menus": menus, "playedMs": played, "over": over, "screen": screen, "atMs": now}
`;

/** Puts the player beside the input driver, and gives the path under which the driver finds it. */
export async function addGodotBlindPlayer(copy: string, name: string, player: GameBlindPlayer): Promise<string> {
  await writeFile(path.join(copy, name + ending), godotBlindPlayer(player), { flag: 'wx' });
  return name + ending;
}

export async function readGodotBlindRound(copy: string, name: string): Promise<GameBlindRound | null> {
  const bytes = await readPlaybackBytes(copy, name + '.blind.json', 4096).catch(() => null);
  try { return bytes && checkedGameBlindRound(JSON.parse(bytes.toString('utf8'))); } catch { return null; }
}
