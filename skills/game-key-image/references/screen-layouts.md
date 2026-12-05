# Screen layouts

Write each zone concretely: what is in it, where, how big. "A normal HUD" gives the model nothing to draw. Sizes are shares of a 16:9 screen; keep about 4% clear at every edge.

## HUD rules

- **Space.** The play area, where the main verb happens, is 70–85% of the screen. The HUD covers about 10–15% of it, except where the genre's frame has its own panel (a vertical shooter's side panel, at most a third of the width). Eight strings is a ceiling, not a target. A genre that shows almost no HUD (precision platformer, horror, exploration) gets "none" or one element.
- **During play, the HUD is drawn on the scene.**
  - Bars, bare icons and numbers carry an outline or glow.
  - An ability icon is the symbol itself, with a cooldown ring, never inside a square tile or a button.
  - No box sits behind a corner.
  - Frames go only where text is read: dialogue, a command menu, an inventory, a toolbar.
- **The HUD uses the world's rendering:** its pixel size, or its characters' outline and material.
  - Numbers appear only where players read one (gold, a timer, a turn-based HP total). An action game's health is a bar with no "72/100".
  - Ability icons carry no key labels. The only key text is one context prompt beside the thing it acts on ("[E] Fish").
- **Placement.** Items go by corner, sized against the player or a tile. Never use a pixel rectangle: the model draws a box that size.

## Build it the way the engine would

A screen reads as a game when its world is put together the way an engine would build it, and as an illustration when it is drawn as one picture. Pick the build method for the look and perspective, then write the World line in its terms.

| Build method | Typical games | What the World line says |
| --- | --- | --- |
| **Tile map** | top-down RPG or adventure, farming, stealth, tactics, builder | paths run along rows and columns and turn at right angles; edges step in whole tiles; borders are rows of identical trees, rocks or walls; buildings sit on the grid facing the camera; props repeat |
| **Painted layers** | hand-painted platformer, metroidvania, side-scroller | a walkable foreground whose top edges are clearly the floor; 3–5 parallax layers, lighter and simpler with distance; a dark silhouette layer in front; props reused instead of tiles |
| **Rooms on a backdrop** | point-and-click, visual novel, card or turn-based battle stage | one painted room or stage per screen; characters as separate sprites at one scale on the floor line; usable things stand apart from the backdrop |
| **Sprites in a 3D scene** | HD-2D, billboard sprites | a small 3D diorama of repeated blocks or models, a tilted fixed camera with real perspective, flat sprites standing upright in it |
| **3D kit** | stylised 3D adventure, racing, survival | a real 3D camera; the world assembled from a small kit of repeated models on a visibly tiled ground; a frame rendered by a real-time engine (volumes, cast shadows, depth), never a drawing of a 3D place |
| **UI screen** | card hand, rhythm lanes, management, idle, puzzle board | the interface is the play area: a board, lanes, a hand or a grid fills most of the screen, in front of a scene (a stage, a character, a place) that fills the rest |

Composition holds for every method:

- **A window, not a diorama.** A play screen looks onto a bigger level: the level runs off at least two edges. Nothing is mirrored, no landmark sits dead centre, and no part of the screen is left empty.
- **Uneven positions.** Give positions off-centre and uneven (a ledge from 8% to 52%).
- **Theme nouns at prop size.** A theme noun in the Game line (a bell, a statue) appears at prop size in the World line, or the model makes it the centrepiece.
- **Culture named.** Every building's culture is named ("a Chinese mountain gate with a tiled roof").
- **Props of the game's world.** Props belong to this game's world and genre, never borrowed from a neighbouring genre.
- **Pieces, not panoramas.** Words for one big picture (sweeping, winding, a scenic vista, a lone hero) belong to no build method; describe the pieces.

> Example, tile map: "Built on the tile grid like a 2D tile engine map. The lake fills the right 45%, its bank stepping in whole-tile steps with repeated stone edge tiles. A path of path tiles runs across the upper third and turns at a right angle down the left side. Rows of identical round trees line the top and left edges. A hut at the top right, its door facing the camera."

## Gameplay screens

A row describes the genres in its title. A neighbouring genre takes a row's zones but not its counts or HUD items, and a genre with no row is drawn from the reading in step 2.

**Top-down adventure, RPG, stealth or life sim**
- **Area and moment:** a walkable area bounded by repeated edges, with buildings showing their front walls and doors. An RPG shows exploration: the player facing an NPC mid-conversation, 2–4 other people, signs and doors, and a dialogue box (name plate, one short sentence). Combat is a separate screen.
- **HUD:** time or day and money small in the corners, plus one context prompt.
- **Farming:** the avatar on a field of many crop rows, a 10–12 slot hotbar, clock, date and season.
- **Camera:** an RPG or town camera is closer, 15–18 tiles across, with the player one tile tall.

**Side-view platformer or metroidvania**
- **Level:** ground at two or more heights and 2–3 platform levels, with the player left of centre facing right. Enemies come in a group or at different heights.
- **HUD:** health top left, a collectible count or minimap top right, and nothing over the lower half.
- **Precision platformer:** a dense one-screen room of tiles and hazards, with almost no HUD.

**Survivors-like**
- **Horde:** the player in the centre, with 60–150 enemies closing in as a loose ring and streams, never evenly spread. Gems lie where enemies died, and 3–4 weapon effects show at once.
- **HUD:** an XP bar across the top with the level, the timer at top centre, kills and gold at top right.

**Twin-stick or arena shooter**
- **Arena:** a room with walls and cover, and 10–30 enemies in groups, some firing. Bullets fill the screen, and the aim reticle sits away from the player.
- **HUD:** health, weapon and ammo, and the wave counter.

**Isometric action roguelike**
- **Room:** one room with 6–12 enemies of 2–3 kinds, red ground warnings and a hazard, the hero mid-dash, and an exit visible.
- **HUD:** health and ability icons bottom left, currency top right.

**Vertical shooter or danmaku**
- **Field:** a tall field, the full height and about 45% of the width, and a narrow side panel (hi-score, lives, bombs) with art filling the rest.
- **Action:** a player 3–4% of the screen height with a hit dot, and 200–500 bullets in overlapping patterns.

**Deckbuilder or card battle**
- **Stage:** the upper 55% has the player left and 1–3 enemies right, each with a health bar and an intent icon.
- **Cards and HUD:** a fanned hand of 5, the energy, draw and discard piles, and End turn. Health, gold and relics run across the top.

**Turn-based RPG battle**
- **Stage:** the party and the enemies on a battle stage, set near and far when the genre stages them that way, each on a ground ellipse.
- **Commands:** a short list of words with a selection marker on one panel, never a stack of buttons. The party's names and bars sit beside it, with a message line above or below.

**Visual novel or dialogue scene**
- **Scene:** a full-screen backdrop with one or two characters from the waist up.
- **Text:** a dialogue box in the bottom 25–30% with a name plate and two lines, and small menu icons.

**Grid tactics**
- **Map:** 10×10 tiles or more with height steps, water or cliffs, and 4–6 units a side. The move range shows as a diamond and the targets in red.
- **HUD:** a unit card with portrait, name and HP numbers, and the turn order.

**Tower defense**
- **Path:** the enemy path from an edge to the base, 4–6 build spots, a wave on the path and towers firing.
- **HUD:** base health, money and wave counter, and a tower bar with prices.

**Management, builder or city**
- **Map:** the map on its grid filling the screen, some way into the game, with buildings, roads and workers.
- **HUD:** a resource bar across the top and a build menu.

**Puzzle on a grid**
- **Board:** 75–85% of the height in a decorated frame, its pieces glossy and shuffled with no repeating pattern.
- **Sides:** the level, goal icons and moves left on one side; a theme scene and boosters on the other.

**Kart or arcade racer**
- **Track:** a chase camera with 3–7 rival karts ahead and beside, and item boxes or boost pads ahead.
- **HUD:** position large, lap, the item slot and a minimap.

**First-person 3D**
- **View:** the held item lower right, and the usable object at the reticle with its prompt.
- **HUD:** what the game counts, small.

**Third-person 3D**
- **Player:** about 1/3 of the screen height, back to the camera, on the ground, with the path ahead.
- **HUD:** health top left, and skills with cooldowns bottom right.

## Other screens

Made after approval, one image per screen, with the master as image 1 (SKILL.md step 6); frames, buttons, fonts and the currency bar match the master exactly. Each image is that screen's build target, so it has to show a composition the engine can rebuild, not a poster.

**Every screen is a place in the game's world.** The game's own place for that job fills the whole screen, and the screen's content sits in it in that place's shapes. What decides it, in this order: what the user said or showed for this screen, then how this game's genre and era usually draw it (a retro RPG's command list, a minimal puzzle game's flat panels, a sci-fi terminal), then the defaults below. The places come from this game's setting; the nouns here are examples, not a kit: a space game's bag is a cargo hold or a suit's pouches, a modern game's is a phone or a backpack, never a fantasy chest by default.

Defaults, when nothing above says otherwise:

- **One subject, biggest.** Each screen has one thing the player came for, drawn large near the centre: the hero on a character screen (about a third of the height), the item on the anvil on an upgrade screen, the rival on an arena screen. Everything else is smaller and around it.
- **Containers with a shape.** Lists and grids sit inside something from the world (an open chest, a satchel, a book, a scroll, a notice board, a shop counter), filled edge to edge, never in a flat rectangle with empty space below.
- **Tabs are icons on the container's edge** (bookmarks, labels, switches, whatever the place has), the selected one joined to it. More content scrolls rather than paging with previous and next.
- **Costs and gains on the button**, as icon + number badges ("🪙1,200 💎3/8", "+128"), not as lines of text above it.
- **Details float beside the item** as a small card, not a new screen or a full-screen form.
- **Screens differ.** Two screens of one game never share the same skeleton; each has its own place and subject.

| Screen | A default place and layout (put in this game's own setting) |
| --- | --- |
| Title | a scene from the game's world, the logo upper centre, 3–4 menu entries below |
| Pause | the game screen dimmed, a centred panel with 4 entries |
| Character or loadout | the hero large on a stand in a room of the world (armoury, camp, ship's cabin), equipment slots in a ring or arc around them, the key stats on a plaque or scroll at their feet |
| Inventory | an open container of the world (chest, satchel, cart) filling most of the screen, its grid filled edge to edge, icon bookmark tabs on its edge, a detail card floating beside the selected item, the sort or salvage action as a badge button on the container |
| Shop | the shopkeeper or stall to one side, goods laid on the counter or shelves (icon, price badge), money top right |
| Upgrade, forge or crafting | the workstation (anvil, cauldron, workbench) large in the middle with the item on it, the before → after numbers beside it, one big action button with its costs as badges, the choice of items in a strip below |
| Arena, map or level select | the world itself: rivals on podiums, nodes on a map, doors in a hall; the player picks a thing in the place, not a row in a list |
| Results | a large banner, rewards in a row of frames, continue and retry |
| Battle (when separate) | as the turn-based battle row, in the master's look |

**Webpage signs: redo the image when any is true**, unless the user asked for it or this game's genre clearly draws the screen that way (then say so in the reply).

- A flat or dark empty backdrop with content floating on it.
- A title plaque top centre, then one centred column or grid: the same skeleton as another screen.
- A row or rows of text buttons as tabs or filters, or previous / next buttons with a page count.
- Buttons that are only words, or stats as lines of form text ("Attack 35 → 36").
- The subject small, or a large area empty.
