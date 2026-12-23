# Characters and moving characters

Read this before changing 角色 / Characters (`/characters`, `pixo character`),
动态角色 / Moving character (`/motion`, `pixo motion`), their cloud wire code, or the
players under `game-sdk/openpixo-character/` and `game-sdk/openpixo-motion/`.

Both features come and go with `characterUrl` in the cloud config (`PIXO_CHARACTER_URL`), the same service for both: without it nothing of either feature shows and no prompt mentions it.

The rules below that keep production methods private cover that cloud service. The local character rig in `apps/daemon/src/character/rig` is public source and outside them.

## Animated characters

### What it is

- 角色 / Characters (`/characters`, `apps/web/src/components/characters/`) is a page of its own, not a recipe: finished characters whose gear changes while they move, made by OpenPixo Cloud for credits. They live with the account and keep growing; a game keeps its own copy.
- The page, `/api/characters/*` and `pixo character` come and go together with `characterUrl`. On the production cloud it also waits for `PRODUCT_CHARACTERS_OPEN` (`packages/contracts/src/product.ts`): until then the config carries `charactersClosed` and the service is open for moving characters alone.

### Wire and spending

- The cloud hands out finished packages only. `apps/daemon/src/character/wire.ts` rebuilds every answer field by field, and downloads go to the service's own origin alone. Nothing on this path may say how the cloud makes a character.
- Spending takes two steps: `POST /api/characters/briefs` prices what was understood, `POST /api/characters/orders` spends on that price. Only the user's own requests reach either, and renaming or deleting characters and gear, as decided by `requireUserApproval` (see [hosted-media-and-art-budget.md](hosted-media-and-art-budget.md#who-is-the-user)); an agent's token reads, makes the free changes (tuning, outfits, gear, packing), installs into its own game and proposes a character with `suggest`, which the user orders on the page.
- One finished character is free (`CHARACTER_SAMPLES`, `GET /api/characters/sample`, `pixo character sample`), signed in or not. It is in no account: it can be dressed and put into games, and nothing of it can be saved, tuned or ordered for. Its piece ids are its own, so a game that mixes it with an account's characters keeps them apart.

### Gear

- Gear and written motions belong to the account: an id means the same piece for every character. All of it fits every character: the cloud fits armour to the body when it makes the package, for free. Only the pieces picked for a character go into its package.
- A gear order is eight weapons and four capes or shields; the kinds come from the words or from `types`.
- A weapon that is not swung has a `type` (spear, staff, bow, launcher). A package then holds `bow/attack` beside `attack`, and the player picks by what is in the hands: game code and UI always ask for `attack`. The far hand is behind what it holds; a player changes nothing in the drawing order.

### Players (`game-sdk/openpixo-character`)

- `installCharacter` replaces the character's folder in the game and keeps the player for the engine up to date (Godot, Unity, web). A player that was changed by hand is left alone.
- `apps/web/src/lib/characters/pixo-character.ts` is the same file as the web player; change both.
- Walking, running, jumping, falling and landing are played in place: the game moves the character. Attacks and written motions may hop or step by themselves.
- In Unity a character is one `SortingGroup`, so parts of two characters never mix. A player reads any of its files through one function, for platforms where a game's files are not in a folder.
- The files in a Godot game are kept from import, and the positions are stored as JSON there, because an exported game takes along only files Godot knows.

## Moving characters

- 动态角色 / Moving character (`/motion`, `apps/web/src/components/motion/`) makes one moving 2D character from one portrait, made by OpenPixo Cloud for credits and delivered as a `.pxmo` file. The page, `/api/motion/*` and `pixo motion` come and go with `characterUrl`.
- The user describes the character or gives a picture, sees a portrait first (each one paid for, within a daily limit; the credits come back if it fails), then the character's price; the character is charged only when its file is delivered.
- A Living CG starts from the user's own finished picture instead. The cloud refuses a shape it cannot use before it reserves credits (short side under 256 pixels, long side over 8,000 pixels or more than 2.5 times the short one). It looks at the picture before making anything: a known character or unsafe content ends the order with `MOTION_CONTENT_BLOCKED`, and the credits come back.
- The cloud answers results only; `apps/daemon/src/motion/wire.ts` rebuilds every answer field by field, and downloads go to the service's own origin alone. Nothing on this path may say how the cloud makes a character.
- Only the user's own requests paint a portrait, order, rename or delete, as decided by `requireUserApproval`. An agent's token reads, downloads, installs into its own game and suggests.

### Players (`game-sdk/openpixo-motion`)

- The players in `game-sdk/openpixo-motion/` (web, Phaser, Godot) are built elsewhere and copied in as they are; do not edit them by hand.
- Which player can play which kind is written down once, in `MOTION_ENGINE_MODES` (`packages/contracts/src/api/pixo-motion-engines.ts`): web (Three.js included) and Phaser play bust, full-body and Living CG, Godot plays bust only, and Unity has no player. Installing refuses what the game's player cannot play, and the page, New game and `pixo motion` say so before anything is paid. `e2e/tests/motion/player-modes.test.ts` holds the table against the player files, so a player that learns a kind changes the table in the same change. Never promise an engine in a text without asking it.
- The `.d.ts` files beside the web and Phaser players are written here, and `apps/daemon/tests/motion/motion-install-types.test.ts` checks them against the players' exports; update them when a new player changes its API.
- Installing puts the `.pxmo` and the player for the game's engine into the game (with the declarations when the game is TypeScript) and leaves a player that was changed by hand alone.
