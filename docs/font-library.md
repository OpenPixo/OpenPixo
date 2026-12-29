# Font library

A game has to ship the fonts it draws with. Fonts installed on the author's computer may
not be shipped (Microsoft YaHei, SimHei) and can be missing on the player's. OpenPixo's
website serves about fifty free fonts, a third of them Chinese, and `pixo font` puts one
into a game together with its licence.

Owner decision (2026-12-29): served from the site, like the [sound library](sound-library.md),
and not shipped with the app. Before that, builds stopped on an approval card that showed
a raw download command. The user could not judge it, and refusing it ended the turn. The
daemon now downloads the files, so the agent runs one `pixo` command and nobody is asked.

## Where the list comes from

- `POST <cloud>/functions/v1/font-library` with the user's session answers
  `FontLibraryCloudCatalog` ([contracts](../packages/contracts/src/api/font-library.ts)):
  a `version`, an https `baseUrl`, the `fonts` and their `styles` with English and
  Chinese labels.
- Each font is `${baseUrl}assets/fonts/<id>.ttf` or `.otf`, with its licence at
  `assets/fonts/<id>-LICENSE.txt`. The entry carries the SHA-256 of both files.
- [`font-library/wire.ts`](../apps/daemon/src/font-library/wire.ts) rebuilds the answer
  field by field. It drops a font without a licence file, under another licence than the
  SIL Open Font License 1.1, or stored anywhere else.

The daemon keeps the last list in a `font-library` folder under the daemon data root (see
the [data directory contract](daemon-data-directory.md)) and refreshes it as the sound
library does. Both use the same code in `apps/daemon/src/free-library/`: the kept list, the
downloads, the engine folders and the record file.

## Surfaces

| Surface | Where |
| --- | --- |
| Contracts | `packages/contracts/src/api/font-library.ts` |
| Daemon | `apps/daemon/src/font-library/`: `service.ts` searches and adds, `routes.ts` serves `GET /api/font-library` and `POST /api/font-library/add` |
| CLI | `pixo font search [words] [--style] [--language zh\|en] [--json]`, `pixo font add <id or style>... [--text \| --text-file <path\|->] [--project] [--folder] [--json]` |
| Agents | One line in the lean and the detailed prompt (`renderGameFontRule`) and [`references/fonts.md`](../skills/game-ui-hud/references/fonts.md) of the `game-ui-hud` skill |
| Web | None yet. A user asks for a font in the chat, and a font only shows in a game once the agent has wired it into the theme or the scene. A picker can use the same two endpoints. |

A font's `language` is `zh` (Simplified Chinese and Latin letters) or `en` (Latin letters
only). A style (`brush`, `sans`, …) stands for its first font that suits the text: a `zh`
font when the text has Chinese, an `en` one when it has none and the style has one. A
style with English fonts only refuses Chinese text and names the styles that have Chinese.
An id is added as named. An unknown name is refused with the list of every font, so an
agent does not have to search first.

`--text` or `--text-file` names what the font will draw. The answer's `missing` lists the
characters it has no glyph for, read from the file's `cmap` table
([`characters.ts`](../apps/daemon/src/font-library/characters.ts)). The font is added
either way. A font already in the game is left alone, and its characters are checked again.

An agent adds to its own game with its run token, once the plan is approved. The user needs
the game's `writeFiles` permission, like any file write. Adding never spends anything.
Signed out is a notice, not an error, with the same three notices as the sound library.

## Files in the game

| Engine | Folder without `--folder` |
| --- | --- |
| Phaser, three.js, plain web | `public/assets/fonts` |
| Godot | `ui/fonts` |
| Unity | `Assets/Fonts` |
| Unreal | `Content/Fonts` |
| RPG Maker | `fonts` |
| Cocos Creator, Bevy, unknown | `assets/fonts` |

The font is `<id>.ttf` or `<id>.otf`, its licence `<id>-LICENSE.txt`. Both are downloaded
and checked against their SHA-256 before anything is written, and the licence is written
first, so a game never holds a font without it. `font-library.json` records the id,
family, licence, source address and date.

A failed download is tried again and reported as in the
[sound library](sound-library.md#files-in-the-game).

## Licence

Every font is under the SIL Open Font License 1.1. It may go into a free or sold game as
long as its copyright and licence go with it, and may not be sold by itself.
`FONT_LIBRARY_LICENSE_NOTE` says so in the CLI and the API answer.

Most Chinese fonts are trimmed to the characters games in Simplified Chinese use: GB2312
and the official list of 8,105 common characters, with Latin letters, kana and punctuation
as far as the font has them. Traditional Chinese is not covered. Under the licence trimming
makes a modified version, which may not carry a name the licence reserves. The website's
build script refuses to trim such a font, and it is served as its maker published it. Never
add a font whose licence was not read at its maker's own source.

## Checks

```powershell
pnpm --filter @openpixo/daemon exec vitest run tests/font-library tests/sound-library
pnpm --filter @openpixo/contracts exec vitest run tests/font-library-prompt.test.ts tests/lean-game-prompt.test.ts
```

`tests/font-library/agent-path.test.ts` runs the agent's own command against the real route
and checks that the font and licence arrive without asking the user for anything.
