---
en_name: Fonts for titles, menus and text
zh_name: 标题、菜单与正文字体
---

# Fonts for titles, menus and text

Part of the game-ui-hud skill. The game's pictures decide what the lettering looks like. This file says where a font comes from, how each engine loads it and how to see that no character is missing.

A game ships every font it draws with. Text in a font that is only installed on this computer looks right here and turns into boxes or another font on the player's, and Windows' own fonts (Microsoft YaHei, SimHei) may not be shipped at all.

## Get one

```sh
pixo font search                                         # every font on one line: id, style, language, weight, size
pixo font search --language en --style pixel --json      # the English pixel fonts
pixo font add brush --text "山海" --json                  # a style and the words: a Chinese brush font
pixo font add horror --text "DEAD WOODS" --json          # an English horror font
pixo font add noto-sans-sc-regular --text-file i18n/strings.csv --json
```

- `language` is `zh` for fonts that draw Simplified Chinese and Latin letters, and `en` for Latin letters only. With a style, the text chooses: any Chinese in it takes a `zh` font, none takes an `en` one, which is far smaller. Name an id to choose yourself.
- All are under the SIL Open Font License. They cost nothing and nobody has to approve them. They need the user signed in to OpenPixo.
- `add` puts the font, its licence and `font-library.json` in the engine's usual folder (`public/assets/fonts/`, `ui/fonts/` in Godot, `Assets/Fonts/` in Unity) unless `--folder` names another.
- `missing` lists the characters of `--text` or `--text-file` the font cannot draw. Give it all the text the font will show. For a title font with a gap, try another of the style, or paint that title as art. Check again when the text changes: the font already there is kept and only checked.
- Traditional Chinese is not covered. Most title fonts, Chinese and English, lack arrows and stars, and several Chinese ones lack `·` and accented letters: draw those as icons, or in the body font.
- `body: false` means titles only. Pair such a font with a body font (`sans`, `rounded`, `serif`, `kai`), and use two families at most. An English title font beside a Chinese body font is fine when the title is in English. `pixelSize` is the size a pixel font is drawn for: use whole multiples of it.
- `"notice": "signed-out"` means nothing was added. Tell the user once that signing in gives the game free fonts, and go on with the font the game has. Do not download one with `curl` or PowerShell: that stops the turn until the user approves a command they cannot judge.

| The game | Styles to try |
| --- | --- |
| Wuxia, ink, history | `brush`, `script`, `kai`, `elegant` |
| Cosy, casual, children | `rounded`, `cartoon`, `hand` |
| Action, sport, esports | `poster`, `heavy` |
| Retro, pixel art | `pixel` |
| Medieval, dark fantasy | `fantasy` in English, `noto-serif-sc-black` or `brush` in Chinese |
| Sci-fi, cyberpunk | `scifi`, `mono` in English, `poster` in Chinese |
| Horror | `horror` in English, `script` or `brush` in Chinese |

These are starting points. The game's own pictures decide. `liu-jian-mao-cao` is grass script that many players cannot read: decoration only. `lxgw-wenkai-lite-regular` is 14 MB, which a web game loads before its first text.

A logo or a title with worn metal, light or brush texture is a picture, not a font. Paint it, and use the font for what changes.

## As bold as in the picture

Painted lettering is mostly bolder than a font, and most styles here come in one weight. Lay a line of the game beside the same line of the picture. When the picture's strokes are thicker, keep the style and thicken the font: a thin `kai` becomes the strong regular script of a painted title.

- **Godot:** a `FontVariation` with the font as `base_font` and `variation_embolden` between 0.5 and 0.9, used like any font, also as the theme's `default_font`. Above 1 the small gaps in Chinese characters close.
- **Phaser and canvas:** a stroke in the letters' own colour, about 4 to 6% of their size (`stroke: '#f6ead0', strokeThickness: 2` at 48 px). A dark rim then comes from the text's shadow.

## Load it

**Phaser 3.87 and newer.** The key becomes the family name:

```ts
// preload()
this.load.font('Title', 'assets/fonts/ma-shan-zheng.ttf', 'truetype'); // 'opentype' for .otf
// create()
this.add.text(640, 160, '山海', { fontFamily: 'Title', fontSize: '96px' });
```

An older Phaser, Three.js or a plain canvas waits for the font before the first text is drawn:

```ts
const face = new FontFace('Title', 'url(assets/fonts/ma-shan-zheng.ttf)');
document.fonts.add(await face.load());
```

**Godot 4.** Name it in the project's theme, so that every Control uses it. In `ui/theme.tres` the `ext_resource` line comes before the first `sub_resource`:

```
[ext_resource type="FontFile" path="res://ui/fonts/noto-sans-sc-regular.ttf" id="body_font"]

[resource]
default_font = ExtResource("body_font")
```

- The first import after that prints `No loader found for resource` for the font and fails the theme, because Godot reads the theme before it has imported the font. The next import is clean, and `pixo game verify` runs it by itself. It is no reason to move the font out of the theme.
- A title font goes on its own labels as a theme type variation or a `LabelSettings`.
- Godot fills gaps from this computer's fonts, which hides a missing character. Set `allow_system_fallback=false` in the font's `.import` file and import again: what is missing then shows as a box.
- A pixel font needs `antialiasing=0`, `hinting=0` and `subpixel_positioning=0` in its `.import` file.

**Unity.** Create a TextMeshPro font asset from the file with Dynamic atlas population and Include Font Data on, and put it in the fallback list of the project's other font assets.

**RPG Maker MZ.** Set the file name as the main font in `System.json` (`advanced.mainFontFilename`).

## Ship the licence

The licence lets the game be sold with the font as long as the licence text goes along.

- A web build copies `public/` as it is, licence included.
- Godot leaves `.txt` files out of an export. Add `ui/fonts/*-LICENSE.txt` to `include_filter` of each preset in `export_presets.cfg`.
- In other engines put the file beside the built game.
- Name the font and "SIL Open Font License 1.1" on the credits screen when the game has one.

## Check it

Look at a frame of every screen that has text: the right font, no boxes, no letter in a second style. Test the longest line and the smallest size. In a browser `document.fonts.check('24px Title', '山海')` is `true` once the font is loaded.
