import type { GameWorkerRole } from '../api/game-project.js';
import { canWalkGame } from '../api/game-walk.js';
import { PRODUCT_CLI_NAME } from '../product.js';
import { renderGameWaitingBlock } from './game-workers.js';
import { LEAN_CHECKER_PLAY } from './lean-game.js';
import {
  GAME_HOST_CLI_RULE,
  gameIs3d,
  gameIsIsometric,
  gameIsSideView,
  renderEngineProfileBlock,
  renderGameArtStyleBlock,
  renderGameRecipesBlock,
  renderGameVerificationBlock,
  renderImageLookBlock,
  type GameProjectPromptInput,
} from './openpixo-game.js';

/**
 * Test round of 2026-12-29, 16 games: with 20 pictures open an art worker's steps took 84 seconds instead of
 * 19, with 40 over two minutes, because its agent sends every opened picture again. One worker also ordered
 * its 25 pictures five at a time and waited for each group.
 */
const ART_WORKER_PICTURES = [
  '- Read the skill files your brief names and write all the prompts. Then order every picture that does not depend on another at once, not group by group: they are painted side by side. What depends on a design follows as soon as that design is there. Where a file says to make a thing another way than your brief does, go by the file and say so in your report.',
  '- Judge the finished pictures on the `overview` that `media wait` ends with, beside the picture your brief takes them from, or the style reference. It shows a sheet by its cut pieces, with the bad ones marked. Open a full-size file only for a doubt the overview leaves: every picture you open is sent again with each of your later steps, and after some twenty of them a step takes minutes.',
  '- Make a picture again only when it is wrong (not the thing that stands there in the picture, cut off, a background where none belongs), and at most once.',
];

/** What a checker's playing alone does not show: 堕天 passed every check, and its owner saw eight faults in three minutes (2026-12-29). */
const checkerWatch = (reviewSkillPath: string | undefined, walks: boolean) => (walks
  ? '- Run `game playtest --walk` in every place the hero gets to, after a script that brings it there, and open `playtest.walk.image`. A painted table it or anybody else walks through, a stop in the open and a hit from something that never touched it are problems to report, whatever the game\'s own state says.\n- Play a round with `--fast`, with a player that aims by what is on the screen (`seen`), and one with `--player masher`. Its `notes` say where the player saw one thing and the game counted another: look at each of them yourself. A round that somebody who never looks can win is a problem too.\n' : '')
  + '- Then watch it move, because a still and a win count hide what a player notices first.'
  + (reviewSkillPath ? ` Read \`${reviewSkillPath}\` and go by it.` : '')
  + ' Take a `burst` in a playtest of the busiest moment, of what the player does most, and of their character close to others and to what stands in its way. Does what you see always match what happens, can you always find the character, and does anything get between the player and the play?';

/**
 * What a worker reads first. Each runtime gives its sub-agents other instructions, and none
 * passes on OpenPixo's, so the worker fetches them itself with `game worker <role>`. That keeps
 * them out of the main agent's conversation, where a brief quoting them would stay for good.
 */
export function renderGameWorkerGuide(role: GameWorkerRole, input: GameProjectPromptInput & {
  /** The `game-feel-review` skill as this run can open it: a worker does not see the run's list of skills. */
  reviewSkillPath?: string | undefined;
}): string {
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
      ...(gameIsIsometric(input) ? [`- Buildings, walls and props of the isometric world are painted over a grey guide with \`${PRODUCT_CLI_NAME} asset iso layout\` and \`cut\`, and a place's ground over the guide of \`${PRODUCT_CLI_NAME} game map <name> --ground\`. Do it that way also when the brief asks for a sheet of them: drawn on a plain sheet, no two stand on the same ground. The guide is \`references/isometric-kit.md\` of the \`game-art-set\` skill, and the map files (\`maps/\`) hold each piece's size and parts.`] : []),
      ...(gameIsSideView(input) ? [`- The ground and ledges of a side-view place are one sheet, painted over the guide of \`${PRODUCT_CLI_NAME} game map <name> --ground\` into the file it names. Do it that way also when the brief asks for ground tiles or platforms: drawn one by one, they do not go on into each other. The prompt for it is in \`references/side-view-map.md\` of the \`game-art-set\` skill.`] : []),
      ...ART_WORKER_PICTURES,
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
      checkerWatch(input.reviewSkillPath, canWalkGame(input.engineProfile?.engine ?? 'unknown') && !gameIs3d(input)),
      '- Report only what you saw happen in a run or a picture. Something you only suspect from the code goes under "not checked".',
      input.lean ? '- Fix nothing.' : '- Fix nothing. Stop after about ten minutes, or sooner when the brief is covered.',
      '- End with a short report: at most eight problems, worst first, each in one or two lines with what you did, what happened, what should have happened, and the state value, picture path or file and line that shows it. Then a line for each screen that has a picture, the biggest gap first: what the user, with the picture beside the game, would miss or find plainer, or that nothing is missing. Then one line on what worked and one on what you did not check. No other text.',
    ].join('\n'),
    GAME_HOST_CLI_RULE,
    renderGameWaitingBlock(input.waitNote),
    renderEngineProfileBlock(input.engineProfile),
    input.imageLook ? renderImageLookBlock() : '',
    renderGameVerificationBlock(),
  ];
  return parts.filter(Boolean).join('\n\n');
}
