# Sound library

OpenPixo's website offers a free library of music tracks and sound effects on its
Audio page. The app lets a user and an agent search that library and add files to a
game. Downloads are free but need a signed-in OpenPixo account, as on the site.

## Where the list comes from

Owner decision (2026-12-17): the app reads the list from an OpenPixo Cloud function,
`audio-library`, not from a copy shipped with the app or a file on the site.

- `POST <cloud>/functions/v1/audio-library` with the user's session answers
  `SoundLibraryCloudCatalog` ([contracts](../packages/contracts/src/api/sound-library.ts)):
  a `version`, an https `baseUrl`, the `music` and `sounds` entries, and the
  `vocabulary` of filter keys with English and Chinese labels.
- Each file is `${baseUrl}${file}`, and `file` must be `assets/music/<id>.mp3` or
  `assets/sfx/<id>.mp3`. These are the website's public files. The site plays them to
  everyone and lets signed-in visitors download them.
- [`sound-library/wire.ts`](../apps/daemon/src/sound-library/wire.ts) rebuilds the answer
  field by field. It drops an entry that fails a check and refuses an answer that is
  not a library or whose `baseUrl` is not https. The site keeps extra fields for its
  own page, such as the description each sound was made from and its waveform. The
  app keeps none of them.

The daemon keeps the last list in a `sound-library` folder under the daemon data
root (see the [data directory contract](daemon-data-directory.md)). It reads the list
again after six hours, or five minutes after a failed read. A signed-out user can still
search a list read earlier, but cannot add files.
The kept list, the downloads, the engine folders and the record file are shared with the
[font library](font-library.md) in `apps/daemon/src/free-library/`.

## Surfaces

| Surface | Where |
| --- | --- |
| Contracts | `packages/contracts/src/api/sound-library.ts` |
| Daemon | `apps/daemon/src/sound-library/`: `service.ts` searches and adds, `routes.ts` serves `GET /api/sound-library` and `POST /api/sound-library/add` |
| CLI | `pixo sound search [words] [--kind] [--style] [--genre] [--category] [--group] [--feel/--mood] [--min-seconds] [--max-seconds] [--loop] [--json]`, `pixo sound filters`, `pixo sound add <id>... [--project] [--folder] [--json]`, `pixo sound beats <file>... [--bpm] [--json]` |
| Web | 生成 → 音效库 (`apps/web/src/components/generate/SoundLibrary.tsx`) adds to the game picked at the top |
| Agents | The media contract's "Music and sound effects" section and the `sfx-and-music-integration` skill |

Search matches every word against the id, both titles and every filter label, so
`雨`, `rain` and `weather` all find a rain loop. A filter value the library does not
have is refused with the list of those it does. An empty answer would read as "there
is no such music". An agent may add files to its own
game. The request needs the game's `writeFiles` permission, like any file write.
Adding never spends anything.

`pixo sound beats` runs on the user's own computer and also takes the user's own tracks. It writes
`<track>.beats.json` with the second of every beat, followed through the whole track
(`apps/daemon/src/assets/beats.ts`), how strongly each beat is struck and how loud the music is there. An even count from the tempo is up to a fifth of a second
wrong in tracks whose beat wanders. The tempo comes from `sound-library.json`, or `--bpm`.
Without either it is a guess that can be half or double.

A signed-out state is a notice, not an error. Search and add answer with
`notice: "signed-out"` and a message, and nothing is downloaded. The web shows a
sign-in line, and the CLI prints the message and exits 0. The other notices are
`not-configured` (a build without OpenPixo Cloud) and `unavailable` (the cloud did
not answer and no list is kept).

## Files in the game

Without `--folder`, each kind goes to the engine's usual folder
([`folders.ts`](../apps/daemon/src/sound-library/folders.ts)):

| Engine | Music | Sound effects |
| --- | --- | --- |
| Phaser, three.js, plain web | `public/assets/audio/music` | `public/assets/audio/sfx` |
| Godot | `audio/music` | `audio/sfx` |
| Unity | `Assets/Audio/Music` | `Assets/Audio/SFX` |
| Unreal | `Content/Audio/Music` | `Content/Audio/SFX` |
| RPG Maker | `audio/bgm` | `audio/se` |
| Cocos Creator, Bevy, unknown | `assets/audio/music` | `assets/audio/sfx` |

An engine in a subfolder of the project gets the same folder inside it. A named folder
must be inside the game and outside build output and engine caches. The file is
`<id>.mp3`. A file already there is left alone and reported as `alreadyPresent`.
Every file is checked as MP3 before it is written.

A download that fails for a passing reason (no answer, a busy server) is tried twice
more, after one second and after four. A sound that still does not arrive is listed in
`failed`, and the others are added. The CLI then prints the command that asks for only
the missing ones and exits 1. When nothing arrives, the request fails and the game is
left as it was.

Each folder gets a `sound-library.json` (`SoundLibraryRecord`). It lists each file's
id, kind, titles, file name, the address it came from and when it was added.

## Usage terms

The site's terms cover Workshop packs and moving characters. They do not say whether
library files may be used in commercial games. Until the owner publishes terms, the
app promises nothing. The record, the picker and `pixo sound add` carry
`SOUND_LIBRARY_TERMS_NOTE`, which says no terms are published yet and links the
terms page. The prompt tells agents not to state terms. Change that note and the
prompt together when the terms are published.

## Privacy

How the library was made is recorded in the website's own repository and stays there.
Keep any tool or provider names out of the cloud answer, UI, CLI, prompts and records,
as for [hosted media](hosted-media-and-art-budget.md).

## Checks

```powershell
pnpm --filter @openpixo/daemon exec vitest run tests/sound-library
pnpm --filter @openpixo/contracts exec vitest run tests/sound-library-prompt.test.ts
pnpm --filter @openpixo/web exec vitest run tests/components/generate/sound-library.test.tsx
```
