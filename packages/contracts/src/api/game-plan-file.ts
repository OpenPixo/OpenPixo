// The approved plan of a game as a file in the game's folder, `openpixo-plan.md`.
//
// The agent edits the file with its own file tools, like any other project file. After
// each turn the daemon reads it back, compares it with the copy it wrote and lists what
// changed. The file is the text of the plan. What the user decided (the approval, a yes
// to a change, which stages are finished) is the daemon's record and never read from it.
//
// Everything here is pure: the format, reading it back, and comparing two plans.
import { parseGameCompareTarget } from './game-compare.js';
import { GAME_PLAN_APPROVE_LABELS, gamePlanProposalCheck } from './game-plan.js';
import { FENCE, fencedLines, HEADING, isPlanLabel, plain, planInReply, planNotesStart, PROPOSED_STAGE, STAGE_ID } from './game-plan-reply.js';
import { GAME_STAGE_MAX } from './game-stage.js';
import { approvedVisualTarget, gameVisualTargetLines } from './game-visual.js';

/** In the root of the game's folder. */
export const GAME_PLAN_FILE = 'openpixo-plan.md';

/** The most of the file the daemon reads. The approved text alone may be 48,000 characters, and the build adds to it. */
export const GAME_PLAN_FILE_MAX_CHARS = 120_000;

export type GamePlanLocale = 'zh-CN' | 'en';

export interface GamePlanStage {
  /** Fixed for the life of the plan (`s1`), so a stage keeps its identity when others come and go. */
  id: string;
  title: string;
  /** What the stage has, without the `Built:` note. */
  body: string;
  /** How it came out, written by the agent once the stage is built. */
  built?: string;
}

export interface GamePlanDocument {
  /** The language the stages are labelled in. */
  locale: GamePlanLocale;
  /** Everything before the stages: the game, its minute of play, the look, the engine. */
  about: string;
  stages: GamePlanStage[];
  /** Everything after the stages, such as the art list and the finished game's parts. */
  rest: string;
}

/** Why the file cannot be read as a plan. */
export type GamePlanFileProblem = 'too-long' | 'no-stages' | 'too-many-stages' | 'merge-conflict';

export type ReadGamePlanFileResult =
  | { document: GamePlanDocument; problem: null }
  | { document: null; problem: GamePlanFileProblem };

const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/u;
/** The end of a stage heading: a remark in brackets, then the title behind a colon or a dash, behind only a space or a point, or none. */
const TITLE = String.raw`\s*(?:[(（][^)）]*[)）]\s*)?(?:(?:[:：]|[-–—]+\s)\s*(\S.*)?|[.。、\s]\s*(\S.*))?$`;
const NUMBER = String.raw`(\d+(?:\.\d+)?[a-z]?|[一二三四五六七八九十]{1,2})`;
/** A stage heading in the file, where agents also write `Stage 2b: …`, `Stage 4 (new): …`, `Stage 4 - …` and `阶段四：…`. */
const FILE_STAGE = new RegExp(String.raw`^(?:stage\s+|阶段\s*)${NUMBER}(?:\s*(?:of\s+|[/／]\s*(?:共\s*)?)\d+)?${TITLE}`, 'iu');
/** `New stage: …` is how the app heads a stage that waits. The first group is empty for words a game can have for a level of its own. */
const NEW_STAGE = new RegExp(String.raw`^(?:(new\s+stage|新[增加]?的?阶段)|(?:bonus|extra|additional|another)\s+stage|(?:额外|附加)的?阶段)(?:\s*\d+)?${TITLE}`, 'iu');
/** `Stage 2 (new): …`: whatever its number, the file says itself that this stage is not the one that had it. */
const NEW_REMARK = new RegExp(String.raw`^(?:stage\s+|阶段\s*)${NUMBER}\s*[(（]\s*(?:new|新[增加]?)\s*[)）,，]`, 'iu');
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
/** `Stage five: …` and `Stage IV - …`. Without the colon or dash it can be any sentence. */
const SPELLED_STAGE = new RegExp(String.raw`^stage\s+(${[...NUMBER_WORDS, ...ROMAN].join('|')})(?=\s*(?:[(（][^)）]*[)）]\s*)?(?:[:：]|[-–—]+\s))`, 'iu');
const READY = /^(?:ready for approval\.|等待批准。)$/iu;
/** Every mark of the app's, which an approved plan can only have copied from a file. */
const MARKS = /<!--\s*(?:openpixo:[^>]*|s\d{1,4}\s*)-->/giu;
/** Lines the app writes into the file for whoever reads it, and never reads back. */
const HOST_LINE = /^\s*>\s*OpenPixo\s*[:：]/iu;
const HOST_COMMENT = /<!--\s*openpixo:[^>]*-->/giu;
const CHANGES_MARK = '<!-- openpixo:changes -->';
const PLAN_MARK = '<!-- openpixo:plan -->';
/** A line of the list of changes as `gamePlanFileNotes` writes it. */
const CHANGE_LINE = /^-\s+(?:added|dropped|changed|加了|去掉|改了|调整了)/iu;
/** A label at the start of a line, set in bold or not. */
const labelled = (words: string) => new RegExp(String.raw`^\s*(?:[-*]\s+|#{1,6}\s+)?([*_]{0,2})(?:${words})(?:\1\s*[:：]|\s*[:：]\s*\1|\s*[:：])\s*`, 'iu');
const BUILT_LINE = labelled('as\\s+built|built|做出来(?:的样子)?');
const BUILT_WORD = /(?:as\s+)?built|(?=做出来)/iu;
/**
 * The note on how a stage came out in the other forms agents give it: with a date, a full stop or a
 * dash, as a heading over the text, in backticks or behind `>`. Only for reading the file back: in a
 * plan nobody has built yet these can be words of its own.
 */
const NOTE_LINE = /^\s*(?:>\s*)?(?:[-*]\s+|\d{1,2}[.)、]\s*|#{1,6}\s+)?[*_`]{0,3}(?:as\s+built|built|(?:实际)?做出来(?:的样子|了)?)[*_`]{0,3}\s*(?:[(（][^)）]*[)）][*_`]{0,3}\s*)?(?:[:：.。]|[-–—]+(?=\s)|——|$)[*_`]{0,3}\s*/iu;
const PICTURES_LINE = labelled('pictures|图片');
const SCREEN_LINE = labelled('screen\\s+target|界面目标');
const LACKS_LINE = labelled('still\\s+missing|还缺少?|仍缺少?');
const LACKS_NOTHING = /^(?:nothing(?:\s+is\s+missing)?|none|no|无|没有|不缺|没缺什么|什么都不缺)[.。]?$/iu;
/** One plain number, with a unit and what it is made of: `10 张（雨 4，风 6）`. */
const PLAIN_AMOUNT = /^(\d{1,3})\s*(?:[张幅](?:图片?)?|pictures?|images?)?\s*(?:\([^()]*\))?\s*[.。]?$/iu;
const NO_PICTURES = /^(?:none|no|无|没有|不需要)[.。]?$/iu;
const CONFLICT = /^(?:<{7}|>{7})\s/mu;

const WORDS = {
  en: {
    stage: (n: number, title: string) => `Stage ${n}: ${title}`,
    newStage: (title: string) => `New stage: ${title}`,
    built: 'Built: ',
    changes: 'Changes',
  },
  'zh-CN': {
    stage: (n: number, title: string) => `阶段 ${n}：${title}`,
    newStage: (title: string) => `新阶段：${title}`,
    built: '做出来：',
    changes: '改动记录',
  },
} as const;

function lastIndex<T>(items: readonly T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) if (test(items[i]!)) return i;
  return -1;
}

function tidy(text: string): string {
  return text.replace(/[ \t]+$/gmu, '').replace(/\n{3,}/gu, '\n\n').trim();
}

/** A stage's own text cannot hold what separates stages: a rule goes, a large heading becomes a small one, and a block left open is closed. */
function tidyBody(section: readonly string[]): string {
  const lines = tidy(section.join('\n')).split('\n');
  const fenced = fencedLines(lines), fences = lines.filter(line => FENCE.test(line));
  return tidy([...lines.map((line, i) => {
    if (fenced[i]) return line;
    return RULE.test(line) ? '' : line.replace(/^#{1,2}(?=\s)/u, '###');
  }), ...(fences.length % 2 ? [fences.at(-1)!.trim().slice(0, 3)] : [])].join('\n'));
}

/** A title is shown as plain text, so marks of bold type go, also one that lost its other half to the label: `**Stage 1:** First tree`. */
function tidyTitle(title: string): string {
  return title.replace(/<!--[\s\S]*?-->/gu, '').replace(/\*\*|(?<![\p{L}\p{N}])__|__(?![\p{L}\p{N}])/gu, '').replace(/\s+/gu, ' ').trim();
}

/** The longest stage line that is all title. */
const TITLE_MAX_CHARS = 60;
/** Where the title ends in a longer one: at its first sentence, else at a colon, a dash or a bracket. */
const TITLE_ENDS = [/[。！？；]|(?<!\b(?:Mr|Mrs|Ms|Dr|St|vs))[.!?;](?=\s)/gu, /\s*[:：]|\s+[-–—]+(?=\s)|——|\s*(?=[(（])/gu];

/** Plans of earlier versions put all of a stage on its one line. The rest of it belongs to the stage's text. */
function splitTitle(line: string): { title: string; text: string } {
  if (line.length > TITLE_MAX_CHARS) {
    for (const ends of TITLE_ENDS) for (const end of line.matchAll(ends)) {
      const title = line.slice(0, end.index).trim();
      if (title.length > TITLE_MAX_CHARS) break;
      const inBrackets = /[(（「“【][^)）」”】]*$/u.test(title);
      if (title.length > 1 && !inBrackets) return { title, text: line.slice(end.index + end[0].length).trim() };
    }
  }
  return { title: line, text: '' };
}

/** Without the sentence that sends the user to the approve button. What the plan says before it on the same line stays. */
function withoutApproveWords(line: string): string {
  const found = Object.values(GAME_PLAN_APPROVE_LABELS).map(words => line.indexOf(words)).filter(at => at >= 0);
  return found.length ? /^.*[.!。！；;](?=[^.!。！；;]*$)/u.exec(line.slice(0, Math.min(...found)))?.[0] ?? '' : line;
}

/** Where the last stage's text ends and the rest of the plan begins. */
function endOfStages(lines: readonly string[], from: number): number {
  const fenced = fencedLines(lines);
  for (let i = from; i < lines.length; i += 1) {
    if (fenced[i] || BUILT_LINE.test(lines[i]!)) continue;
    // A rule drawn above the note on how the stage came out does not part it from the stage.
    if (RULE.test(lines[i]!) && BUILT_LINE.test(lines.slice(i + 1).find(line => line.trim()) ?? '')) continue;
    const heading = HEADING.exec(lines[i]!);
    if (RULE.test(lines[i]!) || (heading && heading[1]!.length <= 2)) return i;
  }
  return lines.length;
}

const withoutRule = (lines: readonly string[]) => {
  const first = lines.findIndex(line => line.trim());
  return first >= 0 && RULE.test(lines[first]!) ? lines.slice(first + 1) : lines;
};

/**
 * The plan the user approved, taken apart into the text before its stages, the stages and
 * the text after them. Null when it has no stages numbered from 1, as in some projects
 * approved before a plan had to list them: those keep the approved text as it is.
 */
export function gamePlanDocument(approved: string | null | undefined): GamePlanDocument | null {
  const { title, lines, stages: found } = planInReply(approved ?? '');
  if (!found.length || found.length > GAME_STAGE_MAX || found.some((stage, i) => stage.number !== i + 1)) return null;
  const source = lines.map(line => HOST_LINE.test(line) ? '' : line.replace(MARKS, ''));
  for (let line = source.at(-1); line !== undefined && source.length > found.at(-1)!.at + 1; line = source.at(-1)) {
    const kept = withoutApproveWords(line);
    if (kept.trim() && !RULE.test(kept) && !READY.test(plain(kept)) && !isPlanLabel(kept)) { source[source.length - 1] = kept; break; }
    source.pop();
  }
  const fenced = fencedLines(source);

  const last = found.at(-1)!;
  // A plan may head its art or tech sections one level below the stages, or not head the stages at all.
  const lastLevel = HEADING.exec(source[last.at]!)?.[1]!.length ?? 0;
  let end = endOfStages(source, last.at + 1);
  for (let i = last.at + 1; i < end; i += 1) {
    const heading = fenced[i] ? null : HEADING.exec(source[i]!);
    if (heading && heading[1]!.length <= Math.max(lastLevel, lastLevel ? 0 : 3)) end = i;
  }
  const notes = planNotesStart(source);
  if (notes > last.at) end = Math.min(end, notes);
  // Nothing is built yet, so a line of the plan that starts like the note on how a stage came out gets another word.
  const toBuild = (line: string) => BUILT_LINE.test(line) ? line.replace(BUILT_WORD, word => word ? 'To build' : '要') : line;
  const planned = source.map((line, at) => fenced[at] ? line : toBuild(line));
  const before = source.slice(0, found[0]!.at);
  while (before.length && !before.at(-1)!.trim()) before.pop();
  // The file heads every stage itself, so a heading left with nothing under it goes.
  if (before.length && HEADING.test(before.at(-1)!)) before.pop();
  return {
    locale: found[0]!.zh ? 'zh-CN' : 'en',
    about: tidy([...(title ? [`# ${title}`, ''] : []), ...before].join('\n')),
    stages: found.map((stage, i) => {
      const { title, text } = splitTitle(tidyTitle(stage.title));
      return { id: `s${i + 1}`, title, body: tidyBody([toBuild(text), '', ...planned.slice(stage.at + 1, i + 1 < found.length ? found[i + 1]!.at : end)]) };
    }),
    rest: tidy(withoutRule(planned.slice(end)).join('\n')),
  };
}

/** What a stage's `Pictures:` lines say behind their label, or in the list below a label that stands alone. */
function picturesSaid(body: string): string[] {
  const lines = body.split('\n'), words = (text: string) => text.replace(/\*/gu, '').replace(/\s+/gu, ' ').trim();
  return lines.flatMap((line, at) => {
    if (!PICTURES_LINE.test(line)) return [];
    const said = words(line.replace(PICTURES_LINE, ''));
    if (said) return [said];
    const below = lines.slice(at + 1).filter(item => item.trim()), end = below.findIndex(item => !/^\s*[-*]\s/u.test(item));
    return [below.slice(0, end < 0 ? below.length : end).map(item => words(item.replace(/^\s*[-*]\s+/u, ''))).join(', ')].filter(Boolean);
  });
}

/** The number of pictures a stage says it needs, from its `Pictures: 8` or `图片：8` lines. Null when it names none, or not as a plain number. */
export function gameStagePictures(stage: Pick<GamePlanStage, 'body'>): number | null {
  const amounts = picturesSaid(stage.body).map(said => NO_PICTURES.test(said) ? 0 : Number(PLAIN_AMOUNT.exec(said.normalize('NFKC'))?.[1] ?? NaN));
  const sum = amounts.reduce((all, amount) => all + amount, 0);
  return amounts.length && !Number.isNaN(sum) ? sum : null;
}

/** A screen a stage adds and the picture it is built to match. */
export interface GameScreenTarget { name: string; target: string }

export const GAME_STAGE_MAX_SCREENS = 24;

/** A picture's path as a plan can write it: bare, in backticks, or as a link. */
function screenPicture(text: string): string | null {
  const link = /\[([^\]]*)\]\(([^)]*)\)/u.exec(text);
  for (const said of [/`([^`]+)`/u.exec(text)?.[1], link?.[1], link?.[2], text.replace(/[。.;；]\s*$/u, '')]) {
    try { if (said) return parseGameCompareTarget(said); } catch { /* not a path in the project */ }
  }
  return null;
}

function screenOfLine(line: string): GameScreenTarget | null {
  if (!SCREEN_LINE.test(line)) return null;
  const [, name, picture] = /^(.+?)\s*(?:=>?|→|->|[:：])\s*(.+)$/u.exec(line.replace(SCREEN_LINE, '').trim()) ?? [];
  const target = picture ? screenPicture(picture) : null, title = (name ?? '').replace(/[*_`]/gu, '').trim().slice(0, 80);
  return title && target ? { name: title, target } : null;
}

/** The screens a stage names, from its `Screen target: World map = concept/screen-map.png` or `界面目标：大地图 = …` lines. */
export function gameStageScreens(stage: Pick<GamePlanStage, 'body'>): GameScreenTarget[] {
  const screens = stage.body.split('\n').flatMap(line => screenOfLine(line) ?? []);
  return screens.filter((screen, i) => !screens.slice(0, i).some(({ name, target }) => name === screen.name && target === screen.target)).slice(0, GAME_STAGE_MAX_SCREENS);
}

/** The most of one screen's line that is shown and sent. */
const LACKS_MAX_CHARS = 400;

/** What one `Still missing:` line says about one screen. `at`: the lines it stands on. */
interface SaidLacks { at: number[]; name: string; lacks: string }

/** What the `Still missing: Town = the wall, a cart` lines say, or the list below such a label that stands alone. */
function lacksSaid(text: string): SaidLacks[] {
  const lines = text.split('\n');
  const read = (at: number[], said: string): SaidLacks[] => {
    const [, name = '', rest = said] = /^([^=→]+?)\s*(?:=>?|→|->|[:：])\s*(.*)$/u.exec(said) ?? [];
    const lacks = rest.replace(/\*\*/gu, '').trim();
    return lacks ? [{ at, name: name.replace(/[*_`「」“”"]/gu, '').trim(), lacks: LACKS_NOTHING.test(lacks) ? '' : lacks.slice(0, LACKS_MAX_CHARS) }] : [];
  };
  return lines.flatMap((line, at) => {
    if (!LACKS_LINE.test(line)) return [];
    const said = line.replace(LACKS_LINE, '').trim();
    // `Town = a wall; Shop = nothing` on one line.
    if (said) return said.split(/[;；]\s*(?=[^;；=]+=)/u).flatMap(part => read([at], part.trim()));
    const below: SaidLacks[] = [];
    for (let i = at + 1; i < lines.length && (/^\s*[-*]\s/u.test(lines[i]!) || !lines[i]!.trim()); i += 1) below.push(...read([at, i], lines[i]!.replace(/^\s*[-*]\s+/u, '').trim()));
    return below;
  });
}

/** Which screen a line is about. An agent may shorten a name or give the picture's path; a name that is another screen's is only that one's. */
function lacksOf({ name }: SaidLacks, screens: readonly GameScreenTarget[]): GameScreenTarget | undefined {
  const said = gameStageTitleKey(name);
  if (!said) return screens.length === 1 ? screens[0] : undefined;
  const known = screens.map(screen => ({ screen, key: gameStageTitleKey(screen.name) }));
  return (known.find(({ key }) => key === said) ?? known.find(({ screen }) => name.includes(screen.target))
    ?? (said.length > 1 ? known.find(({ key }) => key.includes(said) || said.includes(key)) : undefined))?.screen;
}

/** A screen a stage adds, with what the stage says it still lacks beside its picture: null when it says nothing about it, empty when nothing is missing. */
export interface GameScreenLacks extends GameScreenTarget {
  lacks: string | null;
  /** The place of its line among the others, from 1: the agent writes the biggest gap first. Only where something is missing. */
  gap?: number;
}

/** Each screen of a stage with what its `Still missing:` line says. The agent writes them with the note on how the stage came out. */
export function gameStageScreenLacks(stage: Pick<GamePlanStage, 'body' | 'built'>): GameScreenLacks[] {
  const screens = gameStageScreens(stage), names = new Set(screens.map(screen => gameStageTitleKey(screen.name)));
  const lines = lacksSaid(`${stage.body}\n${stage.built ?? ''}`), exact = ({ name }: SaidLacks) => names.has(gameStageTitleKey(name));
  // The last line about a screen counts, and one with its very name before any other.
  const said = new Map([...lines.filter(line => !exact(line)), ...lines.filter(exact)].map(line => [lacksOf(line, screens), line]));
  return screens.map(screen => {
    const line = said.get(screen);
    return { ...screen, lacks: line?.lacks ?? null, ...(line?.lacks ? { gap: lines.indexOf(line) + 1 } : {}) };
  });
}

/** A stage's text for a page that shows its `screens` as pictures, each with what it still lacks. A line that could not be read as one stays. */
export function gameStageTextWithoutScreens(text: string, screens: readonly GameScreenTarget[] = []): string {
  const said = new Set(lacksSaid(text).flatMap(line => lacksOf(line, screens) ? line.at : []));
  return text.split('\n').filter((line, at) => !screenOfLine(line) && !said.has(at)).join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}

/**
 * A plan in the chat as its reader needs it: what they approve, and apart from it what only the builder reads.
 * Works while the reply is still arriving. Null for a reply without such a part, as every plan up to 1.1.4.
 */
export function gamePlanForReader(reply: string): { plan: string; notes: string; ending: string } | null {
  const lines = reply.split(/\r?\n/u), from = planNotesStart(lines);
  if (from < 0) return null;
  const notes = lines.slice(from + 1), last = lastIndex(notes, line => Boolean(line.trim()));
  const ready = last >= 0 && READY.test(plain(notes[last]!));
  return { plan: gameStageTextWithoutScreens(lines.slice(0, from).join('\n')), notes: notes.slice(0, ready ? last : undefined).join('\n').trim(), ending: ready ? notes[last]!.trim() : '' };
}

/** A plan that waits for the user's yes, as a page to read. */
export interface GamePlanDraft {
  /** The game's name, when the plan opens with it. */
  title?: string;
  /** What the user reads: the plan without what was said before it, its picture line and the line that asks for approval. */
  text: string;
  /** The part only the builder needs. Empty when the plan has none. */
  notes: string;
  /** The picture the user chose, inside the project. */
  picture?: string;
}

/** The plan in a turn, also one that cannot be approved yet, or null for a turn that has none. */
export function gamePlanDraft(turn: Parameters<typeof gamePlanProposalCheck>[0]): GamePlanDraft | null {
  const { proposal, problems } = gamePlanProposalCheck(turn);
  if (!proposal && !problems.length) return null;
  const { title, lines } = planInReply(turn!.content);
  const picture = approvedVisualTarget(lines.join('\n'));
  const read = lines.filter((line) => !READY.test(plain(line)) && !(picture && gameVisualTargetLines(line).length));
  const notes = planNotesStart(read), told = (part: string[]) => part.join('\n').trim();
  return {
    ...(title ? { title } : {}), ...(picture ? { picture } : {}),
    text: told([gameStageTextWithoutScreens((notes < 0 ? read : read.slice(0, notes)).join('\n'))]), notes: notes < 0 ? '' : told(read.slice(notes + 1)),
  };
}

/** Whether a stage says how it came out: its `Built:` note, and for each of its screens that has a picture what that one still lacks. */
export function gameStageIsNoted(stage: Pick<GamePlanStage, 'body' | 'built'>): boolean {
  return Boolean(stage.built) && gameStageScreenLacks(stage).every(screen => screen.lacks !== null);
}

/** What the app writes beside the plan's own text. All of it is ignored when the file is read back. */
export interface GamePlanFileNotes {
  /** Under the top of the file. */
  intro?: readonly string[];
  /** Under a stage's heading, by stage id. */
  stages?: Readonly<Record<string, readonly string[]>>;
  /** Stages the user has not said yes to: they carry no number. */
  unnumbered?: ReadonlySet<string>;
  /** One line per change, newest first. */
  changes?: readonly string[];
}

const hostLines = (lines: readonly string[] | undefined) =>
  (lines ?? []).map(line => `> OpenPixo: ${line.replace(/\s+/gu, ' ').trim()}`);

export function renderGamePlanFile(document: GamePlanDocument, notes: GamePlanFileNotes = {}): string {
  const words = WORDS[document.locale];
  const blocks: string[] = [[PLAN_MARK, ...hostLines(notes.intro)].join('\n')];
  if (document.about) blocks.push(document.about);
  let number = 0;
  for (const stage of document.stages) {
    const heading = notes.unnumbered?.has(stage.id) ? words.newStage(stage.title) : words.stage(number += 1, stage.title);
    blocks.push(`## ${heading} <!-- ${stage.id} -->`);
    const status = hostLines(notes.stages?.[stage.id]);
    if (status.length) blocks.push(status.join('\n'));
    if (stage.body) blocks.push(stage.body);
    if (stage.built) blocks.push(`${words.built}${stage.built}`);
  }
  if (document.rest) blocks.push('---', document.rest);
  if (notes.changes?.length) {
    blocks.push(CHANGES_MARK, `## ${words.changes}`, notes.changes.map(line => `- ${line.replace(/\s+/gu, ' ').trim()}`).join('\n'));
  }
  return `${blocks.join('\n\n')}\n`;
}

/** The plan as a prompt carries it: the same text without ids, notes or the list of changes. */
export function renderGamePlanText(document: GamePlanDocument): string {
  return renderGamePlanFile(document).replace(PLAN_MARK, '').replace(/ <!-- s\d+ -->$/gmu, '').trim();
}

/**
 * The file without the app's list of changes. The list ends where its items end: an agent adds a
 * stage at the end of the file as often as before the list. Without its mark it is known by its
 * first item, because a plan may have a section of its own (`own`) called "Changes".
 */
function withoutChanges(lines: readonly string[], own: ReadonlySet<string>): string[] {
  const titles = Object.values(WORDS).map(set => set.changes as string);
  const titled = (line: string) => titles.includes(HEADING.exec(line)?.[2]?.trim() ?? '');
  const mark = lines.findIndex(line => line.includes(CHANGES_MARK));
  const start = mark >= 0 ? mark : lines.findIndex((line, at) => titled(line) && !own.has(line.trim()) && CHANGE_LINE.test(lines.slice(at + 1).find(next => next.trim()) ?? ''));
  if (start < 0) return [...lines];
  let end = start + 1;
  while (end < lines.length && (!lines[end]!.trim() || titled(lines[end]!) || /^\s*[-*]\s/u.test(lines[end]!))) end += 1;
  return [...lines.slice(0, start), '', ...lines.slice(end)];
}

interface FoundStage {
  at: number;
  id: string | null;
  /** Null for a stage that calls itself new. */
  number: number | null;
  title: string;
  /** The size of its heading. */
  level: number;
  /** Not surely a stage's heading: it is one only at the size of the others. */
  loose: boolean;
}

/** `2b` comes after 2 and is not the same stage. */
function stageNumber(text: string): number {
  if (/^\d/u.test(text)) return Number.parseFloat(text) + (/[a-z]$/iu.test(text) ? (text.toLowerCase().charCodeAt(text.length - 1) - 96) / 100 : 0);
  return [...text].reduce((sum, digit) => sum + ' 一二三四五六七八九十'.indexOf(digit), 0);
}

function stageHeading(line: string): Omit<FoundStage, 'at'> | null {
  const level = HEADING.exec(line)?.[1]!.length;
  if (!level) return null;
  const id = STAGE_ID.exec(line)?.[1]?.toLowerCase() ?? null;
  const heading = plain(line.replace(STAGE_ID, '')).replace(/^第\s*([\d.]+|[一二三四五六七八九十]+)\s*个?阶段/u, '阶段 $1')
    .replace(SPELLED_STAGE, (_, word: string) => `Stage ${Math.max(NUMBER_WORDS.indexOf(word.toLowerCase()), ROMAN.indexOf(word.toLowerCase())) + 1}`);
  const numbered = FILE_STAGE.exec(heading), fresh = numbered ? null : NEW_STAGE.exec(heading), match = numbered ?? fresh;
  if (!match && !id) return null;
  return { id, number: numbered && !NEW_REMARK.test(heading) ? stageNumber(numbered[1]!) : null, title: tidyTitle(match ? match[2] ?? match[3] ?? '' : heading), level,
    loose: !match?.[2] || Boolean(fresh && !fresh[1]) };
}

/** The stage's text apart from the note on how it came out, which ends the section. What the plan said stays with the text when the note was written above it. */
function withoutNote(section: readonly string[], known?: GamePlanStage): Pick<GamePlanStage, 'body' | 'built'> {
  const inside = fencedLines(section);
  const linesOf = (text = '') => text.split('\n').map(line => line.trim()).filter(Boolean);
  const lost = linesOf(known?.body), noted = linesOf(known?.built);
  const start = section.findIndex((line, at) => !inside[at] && NOTE_LINE.test(line) && !lost.includes(line.trim()));
  if (start < 0) return { body: tidyBody(section) };
  const body = [...section.slice(0, start), ''], first = section[start]!.replace(NOTE_LINE, '');
  const found = (line: string) => { const at = lost.indexOf(line.trim()); return at >= 0 && lost.splice(at, 1).length > 0; };
  body.forEach(found);
  let note = section.slice(start + 1).filter(line => {
    if (line.trim() && !found(line)) return true;
    body.push(line);
    return !line.trim();
  });
  if (!body.some(line => PICTURES_LINE.test(line))) {
    // Below the note a plain number is the plan's, and any amount where the plan had one.
    const named = picturesSaid(known?.body ?? '').length > 0;
    const pictures = note.filter(line => PICTURES_LINE.test(line) && !noted.includes(line.trim()) && (named || gameStagePictures({ body: line }) !== null));
    body.push('', ...pictures);
    note = note.filter(line => !pictures.includes(line));
  }
  // What a screen still lacks is part of the note, also when it was written beside the line that names its picture.
  const planned = linesOf(known?.body), lacks = (line: string) => LACKS_LINE.test(line) && line.replace(LACKS_LINE, '').trim() !== '' && !planned.includes(line.trim());
  const built = tidyBody([first, ...note, ...body.filter(lacks)]);
  return { body: tidyBody(body.filter(line => !lacks(line))), ...(built ? { built } : {}) };
}

/**
 * Reads the file back. `base` is the plan as the app last wrote it: a stage that lost its
 * id is matched to it by title, then by number (`matchStages`). A stage that matches nothing
 * is new and gets an id from `newId`, whatever id the agent gave it. What stands in the text
 * of `base` is text here too, so a file nobody edited reads back as it was.
 */
export function readGamePlanFile(text: string, base: GamePlanDocument, newId: () => string): ReadGamePlanFileResult {
  if (CONFLICT.test(text)) return { document: null, problem: 'merge-conflict' };
  const own = new Set([base.about, base.rest, ...base.stages.flatMap(stage => [stage.body, stage.built ?? ''])].flatMap(part => part.split('\n')).map(line => line.trim()));
  const kept = withoutChanges(text.replace(/^\uFEFF/u, '').split(/\r?\n/u), own);
  // The list grows with the game, so only the plan's own text counts.
  if (kept.join('\n').length > GAME_PLAN_FILE_MAX_CHARS) return { document: null, problem: 'too-long' };
  const lines = kept.filter(line => !HOST_LINE.test(line)).map(line => line.replace(HOST_COMMENT, ''));
  const fenced = fencedLines(lines);

  let found: FoundStage[] = [];
  lines.forEach((line, at) => {
    if (fenced[at] || own.has(line.trim())) return;
    const stage = stageHeading(line);
    // A heading left with only its number is still that stage.
    if (stage) found.push({ ...stage, at, title: stage.title || base.stages.find(item => item.id === stage.id)?.title || tidyTitle(plain(line)) });
  });
  if (found.length) {
    const known = found[lastIndex(found, stage => Boolean(stage.id))] ?? found[0]!, { level } = known;
    let past = endOfStages(lines, known.at + 1);
    for (const stage of found) if (stage.at === past && stage.level <= level) past = endOfStages(lines, stage.at + 1);
    // With every mark lost, a stage the plan knows stays one even when a new stage took its number.
    const titles = new Set(found.some(stage => stage.id) ? [] : base.stages.map(stage => gameStageTitleKey(stage.title)));
    const surely = (stage: FoundStage) => stage.id !== null || (!stage.loose && (stage.number === null || titles.has(gameStageTitleKey(stage.title))));
    // `### Stage one: asleep` under a stage of the same number heads the first part of a list of its own, the phases of a boss for one, and so do the smaller headings with it.
    const smaller = (stage: FoundStage) => stage.level > level && !stage.id && stage.number !== null && !base.stages.some(item => gameStageTitleKey(item.title) === gameStageTitleKey(stage.title));
    if (found.some(stage => smaller(stage) && found.some(other => !smaller(other) && other.number === stage.number))) found = found.filter(stage => !smaller(stage));
    // Past the stages, `### Stage 1: 5 images` and `## New stage art` head lists of art. Only a clear heading of the stages' size with a number not seen yet is another stage there.
    found = found.filter(stage => surely(stage) || (stage.at < past ? stage.level <= level || !stage.loose : stage.level <= level && !stage.loose));
    found = found.filter((stage, i) => surely(stage) || stage.at < past || stage.number === null || !found.slice(0, i).some(other => other.number === stage.number));
    // An agent may add a stage the way the proposal writes one, on a plain line.
    const numbers = new Set(found.map(stage => stage.number));
    const until = endOfStages(lines, found.at(-1)!.at + 1);
    lines.slice(0, until).forEach((line, at) => {
      if (fenced[at] || HEADING.test(line) || at < found[0]!.at || own.has(line.trim())) return;
      const match = PROPOSED_STAGE.exec(plain(line));
      if (!match || numbers.has(Number(match[1]))) return;
      numbers.add(Number(match[1]));
      found.push({ at, id: null, number: Number(match[1]), title: tidyTitle(match[3]!), level: 0, loose: false });
    });
    found.sort((a, b) => a.at - b.at);
  }
  if (!found.length) return { document: null, problem: 'no-stages' };
  // The file also holds stages that wait to be dropped, which the app put back itself.
  if (found.length > Math.max(GAME_STAGE_MAX, base.stages.length)) return { document: null, problem: 'too-many-stages' };

  const rest: string[] = [];
  const sections = found.map((stage, i) => {
    const next = found[i + 1]?.at ?? lines.length;
    const end = Math.min(next, endOfStages(lines, stage.at + 1));
    // What follows a stage under a heading of its own belongs to no stage, wherever the agent put it.
    rest.push(...withoutRule(lines.slice(end, next)), '');
    return lines.slice(stage.at + 1, end);
  });
  const ids = matchStages(found.map((stage, i) => ({ ...stage, section: sections[i]! })), base);
  const stages = found.map(({ title }, i): GamePlanStage => ({ id: ids[i] ?? newId(), title, ...withoutNote(sections[i]!, base.stages.find(stage => stage.id === ids[i])) }));
  return {
    document: { locale: base.locale, about: tidy(lines.slice(0, found[0]!.at).join('\n')), stages, rest: tidy(rest.join('\n')) },
    problem: null,
  };
}

/** Two titles with the same key are the same title. */
export const gameStageTitleKey = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');

function matchStages(found: ReadonlyArray<FoundStage & { section: readonly string[] }>, base: GamePlanDocument): Array<string | null> {
  const free = new Map(base.stages.map((stage, i) => [stage.id, { title: gameStageTitleKey(stage.title), number: i + 1, stage }]));
  const ids: Array<string | null> = found.map(() => null);
  const claim = (matches: (stage: FoundStage & { section: readonly string[] }, id: string, known: { title: string; number: number; stage: GamePlanStage }) => boolean) => {
    found.forEach((stage, i) => {
      if (ids[i]) return;
      for (const [id, known] of free) if (matches(stage, id, known)) { ids[i] = id; free.delete(id); return; }
    });
  };
  const sameTitle = (stage: FoundStage, known: { title: string }) => known.title === gameStageTitleKey(stage.title);
  const sameBody = ({ section }: { section: readonly string[] }, { stage }: { stage: GamePlanStage }) => {
    const key = gameStageTitleKey(stage.body);
    return key !== '' && key === gameStageTitleKey(withoutNote(section, stage).body);
  };
  // A copied section carries its original's id: the one that also kept the title is the original.
  claim((stage, id, known) => stage.id === id && sameTitle(stage, known));
  // An agent that renumbers the headings often renumbers the marks with them, so what a stage says goes before its mark.
  claim((stage, _id, known) => sameTitle(stage, known));
  claim((stage, id, known) => stage.id === id && sameBody(stage, known));
  claim((stage, _id, known) => stage.id !== null && sameBody(stage, known));
  claim((stage, id) => stage.id === id);
  claim((stage, _id, known) => !stage.id && sameBody(stage, known));
  // Beside stages that are still known, one that has nothing of theirs is a new stage that took a
  // dropped one's number. Only a plan written anew goes by number alone.
  if (!ids.some(Boolean)) claim((stage, _id, known) => !stage.id && known.number === stage.number);
  return ids;
}

export type GamePlanChangeKind = 'add' | 'drop' | 'edit' | 'about' | 'rest' | 'order';

/** One side of a change. `order` lists stage ids in `text`. */
export interface GamePlanChangeText {
  title?: string;
  text: string;
}

export interface GamePlanPictures {
  /** Null when the stage named no number. */
  before: number | null;
  /** Null when the new amount is not one plain number; `said` then has the words of the plan. */
  after: number | null;
  said?: string;
}

export interface GamePlanDifference {
  kind: GamePlanChangeKind;
  stageId: string | null;
  /** The stage's title, as it now reads. Empty for a change to no single stage. */
  title: string;
  before: GamePlanChangeText | null;
  after: GamePlanChangeText | null;
  /** The stage it follows; null when it comes first. For `add` and `drop`. */
  place?: string | null;
  /** Set when the stage now asks for more pictures than before, or for an amount the app cannot compare. */
  pictures?: GamePlanPictures;
}

/** A first number on a stage that named none counts as more: the user approved no pictures there. So does a new amount that is not one plain number. */
export function moreGamePictures(before: string, after: string): GamePlanPictures | null {
  const had = gameStagePictures({ body: before }), has = gameStagePictures({ body: after });
  if (has !== null) return has > (had ?? 0) ? { before: had, after: has } : null;
  const said = picturesSaid(after).join(' + ');
  return said && said !== picturesSaid(before).join(' + ') ? { before: had, after: null, said } : null;
}

export const gameStageText = (stage: Pick<GamePlanStage, 'title' | 'body'>): GamePlanChangeText => ({ title: stage.title, text: stage.body });

export function sameGamePlanText(a: GamePlanChangeText | null, b: GamePlanChangeText | null): boolean {
  const key = (side: GamePlanChangeText | null) => side && JSON.stringify([side.title ?? '', side.text].map(part => part.replace(/\s+/gu, ' ').trim()));
  return key(a) === key(b);
}

/** What the plan says now that it did not say before. `Built:` notes are not changes to the plan. */
export function compareGamePlans(before: GamePlanDocument, after: GamePlanDocument): GamePlanDifference[] {
  const differences: GamePlanDifference[] = [];
  const text = (kind: 'about' | 'rest') => {
    const sides = { before: { text: before[kind] }, after: { text: after[kind] } };
    if (!sameGamePlanText(sides.before, sides.after)) differences.push({ kind, stageId: null, title: '', ...sides });
  };
  text('about');
  const old = new Map(before.stages.map(stage => [stage.id, stage]));
  const now = new Map(after.stages.map(stage => [stage.id, stage]));
  after.stages.forEach((stage, i) => {
    const previous = old.get(stage.id);
    if (!previous) {
      differences.push({ kind: 'add', stageId: stage.id, title: stage.title, before: null, after: gameStageText(stage), place: after.stages[i - 1]?.id ?? null });
      return;
    }
    if (sameGamePlanText(gameStageText(previous), gameStageText(stage))) return;
    const pictures = moreGamePictures(previous.body, stage.body);
    differences.push({ kind: 'edit', stageId: stage.id, title: stage.title, before: gameStageText(previous), after: gameStageText(stage),
      ...(pictures ? { pictures } : {}) });
  });
  before.stages.forEach((stage, i) => {
    if (!now.has(stage.id)) {
      differences.push({ kind: 'drop', stageId: stage.id, title: stage.title, before: gameStageText(stage), after: null, place: before.stages[i - 1]?.id ?? null });
    }
  });
  const order = (plan: GamePlanDocument, other: ReadonlyMap<string, unknown>) => plan.stages.map(stage => stage.id).filter(id => other.has(id)).join(' ');
  const sides = { before: { text: order(before, now) }, after: { text: order(after, old) } };
  if (sides.before.text !== sides.after.text) differences.push({ kind: 'order', stageId: null, title: '', ...sides });
  text('rest');
  return differences;
}

/** Only these need the user's yes: another stage, one stage less, or more pictures than the approved plan has. */
export function gamePlanChangeNeedsApproval(difference: Pick<GamePlanDifference, 'kind' | 'pictures'>): boolean {
  return difference.kind === 'add' || difference.kind === 'drop' || Boolean(difference.pictures);
}
