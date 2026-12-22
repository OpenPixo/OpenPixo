# Screen layouts

Take counts, readouts and controls from this game's confirmed moment; the rows below show what usually makes a genre recognisable. Write each part concretely: what it is, where it sits, how big against the player, a tile or the screen. "A normal HUD" gives the model nothing to draw.

**HUD.** Start from the decision the player faces and name each readout that serves it, where it sits and the text it shows. The play area keeps most of the screen unless the genre frames it with a panel. Some games and moments need no HUD. Exact numbers help when a threshold matters; a bar is enough for a quick sense of health. A prompt sits by its target and uses this device's key ("[E] Fish").

## Build it the way an engine would

A screen reads as a game when its world is put together the way an engine would build it, and as an illustration when it is painted as one picture. Pick the method for the look and perspective, then describe the world in its terms.

| Build method | Typical games | What to say about the world |
| --- | --- | --- |
| **Tile map** | top-down RPG or adventure, farming, stealth, tactics, builder | paths run along rows and columns and turn at right angles; edges step in whole tiles; borders are rows of identical trees, rocks or walls; buildings sit on the grid facing the camera; props repeat |
| **Painted layers** | hand-painted platformer, metroidvania, side-scroller | a walkable foreground whose top edges are clearly the floor; a few parallax layers, lighter and simpler with distance; a dark silhouette layer in front; props reused |
| **Rooms on a backdrop** | point-and-click, visual novel, card or turn-based battle stage | one painted room or stage per screen; characters as separate sprites at one scale on the floor line; usable things stand apart from the backdrop |
| **Sprites in a 3D scene** | HD-2D, billboard sprites | a small 3D diorama of repeated blocks or models, a tilted fixed camera with real perspective, flat sprites standing upright in it |
| **3D kit** | stylised 3D adventure, racing, survival | a real 3D camera; the world assembled from a small kit of repeated models on a visibly tiled ground; rendered by a real-time engine with volume and cast shadows |
| **UI screen** | card hand, rhythm lanes, management, idle, puzzle board | the interface is the play area: a board, lanes, a hand or a grid leads, in front of a scene (a stage, a character, a place) that fills the rest |

For an open world, describe a window onto a bigger level: it runs off at least two edges, positions are uneven and off-centre, and landmarks and theme objects are props at play size rather than the centrepiece. Name the culture of its buildings ("a Chinese mountain gate with a tiled roof"). Words for one big picture (sweeping, winding, a scenic vista, a lone hero) bring back the illustration; describe the pieces. A puzzle board, single room or symmetrical field keeps its real edges, spacing and centre.

> Example, tile map: "Built on the tile grid like a 2D tile engine map. The lake fills the right side, its bank stepping in whole tiles with repeated stone edges. A path of path tiles runs across the upper third and turns at a right angle down the left. Rows of identical round trees line the top and left edges. A hut at the top right, its door facing the camera."

## Gameplay screens

| Genre | What makes the screen recognisable | Usually on the HUD |
| --- | --- | --- |
| Top-down adventure, RPG, life sim | a walkable area bounded by repeated edges, buildings showing their front walls and doors; an RPG shows exploration, such as a talk with someone and a short dialogue box; farming shows rows of crops and a tool hotbar | time or day, money, one context prompt |
| Side-view platformer, metroidvania | ground and platforms at several heights with a readable route, the player off-centre facing the way ahead; a precision platformer is one dense room of tiles and hazards | health, a count or minimap in the top corners; almost nothing for a precision platformer |
| Survivors-like | a horde that feels too many, closing in as a loose ring and streams, gems where enemies died, several weapon effects at once | XP bar and level, timer, kills, gold |
| Twin-stick or arena shooter | a room with walls and cover, enemies in groups, some firing, the aim reticle away from the player | health, weapon and ammo, wave |
| Isometric action roguelike | one room with a mixed group of enemies, ground warnings and a hazard, the hero mid-action, an exit in sight; walls only along the far sides so nothing hides the hero | health and abilities, currency |
| Vertical shooter, danmaku | a tall field, a small player with a visible hit dot, dense overlapping bullet patterns; on a wide screen a side panel or art fills the rest | score, lives, bombs |
| Deckbuilder, card battle | the player and the enemies facing each other above, each enemy with health and what it will do next; the hand fanned below with energy, piles and End turn | health, gold, relics |
| Turn-based RPG battle | party and enemies on a battle stage; a short list of command words with a marker on one panel, the party's names and bars beside it | a message line |
| Match, merge or puzzle board | the board leads in a frame that suits the setting, pieces told apart at a glance by colour and shape, shuffled with no repeating pattern | level, goal, moves left; extras only if the game has them |
| Auto-battler, formation battle | both sides in clear rows or on a grid, who fights whom readable, one clash in progress | round, health, currency |
| Grid tactics | a map with height, water or cliffs, a few units a side, the move range and targets marked | unit card, turn order |
| Tower defense | the enemy path from edge to base, build spots, a wave on the path, towers firing | base health, money, wave, a tower bar with prices |
| Management, builder, city | the map on its grid, some way into the game, with buildings, roads and workers | resource bar, build menu |
| Visual novel, dialogue scene | a full-screen backdrop, one or two characters from the waist up, a dialogue box with a name plate at the bottom | small menu icons |
| Kart or arcade racer | a chase camera, rivals ahead and beside, pickups or boost pads on the track | position, lap, item, minimap |
| First-person 3D | the held item at the lower right, the usable object at the reticle with its prompt | what the game counts, small |
| Third-person 3D | the player from behind, on the ground, the way ahead in view | health, skills with cooldowns |

## Other screens

Each planned screen the master does not show gets its image by step 6 and template 3. Reuse the master's art style, panel material, buttons and fonts.

Take the content from the current rules. A results screen may show why a run ended and one way to retry, with rewards only when they were earned. Then pick the layout that shows it best at the target size: a panel over the dimmed game, a retro command list and a compact puzzle overlay can all be right.

Make the selected item, comparison or result the first thing the eye finds. Show costs and gains by their action, apart from the amount owned. Put details beside the selection. Empty slots belong when they show how much room is left, and open space is fine.

| Screen | A familiar layout, in this game's own setting |
| --- | --- |
| Title | a scene from the game's world, the logo, a start action or the menu entries the game has |
| Pause | the game scene dimmed, resume and the supported actions |
| Character or loadout | the hero large, equipment around them, power and key stats |
| Inventory | a grid of item slots over the dimmed game, categories, a detail card for the selected item |
| Shop | the goods with icon, name and price, categories, the money owned |
| Upgrade, forge or crafting | the selected item, values before and after, cost and the main action; odds only for a chance-based rule |
| Arena, map or level select | rivals with their power and a challenge action, or places on a map |
| Results | the outcome, earned rewards if any, the next actions |
| Battle (when separate) | its genre's row above, in the master's look |

**Check the target** before it is built from: counts and actions fit the state shown, the hierarchy is clear, and nothing looks like a web page's default controls.
