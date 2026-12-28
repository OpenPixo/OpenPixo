/**
 * The one line that names the free font library (docs/font-library.md), in the lean and the detailed
 * prompt alike. Three builds in a row (F12 and D16, 2026-12-28 and 29) stopped on an approval card with
 * a raw download command, because a Chinese game needs a font and nothing here had one to offer. How a
 * font is loaded is in the skill. Stable text: whether the user is signed in changes between turns, so
 * the command reports it and this never states it.
 */
export function renderGameFontRule(cli: string): string {
  return `- A game ships the fonts it draws with. A font installed on this computer may not go into a game and can be missing on the player's. \`${cli} font add <style> --text "<the words it draws>" --json\` puts a free font with its licence into the game and names the characters it lacks. The words decide between a Chinese font (Simplified) and an English one. The user is not asked. Styles: sans, heavy, rounded, serif, kai, elegant, brush, script, hand, cartoon, poster, pixel, and in English only mono, fantasy, scifi, horror, western, military. \`font search\` lists every font. Do not download a font with a command of your own: that stops the turn until the user approves it. When none fits or the library cannot be used, go on with the font the game has. How to load one: \`references/fonts.md\` of the \`game-ui-hud\` skill.`;
}
