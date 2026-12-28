import type { GameWorkerRole } from '../api/game-project.js';
import { PRODUCT_CLI_NAME } from '../product.js';
import { renderGameWaitingBlock } from './game-workers.js';
import { LEAN_CHECKER_PLAY } from './lean-game.js';
import {
  GAME_HOST_CLI_RULE,
  gameIsIsometric,
  renderEngineProfileBlock,
  renderGameArtStyleBlock,
  renderGameRecipesBlock,
  renderGameVerificationBlock,
  renderImageLookBlock,
  type GameProjectPromptInput,
} from './openpixo-game.js';

/**
 * What a worker reads first. Each runtime gives its sub-agents other instructions, and none
 * passes on OpenPixo's, so the worker fetches them itself with `game worker <role>`. That keeps
 * them out of the main agent's conversation, where a brief quoting them would stay for good.
 */
export function renderGameWorkerGuide(role: GameWorkerRole, input: GameProjectPromptInput): string {
  const folder = `The game's folder is ${input.baseDir ? JSON.stringify(input.baseDir) : 'your working directory'}.`;
  const shared = [
    '- Do the job in your brief and nothing else. Start no agents of your own.',
    '- Never change the plan or the project notes, never ask the user anything, and never approve or raise a limit. You have no contact with the user: your last message goes to the main agent.',
  ];
  const parts = role === 'art' ? [
    ['# Art worker', '', `You make picture and sound files for a game while the main agent writes its code in the same folder. ${folder}`, '',
      ...shared,
      '- Make exactly the files your brief lists, at its paths and sizes. The user has approved that list and its cost, so skip the rules below about asking first. Make nothing beyond it.',
      '- Change no code, scene or settings. The main agent wires the files in, so skip "Wire it in" below.',
      ...(gameIsIsometric(input) ? [`- Buildings, walls and props of the isometric world are painted over a grey guide with \`${PRODUCT_CLI_NAME} asset iso layout\` and \`cut\`, and a place's ground over the guide of \`${PRODUCT_CLI_NAME} game map <name> --ground\`. Do it that way also when the brief asks for a sheet of them, and say so in the report: drawn on a plain sheet, no two stand on the same ground. The guide is \`references/isometric-kit.md\` of the \`game-art-set\` skill, and the map files (\`maps/\`) hold each piece's size and parts.`] : []),
      '- Read the skill files your brief names, then order every picture that does not depend on another, and wait for them together.',
      '- Look at each finished picture once, beside the style reference. Make one again only when it is plainly wrong (another subject, cut off, a background where none belongs), and at most once.',
      '- When an order is refused for lack of credits, budget or approval, order nothing more and report it.',
      '- End with a short report: one line per file with its path, its real size and anything the main agent must know (frame count, a flaw you left in), then what is missing and why. No other text.',
    ].join('\n'),
    GAME_HOST_CLI_RULE,
    renderGameWaitingBlock(input.waitNote),
    renderGameArtStyleBlock(input.artStyle, true),
    input.imageLook ? renderImageLookBlock() : '',
    input.mediaContractBlock?.trim() ?? '',
    renderGameRecipesBlock(input.recipes),
  ] : [
    ['# Checker', '', `You play a frozen copy of a game and report what is wrong with it. The main agent goes on changing the game itself. ${folder}`, '',
      ...shared,
      '- Your brief names the copy by its id and its folder. Add `--frozen <id>` to every `game verify` and `game playtest`. A check without it plays the half-changed game and is worthless.',
      '- Change nothing in the game\'s folder. Read the code in the copy, and give scripts on stdin (`--script -`). A `--player` file goes into the copy.',
      ...(input.lean ? LEAN_CHECKER_PLAY : ['- First play what the brief says the stage promises, with the game\'s own controls: the way it should go, then a loss, then what a careless player does. Then look at the screens.']),
      '- Report only what you saw happen in a run or a picture. Something you only suspect from the code goes under "not checked".',
      input.lean ? '- Fix nothing.' : '- Fix nothing. Stop after about ten minutes, or sooner when the brief is covered.',
      '- End with a short report: at most eight problems, worst first, each in one or two lines with what you did, what happened, what should have happened, and the state value, picture path or file and line that shows it. Then one line on what worked and one on what you did not check. No other text.',
    ].join('\n'),
    GAME_HOST_CLI_RULE,
    renderGameWaitingBlock(input.waitNote),
    renderEngineProfileBlock(input.engineProfile),
    input.imageLook ? renderImageLookBlock() : '',
    renderGameVerificationBlock(),
  ];
  return parts.filter(Boolean).join('\n\n');
}
