# Screen layouts

Write each zone concretely: what is in it, where, how big. "A normal HUD" gives the model nothing to draw. Sizes are shares of a 16:9 screen; keep about 4% clear at every edge.

## HUD rules

- **Space.** The play area, where the main verb happens, is 70–85% of the screen. The HUD covers about 10–15% of it, except where the genre's frame has its own panel (a vertical shooter's side panel, at most a third of the width). A genre that shows almost no HUD (precision platformer, horror, exploration) gets "none" or one element.
- **HUD content.** Start with the decision the player faces. Name each needed readout, where it sits and the text it shows. A framed top bar or bottom navigation fits only when those controls are available here.
  - Show exact numbers when a threshold matters. For a quick sense of remaining health a bar can be enough.
  - Use the current device's bindings when the player needs a prompt. Keep a context prompt close to its target, e.g. "[E] Fish".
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

Use these composition cues for open world views. A bounded puzzle board, fixed room or symmetrical playfield keeps its actual edges, spacing and centre.

- **A window, not a diorama.** A play screen looks onto a bigger level: the level runs off at least two edges. Nothing is mirrored, no landmark sits dead centre, and no part of the screen is left empty.
- **Uneven positions.** Give positions off-centre and uneven (a ledge from 8% to 52%).
- **Theme nouns at prop size.** A theme noun in the Game line (a bell, a statue) appears at prop size in the World line, or the model makes it the centrepiece.
- **Culture named.** Every building's culture is named ("a Chinese mountain gate with a tiled roof").
- **Props of the game's world.** Props belong to this game's world and genre, never borrowed from a neighbouring genre.
- **Pieces, not panoramas.** Words for one big picture (sweeping, winding, a scenic vista, a lone hero) belong to no build method; describe the pieces.

> Example, tile map: "Built on the tile grid like a 2D tile engine map. The lake fills the right 45%, its bank stepping in whole-tile steps with repeated stone edge tiles. A path of path tiles runs across the upper third and turns at a right angle down the left side. Rows of identical round trees line the top and left edges. A hut at the top right, its door facing the camera."

## Gameplay screens

These are placement examples. Take counts, readouts and available controls from the confirmed moment or actual game state. Skip any element the current design lacks.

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
- **Walls:** walls only along the room's far sides; the near sides are cut away and show the floor's edge, so nothing hides the hero.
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

For each planned screen missing from the master, follow step 6 and template 3 after approval. Reuse the master's art style, panel material, buttons and fonts. Each image is that screen's build target.

**Start with the player's decision.** Use the brief and the current game's rules to select content. For example, a results screen may show why a run ended and one retry action. Include rewards only when the player earned them.

Choose the layout that exposes this information at the target size. A panel over the dimmed game, a retro command list or a compact puzzle overlay can all work. Describe the layout in one phrase, then specify its actual content.

Use these layout ideas only for supported features.

- **Emphasis.** Make the selected item, comparison, decision or result the first thing the eye finds.
- **Capacity.** Show empty slots when they tell the player how much space remains. Preserve useful open space.
- **Costs and gains.** Show the real cost or gain near its action and distinguish it from the amount owned.
- **Details.** Place them beside the selected item if space permits, or in a compact panel with a clear way back.

| Screen | The usual layout (in this game's own setting) |
| --- | --- |
| Title | a scene from the game's world, the logo upper centre, a start action or the available menu entries below |
| Pause | game scene dimmed, resume and any supported actions on a centred panel |
| Character or loadout | the hero large in the middle, equipment slots on both sides, power and key stats below |
| Inventory | one large panel over the dimmed game scene: a grid of item slots in quality colours with levels, category tabs along its top or side, a detail card beside the selected item, the capacity and a bulk action at the bottom |
| Shop | the goods grid in the middle, category tabs in a column on the left, currencies top right, each item with icon, name and a price badge |
| Upgrade, forge or crafting | selected item, before and after values, cost and main action. Show odds only for a chance-based rule |
| Arena, map or level select | rivals with their power and a challenge button, or nodes on a map |
| Results | a banner showing the outcome, earned rewards if any, and the available next actions |
| Battle (when separate) | as the turn-based battle row, in the master's look |

**Review the target.** Check that counts and actions fit the chosen state, including empty or locked cases. Correct generic web controls, confusing hierarchy or inconsistent styling. Keep intentional gaps and sparse screens when they help the player.
