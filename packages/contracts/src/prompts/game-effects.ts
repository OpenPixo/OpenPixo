/**
 * The line that names the layered effects (docs/game-effects.md). Agents drew a blow as one strip of frames
 * or as circles in code (2027-01-01): the flash came after the hit, nothing flew and nothing stayed behind.
 * How it is done is in the skill and in the command.
 */
export function renderGameEffectRule(cli: string, lean: boolean): string {
  return '- What strikes, bursts, flies, burns or glows has the force its moment deserves and comes from this game\'s world. '
    + `\`${cli} game effect\` stacks it, short or lasting, in 2D and 3D from layers of particles and shaders, also your own: read the \`game-effects\` skill before you make or change an effect.`
    + (lean ? '' : ' It works in Phaser, three.js, Godot and on a plain canvas. Draw the effect over a picture of the game and look at it before you wire it in, then film it in the running game with a `burst` and compare it with what was there before.');
}
