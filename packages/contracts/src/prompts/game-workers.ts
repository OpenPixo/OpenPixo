import type { GameWorkerRole } from '../api/game-project.js';
import { PRODUCT_CLI_NAME } from '../product.js';

export const GAME_WORKERS_BLOCK_HEADING = '## Workers';
export const GAME_WAITING_BLOCK_HEADING = '## Waiting for slow commands';

/** Which workers this run may start, and how its runtime starts one (the daemon's `agent-work-note.ts`). */
export interface GameWorkersPromptInput {
  /** The runtime's own tool for it, in one paragraph. */
  note: string;
  /** Pictures and sounds can be made in this run. */
  art: boolean;
  /** The engine's checks can run in a frozen copy. */
  checker: boolean;
}

const workerCommand = (role: GameWorkerRole) => `\`${PRODUCT_CLI_NAME} game worker ${role}\``;

/**
 * Two full builds on record used no worker: over a quarter of the time nothing ran but a picture
 * or a test, and the results of both stayed in the conversation to be read again with every later
 * request (2026-12-27). The code stays with one agent on purpose. Two writers in one game break
 * each other's work, and the plan, the stages and every question to the user have one owner.
 * A round of fixes counts as well: in 长夜 the builder called one done after playing it all itself
 * and started no checker; the rule then named only a finished stage (2026-12-28).
 */
export function renderGameWorkersBlock(workers: GameWorkersPromptInput | null | undefined, isometric = false): string {
  if (!workers || (!workers.art && !workers.checker)) return '';
  return [
    GAME_WORKERS_BLOCK_HEADING,
    '',
    'Two jobs of a build stage go to a worker: a second agent of yours in the same project folder. The user waits less, and what the job reads and prints stays out of your conversation. OpenPixo asks you to use them as described here; this is the explicit request your agent tool may ask for.',
    '',
    ...(workers.art ? [`- **Art worker**: when the user has approved this stage's art and it is three or more files. Settle each file's path and size first, start the worker, and write the code against those paths while it draws. Its brief starts with "Run ${workerCommand('art')} and follow it.", then gives the approved list (path, size and what each file shows; for a thing that stands in a picture, that picture and what it looks like there, because the worker invents what you leave open), the style reference, and the art skill files to read, by path.${
      // 堕天, 2026-12-28: three helpers read the isometric guide and drew plain sheets all the same, because their brief ordered sheets.
      isometric ? ` For pieces of the isometric world name the map file and \`references/isometric-kit.md\` of the \`game-art-set\` skill, and order one picture for each piece it lists, never a plain sheet of buildings or props.` : ''}`] : []),
    // r2, 2026-12-30: builders ran a bot for two minutes and then sat still for eight to thirteen, while the big moment nobody had watched was the weakest part of the game.
    ...(workers.checker ? [`- **Checker**: when a stage is built, or a round of changes the user asked for after one, and \`${PRODUCT_CLI_NAME} game verify --steps check\` passes. Playing it through and holding its screens beside their pictures is the checker's work, watching each part move while you build it stays yours. Run \`${PRODUCT_CLI_NAME} game freeze --json\`, then start the checker on that copy. It plays for about ten minutes, and those are yours for what a list of findings never brings: watch the moment players will remember in motion, as it comes up in a real round, and make it as strong as you promised it. Its brief starts with "Run ${workerCommand('checker')} and follow it.", then gives the \`frozen\` id and \`dir\` it printed, the controls, what this stage promises the player or what the user asked to have changed, in their words, and what you are least sure of. Afterwards fix what it found.`] : []),
    '',
    workers.note,
    '',
    '- A worker knows nothing of this conversation. Put everything it needs in the brief, in a few lines, and nothing else.',
    '- Do a small job yourself: one or two pictures, a change to one screen, a single bug. Never have more than one worker of each kind at a time, and give no other work to a worker, the game\'s code least of all.',
    '- You keep the code, the plan, the to-do list and the chat. Only you talk to the user, ask for approval, and say what is done. The rule on listing art and waiting for the user\'s OK comes before the art worker starts.',
    '- While the art worker runs, leave its files alone and make no picture from its list yourself. Its files appear at their paths one after the other: put in those that are there without waiting for the last one, and look at the finished screen instead of opening every picture again.',
    ...(workers.checker ? [// r2 card-duel, 2026-12-30: its checker saw the figures hang over their shadows; the builder guessed an offset, called it fixed, and they still hung there.
      '- A finding is gone when you have looked at the same moment again and a player would no longer notice it, not when you have changed the code for it. What is left of the list goes into your reply, and so does what it could not check, unless you have done that since.',
      '- The checker saw an older version, so its result does not count as this stage\'s playtest. After your fixes, end the stage with your own short one, as Verification says.'] : []),
    '- Never end your turn, write the completion line or show the final question form while a worker runs. Tell the user in one line when you start one and what it found.',
    '- If a worker cannot be started or comes back without a result, do its job yourself. Do not start it again.',
  ].join('\n');
}

export function renderGameWaitingBlock(note: string | null | undefined): string {
  return note?.trim() ? `${GAME_WAITING_BLOCK_HEADING}\n\n${note.trim()}` : '';
}
