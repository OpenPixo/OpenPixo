/** What agents are told about building a screen from its picture. The guide itself is `picture-parts.md` of the `game-key-image` skill. */

const VISUAL_REVIEW = 'Start directly on the playable screen during its review. Keep the screen probe connected after replacing starter scenes. Capture one comparison using game verify --steps run --screenshot --compare <target> --json. '
  + 'A passing command proves neither visual fidelity nor user approval. If components are missing, the target differs or review is unavailable, stay on this screen and report the gap. Show the comparison and ask for visual acceptance before offering the next stage. '
  + 'After the accepted first screen comes the one that follows it in play, then the rest.';

/** For the plan: the edits a cut takes are art like any other, and the user should see them coming. */
export const GAME_PICTURE_PLAN_ART = 'In a 2D Phaser or Godot game every screen with a picture is then cut into the parts the game is built from, which takes 5 to 14 picture edits, and each later moment of it that matters (won, lost, paused, a shop over it) takes one edit for its picture and 4 to 8 to cut it: count those too, in the stage that builds them.';

/** For planning's art step: a picture the user wants the game to look like leaves no look to choose. */
export const GAME_PICTURE_IS_THE_LOOK = '   This comes before every rule on style samples: when the user gave a picture of a screen of this game and wants the game to look like it, that picture is the look. Make no samples, plan none for stage 1, offer no other looks and do not ask for one. Say in a sentence that the game takes its look from the picture, name its path as the style reference and the gameplay target, and settle only what the picture leaves open, such as how things move or the screens it does not show.';

/** For planning: a picture was made to be looked at. What it covers, leaves out or cannot do shows only once it is played (owner, 2026-12-31). */
export const GAME_PICTURE_IN_PLAY = '   A picture shows one moment, and not always one that can be played. Look at each picture of a screen the user gave as that screen in play. What moves there, and what does it then cover or hide behind? What is too small to read or to hit? Which numbers, choices and states does play need that it has no room for? What can\'t happen as it is painted? Where it would play badly, decide what changes and keep its look. The plan says so above the notes, one line for each change with its reason, so that the user can object. Everything else stays as painted, and when nothing has to change, say nothing.';

/** For a building turn whose plan was approved without samples. */
export const GAME_PICTURE_STYLE_REFERENCE = 'When the look is a picture the user gave, make no samples: record that picture as the reference and go on with the stage.';

/** For a building turn. `flat` is false for a 3D game, which has no use for cut parts. */
export function renderGamePictureBuildRules(cli: string, flat: boolean): string[] {
  const layers = 'break the target into layers first (拆图, the `game-key-image` screen breakdown), list each thing that stands in it and each line its panels say, with places, sizes and states, and lay out real pieces before writing more scenes. Each look in the target gets its own piece.';
  if (!flat) return [`- After scaffolding and before a screen's code, ${layers}`, `- ${VISUAL_REVIEW}`];
  return [
    `- A screen with a picture is built from that picture, never repainted to resemble it. In a 2D Phaser or Godot game, after scaffolding and before scene code, read the \`game-key-image\` skill's \`references/picture-parts.md\`, list what is in the picture in \`art/picture/<screen>.json\` and run \`${cli} game picture <screen>\` (拆图). `
      + 'It cuts the picture into parts, puts them into the game with what shows them: in Phaser a player for your scene and the entry of the screen in src/visuals.json, in Godot a scene that opens as the picture. Start from that, so that the game opens as the picture, then make it better in motion. Make other art only for what no picture shows. '
      + `In other engines ${layers}`,
    '- Before you build a later moment of a screen (won, lost, paused, a reward or shop over it), make its picture as an edit of that screen\'s own picture, in the same materials, and take it apart the same way. A panel drawn in code beside painted art is a fault.',
    // r1, 2026-12-30: three games laid their fields over a finished painting by eye. Figures stood beside their tiles, tables could be walked through, and one map file was never loaded.
    `- When a picture the game shows already has its floor, board or road in it, figures stand and walk on what is painted there: \`${cli} game map <name> --over <picture>\` finds the painted tiles or road, and the game reads its file. "Painted already" in \`references/isometric-map.md\` of the \`game-art-set\` skill has the steps.`,
    `- A Phaser screen without a picture follows the starter's VISUALS.md with src/visual-kit.ts. ${VISUAL_REVIEW}`,
  ];
}
