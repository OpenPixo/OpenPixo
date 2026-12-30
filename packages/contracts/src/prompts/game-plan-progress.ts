import { compareGamePlans, GAME_PLAN_FILE, type GamePlanChangeText, type GamePlanDifference, type GamePlanDocument, type GamePlanFileProblem, type GamePlanPictures } from '../api/game-plan-file.js';
import { approvedGameStages, gamePlanInForce, gameScreenText, gameStageLabel, type GamePlanChange, type GamePlanChangeView, type GamePlanView, type GameStageMissing, type GameStageView } from '../api/game-plan-record.js';
import { GAME_STAGE_MAX } from '../api/game-stage.js';

/** What holds for every edit of the plan. A Plan mode turn (`builds` false) gets only these: it cannot build what it writes. */
export function renderGamePlanEditRules(builds: boolean): string[] {
  return [
    '- An idea of your own is never a change. Ask first, and edit the plan only when the user says yes.',
    '- Keep each stage\'s heading with its `<!-- s2 -->` mark. Lines that start with `> OpenPixo:` and the list of changes at the end are written by the app: do not edit them, and do not write that a stage is finished or approved.',
    `- A small fix to a stage that is already finished: ${builds ? 'make it, and correct its text in the plan if that is now wrong' : 'correct its text in the plan, and the next turn that builds makes it'}. Anything bigger becomes a new stage after the current one, with a heading like the others and no mark. Do not rewrite what a finished stage was meant to be.`,
    `- A plan has at most ${GAME_STAGE_MAX} stages. A new stage, a dropped stage, or more pictures than the plan says (its \`Pictures:\` or \`图片：\` line, kept as one plain number) waits for the user's yes in the app, above the message box. A yes in chat is not enough, so do not ask there too. Say so${builds ? ', and while the note lists it as waiting, build only what was approved' : ''}.`,
  ];
}

/** The rules for the plan file, in the cached part of a building turn's prompt. */
export function renderGamePlanFileRules(): string[] {
  return [
    `The plan is the file \`${GAME_PLAN_FILE}\` in the project folder. The copy above is from the start of this conversation. The "Game plan" note sent with each turn says which stage you are on and what changed since. That note and the file win over this copy and over anything said earlier in chat.`,
    '',
    'Keeping the plan true:',
    `- When the user asks for something that makes the plan wrong, edit \`${GAME_PLAN_FILE}\` first, then build it unless it has to wait for their yes (below). Change only what they asked for and leave the rest word for word. Tell the user in a line what you changed in the plan. A question is not a request for a change: answer it and leave the plan alone.`,
    ...renderGamePlanEditRules(true),
    '- A screen that has a picture to match (a layout image, or one the user gave) has a line in the stage that builds it: `Screen target: World map = concept/screen-map.png` (`界面目标：大地图 = …`). Add the line when you make or get such a picture. When you change a screen that has one, compare it again before you call it done. The app then shows the user which screens were compared and what was found.',
    `- When a stage is built, add how it came out at the end of its section, before the completion line in your reply: a line starting \`Built:\` (\`做出来：\` in a Chinese plan), then what differs from the plan and why, and the names or numbers the next stage has to match. When nothing differs, say so.`,
    // 堕天, 2026-12-29: a town without its wall, gate, trees and carts was reported as "details simplified", and nobody was asked for the art.
    // Its first such lines then listed every difference, its own additions and later stages included, and called the stage complete while asking for the art.
    '- Below it goes a line for each of its screens with a picture, the biggest gap first: `Still missing: World map = the lighthouse, two ships` (`还缺：大地图 = …`), or `= nothing`. Say plainly what the user, with the picture beside the game, would miss or find plainer, not what you added or a later stage brings, nor that another hero, item or moment shows. The app shows these lines, and does not count a stage as built without them and the `Built:` line. Make what is missing before the completion line. Ask first for all the art that takes, with the number of pictures, also when the project notes call the art finished.',
  ];
}

export interface GamePlanProgressInput {
  /** The lean rules (`lean-game.ts`): a picture is there for the look, and a comparison holds no stage back. */
  lean?: boolean;
  view: GamePlanView;
  /** The plan as it reads now, waiting changes included. */
  document: GamePlanDocument;
  /** The copy this conversation's instructions carry. Null when they carry the plan as it reads now. */
  snapshot: GamePlanDocument | null;
  /** Screen-sized pictures in the project, when no stage names the picture of a screen. */
  loosePictures?: readonly string[];
  /** The last building turn did not end normally. */
  interrupted?: boolean;
  /** Another chat of this project is building right now. */
  anotherChatBuilds?: boolean;
  /** The file was edited outside a turn and the user has not decided about it. */
  editedOutside?: boolean;
  /** The agent's last edit left the file unreadable. */
  unreadable?: GamePlanFileProblem | null;
  /** What the user had asked for in an edit that could not be read and that they undid. */
  undoneEdit?: string | null;
  /** A turn that cannot write files: Plan mode, `/compact` or a provider without tools. `tool` can change the plan through the planning tool, `none` cannot. */
  readOnly?: 'tool' | 'none';
}

/** The most changed text one note repeats: it goes out with every turn. The rest is named, and read in the file. */
const QUOTED_MAX_CHARS = 1500;

const quoted = (text: string) => `\n"""\n${text}\n"""`;

/** A list that says when it leaves some out. */
const listed = (items: readonly string[], max: number) =>
  [...items.slice(0, max), ...(items.length > max ? [`and ${items.length - max} more`] : [])].join('; ');

/** The start of what the user wrote, on one line. */
function words(text: string, max: number): string {
  const line = text.replace(/\s+/gu, ' ').trim();
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line;
}

const asked = (change: GamePlanChange) => words(change.request?.text ?? '', 100);
/** A change by what it is about and, since a stage can have several, by the words that asked for it. */
const named = (what: string, change: GamePlanChange) => asked(change) ? `${what} ("${asked(change)}")` : what;

/** Its screens with a picture that the plan does not say anything about yet, by name. */
const unsaidScreens = (stage: GameStageView) => stage.screens.filter(screen => screen.lacks === undefined).map(screen => `"${screen.name}"`).join(', ');

/** What the plan file does not say yet about a stage that was built. */
function unsaidOf(stage: GameStageView): string {
  const screens = unsaidScreens(stage);
  return [...(stage.built ? [] : ['how it came out (the `Built:` line)']),
    ...(screens ? [`what these screens still lack beside their picture (a \`Still missing:\` line each): ${screens}`] : [])].join(', or ') || 'how it came out (the `Built:` line)';
}

const missingText = (stage: GameStageView) => stage.missing.map(item => item === 'built-note' ? `\`${GAME_PLAN_FILE}\` does not say ${unsaidOf(stage)}` : MISSING[item]).join('; ');

const MISSING: Record<Exclude<GameStageMissing, 'built-note'>, string> = {
  playtest: 'no passing playtest with input was recorded for the game as it is now',
  comparison: 'the first screen has no current comparison with its target picture',
};

const PROBLEMS: Record<GamePlanFileProblem, string> = {
  'no-stages': 'no stage headings are left in it',
  'too-many-stages': `it has more than ${GAME_STAGE_MAX} stages`,
  'too-long': 'it is too long',
  'merge-conflict': 'it holds merge conflict marks',
};

function changeSince(change: GamePlanDifference, view: GamePlanView, side: (text: GamePlanChangeText | null) => string): string {
  const number = view.stages.find(stage => stage.id === change.stageId)?.number;
  const stage = `stage ${number ? `${number}, ` : ''}"${change.title}"`;
  switch (change.kind) {
    case 'add': return `${stage} was added:${side(change.after)}`;
    case 'drop': return `${stage} was dropped. Do not build it.`;
    case 'edit': return `${stage} now reads:${side(change.after)}`;
    case 'about': return `the text before the stages now reads:${side(change.after)}`;
    case 'rest': return `the text after the stages now reads:${side(change.after)}`;
    case 'order': return `the order of the stages is now ${approvedGameStages(view).map(item => `${item.number}. ${item.title}`).join('; ')}`;
  }
}

/** Why an edit waits. The plan can give an amount in words, such as "about 10". */
function morePictures({ before, after, said }: GamePlanPictures): string {
  return `, which asks for ${after ?? (said ? `"${words(said, 100)}"` : 'more')} pictures${before === null ? '' : ` instead of ${before}`}`;
}

/** What a change is to, for one that is agreed or gone. */
function changeName(change: GamePlanChange): string {
  switch (change.kind) {
    case 'add': return `the new stage "${change.title}"`;
    case 'drop': return `dropping stage "${change.title}"`;
    case 'edit': return `the change to stage "${change.title}"`;
    case 'about': return 'the change to the text before the stages';
    case 'rest': return 'the change to the text after the stages';
    case 'order': return 'the new order of the stages';
  }
}

const samePlace = (a: GamePlanDifference, b: GamePlanDifference) =>
  a.stageId === null || b.stageId === null ? a.kind === b.kind : a.stageId === b.stageId || a.title === b.title;

/** What was agreed for a stage since a turn last worked on it: in Plan mode, in the app, or while another stage was built. The game does not have it. */
function agreedFor(view: GamePlanView, stage: GameStageView): string {
  const open = view.changes.filter(change => change.work === 'build' && change.stageId === stage.id);
  if (!open.length) return '';
  const wishes = [...new Set(open.map(asked).filter(Boolean))].map(text => `"${text}"`);
  return wishes.length ? ` Agreed for it and not built yet: ${listed(wishes, 3)}.` : ' A change agreed for it is not built yet: its text in the plan has it.';
}

/** Until the user decides, the stage is in the plan: building it and leaving it out would both be wrong. */
const askAboutDrop = (which: string) => ` The user asked to drop ${which}, so ask them to decide above the message box before you work on it.`;

/** `builds`: the turn may work on the stage. Any other is told where it stands and given no work. */
function currentStage({ view, readOnly }: GamePlanProgressInput, stage: GameStageView | undefined, builds: boolean): string {
  const approved = approvedGameStages(view), total = approved.length;
  if (!stage) {
    return builds ? `All ${total} stages are finished, so this reply needs no stage label and no completion line. Do what the user asks now. A small fix is simply made. Anything bigger becomes a new stage in \`${GAME_PLAN_FILE}\`.`
      : `All ${total} stages are finished.`;
  }
  const label = (item: GameStageView) => `\`${gameStageLabel(item, total, view.locale)}\``;
  const toDrop = (item: GameStageView) => view.changes.some(change => change.state === 'waiting' && change.kind === 'drop' && change.stageId === item.id);
  const name = `Stage ${stage.number} of ${total}, "${stage.title}"`;
  const replay = view.checkedByUser ? '' : 'replay its loop with real input, ';
  const agreed = agreedFor(view, stage);
  // The app offers the same one, also when an earlier stage was left out.
  const next = approved.find(item => item.id !== stage.id && item.state === 'todo');

  if (stage.state === 'todo') {
    return `${name}, is next and not started.` + (!builds ? '' : toDrop(stage) ? askAboutDrop('it')
      : ` Start your reply with ${label(stage)} when you build it.${approved.some(item => item.state === 'done') ? ' A fix to a finished stage takes no stage label.' : ''}`);
  }
  if (stage.state === 'ready') {
    const tried = `${name}, is built and the user is trying it.`;
    if (!builds) return readOnly ? tried + agreed : tried;
    const last = stage.number === total ? ' It is the last stage.' : approved.every(item => item === stage || item.state === 'done') ? ' All other stages are finished.' : '';
    const finishing = last && !agreed && !toDrop(stage) ? ' When the user says they are happy with it, tell them they can mark it as finished on the Plan page (计划 in the Chinese app). You cannot mark it yourself.' : '';
    const finish = `start your reply with ${label(stage)} and finish the stage again in the same turn (${replay}bring its \`Built:\`${stage.screens.length ? ' and `Still missing:` lines' : ' line'} up to date, write the completion line)`;
    return tried + (toDrop(stage) ? askAboutDrop('it') : agreed ? `${agreed} Build that first: ${finish}.` : ` If they ask for a change to it, ${finish}. Otherwise the app no longer counts it as built.`)
      + (approved.some(item => item.state === 'done') ? ` A fix to a finished stage takes no stage label${view.checkedByUser ? '' : ', and the game still has to be played after it'}.` : '')
      + (!next ? last + finishing : toDrop(next) ? askAboutDrop(`the next stage, "${next.title}"`)
        : agreed ? ` Only then comes the next stage, ${label(next)}.` : ` If they say to go on, build the next stage and start with ${label(next)}.`);
  }
  const missing = stage.missing.length ? ` You called it complete, but the app does not count it yet: ${missingText(stage)}.` : '';
  if (!builds) return `${name}, is being built.${missing}${readOnly ? agreed : ''}`;
  if (toDrop(stage)) return `${name}, is being built.${askAboutDrop('it')}`;
  if (stage.stopped && !missing && next && !toDrop(next)) {
    return `${name}, was built and being tried when a turn that changed the game was stopped. If that turn was already building the next stage, go on with that one and start your reply with ${label(next)}. Otherwise start with ${label(stage)},${agreed ? ` build what was agreed for it,` : ''} check and finish this stage first.${agreed}`;
  }
  // The checks of the turn that called it complete still hold.
  if (stage.missing.every(item => item === 'built-note') && missing && !stage.stopped && !agreed) {
    return `${name}, is being built. Start your reply with ${label(stage)}.${missing} Put that right in this turn: write ${stage.built || unsaidScreens(stage) ? `those lines${unsaidScreens(stage) ? ', with each picture open beside its screen,' : ''}` : 'its `Built:` line'} and the completion line again.${view.checkedByUser ? '' : ' The game does not have to be played again unless you change it.'}`;
  }
  return `${name}, is being built. Start your reply with ${label(stage)}.${agreed}${agreed ? ' Build that too before you finish it.' : ''}` + (missing
    ? `${missing} Put that right and finish the stage again in this turn: ${replay}${stage.built ? 'bring its `Built:` line up to date' : 'write its `Built:` line'} and write the completion line again.`
    : `${stage.built ? ' Its `Built:` line may be from before: check the game against the plan and bring it up to date before the completion line.' : ''} If the user says to go on, check and finish this stage first, under this label, and only then offer the next one.`);
}

/**
 * Where the plan stands, sent with every turn outside the cached prefix. The plan's text is
 * in the instructions as it was when the conversation started, so this carries only what
 * moved since: a new conversation gets a few lines, an old one also gets the changed text.
 */
export function renderGamePlanProgressNote(input: GamePlanProgressInput): string {
  const { view, document, readOnly } = input;
  const builds = !readOnly && !input.anotherChatBuilds;
  const inForce = gamePlanInForce(document, view.changes);
  const approved = approvedGameStages(view);
  const current = approved.find(stage => stage.id === view.currentStageId);
  const lines = [currentStage(input, current, builds)];
  // A turn that hears "go on" builds the next stage. An engine without a playtest has no screenshot to compare either.
  const worked = !builds || view.checkedByUser ? [] : [current, ...(current?.state === 'ready' ? [approved.find(stage => stage.state === 'todo')] : [])];
  const open = worked.flatMap(stage => (stage?.screens ?? []).filter(screen => screen.check !== 'compared').map(screen => `"${screen.name}" of stage ${stage!.number} (\`${screen.target}\`): ${gameScreenText(screen, 'en')}`));
  if (open.length) {
    lines.push(input.lean ? `Screens not yet put beside their picture: ${listed(open, 8)}. Compare each with \`game verify --screenshot --compare <picture>\` before you finish its stage, for its look and quality. The layout can differ where the game plays better for it.`
      : `Screens to match with their picture: ${listed(open, 8)}. Before you finish the stage a screen belongs to, run \`game verify --screenshot --compare <picture>\` on it, look at the close-ups and put right what it reports.`);
  }
  if (builds && !view.checkedByUser && input.loosePictures?.length) {
    lines.push(`No stage names the picture of a screen, so no screen is compared with one. The project has ${input.loosePictures.length === 1 ? 'a picture' : 'pictures'} that may show one: ${listed(input.loosePictures.map(file => `\`${file}\``), 16)}. Look at them. For each that shows a screen of this game, put its \`Screen target:\` line into the stage that builds the screen; a style sample or a cast sheet gets none. This is no change the user has to approve. ${input.lean ? 'Then compare the screens you work on with \`game verify --screenshot --compare <picture>\`, for their look and quality.' : 'Then run \`game verify --screenshot --compare <picture>\` on every screen you work on, and put right what it reports before you call it done.'}`);
  }
  // Named with every turn that builds: what the rules say once is long gone when a stage of many hours closes.
  const building = !builds ? [] : [current, ...(current?.state === 'ready' ? [approved.find(stage => stage.state === 'todo')] : [])];
  const toSay = building.flatMap(stage => stage && !stage.missing.includes('built-note') && unsaidScreens(stage) ? [`stage ${stage.number}: ${unsaidScreens(stage)}`] : []);
  // 堕天, 2026-12-29: a stage built what the shop lacked, and the plan went on telling the user that it was missing.
  const earlier = !current || !builds ? [] : approved.filter(stage => stage.state === 'done' && !building.includes(stage))
    .flatMap(stage => stage.screens.filter(screen => screen.lacks).map(screen => `"${screen.name}" of stage ${stage.number}`));
  // First-time user, 2026-12-30: a line written when stage 1 was done went from turn to turn word for word, long after the game had what it named.
  const said = !builds ? [] : (current?.screens ?? []).filter(screen => screen.lacks).map(screen => `"${screen.name}": ${words(screen.lacks!, 200)}`);
  if (said.length) lines.push(`The app tells the user that stage ${current!.number} still lacks this beside its pictures: ${listed(said, 6)}. When this turn changes the game, compare these screens again before you finish, and bring their \`Still missing:\` lines up to date: take off what is there now.`);
  if (toSay.length) lines.push(`When you finish the stage, write under its \`Built:\` line what the user would still miss on each of these screens with its picture beside it, a \`Still missing:\` line each, the biggest gap first: ${toSay.join('; ')}.`);
  if (earlier.length) lines.push(`Once the stage is built, take off the \`Still missing:\` lines of earlier screens what it has brought: ${listed(earlier, 20)}.`);
  const unfinished = approved.filter(stage => stage.state !== 'todo' && stage.state !== 'done' && stage.id !== current?.id);
  if (unfinished.length) {
    lines.push(`Begun earlier and not finished: ${unfinished.map(stage => `stage ${stage.number}, "${stage.title}"${stage.missing.length ? ` (${missingText(stage)})` : ''}`).join('; ')}. Tell the user when it matters.`);
  }
  const unwritten = view.fromChats || !builds ? [] : approved.filter(stage => stage.state === 'done' && !stage.built).slice(-2);
  if (unwritten.length) {
    lines.push(`Finished without a \`Built:\` line: ${unwritten.map(stage => `stage ${stage.number}, "${stage.title}"`).join('; ')}. Look at the game and add it to the plan, a line on how it came out.`);
  }
  if (input.interrupted) lines.push(`The last building turn stopped before it ended.${builds ? ' Check what is in place before you go on.' : ''}`);

  const waiting = view.changes.filter(change => change.state === 'waiting');
  // With an edit from outside in the file, the plan of today is only here.
  let room = input.editedOutside ? Infinity : QUOTED_MAX_CHARS;
  const side = (change: GamePlanChangeText | null): string => {
    const text = change?.text.trim() ?? '';
    if (!text) return ' (no further text)';
    if (text.length > room) return ` (long: read it in \`${GAME_PLAN_FILE}\`)`;
    room -= text.length;
    return quoted(text);
  };
  for (const change of input.snapshot ? compareGamePlans(input.snapshot, inForce) : []) {
    // The version to build is quoted below, and the file has the one that waits.
    if (change.kind === 'edit' && !readOnly && waiting.some(item => item.kind === 'edit' && item.stageId === change.stageId)) continue;
    lines.push(`Changed since your instructions: ${changeSince(change, view, side)}`);
  }
  const written = input.snapshot ? inForce.stages.filter(stage => stage.built && stage.built !== input.snapshot!.stages.find(item => item.id === stage.id)?.built) : [];
  if (written.length) lines.push(`Built since your instructions: ${written.map(stage => `"${stage.title}"`).join('; ')}. Their \`Built:\` lines in \`${GAME_PLAN_FILE}\` say how they came out.`);
  if (!input.anotherChatBuilds) {
    const work = (kind: GamePlanChangeView['work']) => view.changes.filter(change => change.work === kind);
    // The current stage's own line names what is open for it. One the user asked to drop waits for their answer.
    const open = work('build').filter(change => change.stageId === null || (change.stageId !== current?.id && !waiting.some(item => item.kind === 'drop' && item.stageId === change.stageId)));
    if (open.length) lines.push(`Agreed earlier and not built yet: ${listed(open.map(change => named(changeName(change), change)), 5)}.${builds ? ' Build this with this turn\'s work.' : ''}`);
    const left = work('remove');
    if (left.length) {
      lines.push(`Out of the plan, but the game may still have it: ${listed(left.map(change => change.kind === 'drop' ? `stage "${change.title}", which was dropped` : named(changeName(change), change)), 5)}.${builds ? ' Take out what is there with this turn\'s work.' : ''}`);
    }
  }
  const held = waiting.filter(change => change.kind !== 'drop');
  if (held.length) {
    lines.push(`Waiting for the user's yes above the message box${readOnly ? '' : ', so do not build it'}: ${held.map(change => change.kind === 'add' ? `the new stage "${change.title}"`
      : `the change to stage "${change.title}"${change.pictures ? morePictures(change.pictures) : ''}${readOnly ? '' : ` (build its earlier version:${quoted(change.before?.text.trim() ?? '')})`}`).join('; ')}.`);
  }
  for (const change of waiting) {
    if (change.kind === 'drop') lines.push(`Dropping stage "${change.title}" waits for the user's yes above the message box. Until then it stays in the plan and keeps its number.`);
  }
  // Undo leaves the chat as it is, and taking back happens in the app: the chat still says it is in the plan.
  const gone = (change: GamePlanChange) => change.state === 'taken-back' || change.state === 'undone';
  // Only a newer change that is in the plan says what counts there now.
  const withdrawn = view.changes.filter((change, i) => gone(change) && change.work !== 'remove' && !view.changes.slice(0, i).some(newer => !gone(newer) && samePlace(newer, change)));
  if (withdrawn.length) {
    lines.push(`Taken back or undone, so not in the plan or the game: ${listed([...new Set(withdrawn.map(change => named(changeName(change), change)))], 5)}. Do none of it unless the user asks again.`);
  }
  if (input.undoneEdit) lines.push(`The last edit of \`${GAME_PLAN_FILE}\` could not be read and the user undid it. They had asked: "${words(input.undoneEdit, 300)}". Make that change again only if they ask.`);
  if (view.fromChats) lines.push('This game was approved before the app kept its progress. Finished stages were worked out from the chats and have no note on how they came out: look at the game itself.');
  if (view.checkedByUser) {
    lines.push('This engine has no `game playtest`, so the user\'s own try is the check and the rules about playtests and input replays do not apply.'
      + (builds && current ? ' When a stage builds and runs as far as you can check it, write the completion line and tell the user exactly what to try.' : ''));
  }
  if (input.anotherChatBuilds) lines.push('Another chat is building this game right now. Do only what this message asks, stay out of its files, and do not finish a stage in this turn: no stage label, no completion line, no offer of the next stage.');
  if (input.editedOutside) {
    lines.push(`\`${GAME_PLAN_FILE}\` was edited outside a turn and the user has not accepted that yet. Follow the plan as given here${readOnly ? '' : ', do not build from the edit, and change nothing in the file except a stage\'s `Built:` line'}. When the user asks for a change to the plan, say that they first have to accept or undo that edit in the app.`);
  }
  if (input.unreadable) {
    lines.push(`Your last edit left \`${GAME_PLAN_FILE}\` unreadable: ${PROBLEMS[input.unreadable]}. ${readOnly === 'tool' ? 'Repair it first, with a single `planEdit`.'
      : readOnly ? 'The next turn that builds repairs it.' : builds ? 'Repair it first.' : 'The chat that builds repairs it.'}`);
  }
  if (readOnly === 'tool' && !input.editedOutside) lines.push('This turn cannot change files. When the user asks for a change to the plan, make it with the `pixo_plan` action `planEdit` (`find`: a passage that occurs once in the file, `replace`: its new text). Read the file first.');
  if (readOnly === 'none' && !input.editedOutside) lines.push(`This turn cannot change files. When the user asks for a change to the plan, repeat it in one line and say that it goes into \`${GAME_PLAN_FILE}\` in the next turn that builds.`);
  return ['Game plan:', ...lines.map(line => `- ${line}`)].join('\n');
}
