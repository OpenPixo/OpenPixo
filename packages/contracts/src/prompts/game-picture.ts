/** What agents are told about building a screen from its picture. The guide itself is `picture-parts.md` of the `game-key-image` skill. */

const VISUAL_REVIEW = 'Start directly on the playable screen during its review. Keep the screen probe connected after replacing starter scenes. Capture one comparison using game verify --steps run --screenshot --compare <target> --json. '
  + 'A passing command proves neither visual fidelity nor user approval. If components are missing, the target differs or review is unavailable, stay on this screen and report the gap. Show the comparison and ask for visual acceptance before offering the next stage. '
  + 'For a deckbuilder, follow the accepted first combat with a reward screen, then a branching map, then the other systems.';

/** For the plan: the edits a cut takes are art like any other, and the user should see them coming. */
export const GAME_PICTURE_PLAN_ART = 'In a 2D Phaser game every screen with a picture is then cut into the parts the game is built from, which takes 5 to 14 picture edits, and each later moment of it that matters (won, lost, paused, a shop over it) takes one edit for its picture and 4 to 8 to cut it: count those too, in the stage that builds them.';

/** For a building turn. `flat` is false for a 3D game, which has no use for cut parts. */
export function renderGamePictureBuildRules(cli: string, flat: boolean): string[] {
  const layers = 'break the target into layers first (拆图, the `game-key-image` screen breakdown), list its pieces, their places, sizes and states, and lay out real pieces before writing more scenes. Each look in the target gets its own piece.';
  if (!flat) return [`- After scaffolding and before a screen's code, ${layers}`, `- ${VISUAL_REVIEW}`];
  return [
    `- A screen with a picture is built from that picture, never repainted to resemble it. In a 2D Phaser game, after scaffolding and before scene code, read the \`game-key-image\` skill's \`references/picture-parts.md\`, list what is in the picture in \`art/picture/<screen>.json\` and run \`${cli} game picture <screen>\` (拆图). `
      + 'It cuts the picture into parts, puts them and their player into the game and enters the screen in src/visuals.json. Build the scene with that player so that the game opens as the picture, then make it better in motion. Make other art only for what no picture shows. '
      + `In other engines ${layers}`,
    '- Before you build a later moment of a screen (won, lost, paused, a reward or shop over it), make its picture as an edit of that screen\'s own picture, in the same materials, and take it apart the same way. A panel drawn in code beside painted art is a fault.',
    `- A Phaser screen without a picture follows the starter's VISUALS.md with src/visual-kit.ts. ${VISUAL_REVIEW}`,
  ];
}
