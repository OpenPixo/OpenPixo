// The places, story moments and big moment a plan promises, and which of them a playtest has seen.
//
// 夏令营 (r1, 2026-12-29) told its player that everyone grows antlers at the ritual. The game had none, and its
// check of that evening never pressed a key of the ritual. The biggest combination of 消除 was its weakest
// screen, and nobody had ever looked at it. Every playtest had passed. So OpenPixo keeps its own list: what the
// plan names, beside the picture a playtest took of it. It tells, and never holds a stage back.
import { gameStageTitleKey, type GameScreenTarget } from './game-plan-file.js';
import { approvedGameStages, type GamePlanView, type GameStageState, type GameStageView } from './game-plan-record.js';
import { FENCE, fencedLines, HEADING, plain } from './game-plan-reply.js';
import { PRODUCT_CLI_NAME } from '../product.js';
import type { GamePlaytestBurst } from './game-playtest-burst.js';
import type { GamePlaytestStep, GameVerifyScreenshot } from './game-project.js';

export const GAME_MOMENT_LIMITS = { name: 80, claim: 200, text: 400, perPlan: 60, perPicture: 4, perPlaytest: 40, told: 6 } as const;

/** One promise of the plan's "The whole game", with the stage that builds it. */
export interface GameMoment {
  stageId: string;
  name: string;
  /** What the plan says happens there, for whoever looks at the picture. */
  text: string;
  /** Pictures of the project the plan names for it. */
  pictures: string[];
  /** The one the player waits for. */
  big?: true;
}

/** What a script step or a player says its picture shows. `picture` is the name of the capture or burst. */
export interface GameMomentClaim { moment: string; picture: string }

/** A picture a playtest took, as the daemon keeps it. */
export interface GameMomentSighting {
  /** What the script or the player called it. Absent: only the picture's name, or the picture it was put beside, can say. */
  moment?: string;
  /** The name of the capture or burst. */
  picture: string;
  /** The picture of the project a capture was put beside. */
  compared?: string;
  image: GameVerifyScreenshot;
  /** When the playtest was registered, in milliseconds since the epoch. All pictures of one playtest share it. */
  at: number;
}

/** What the daemon kept of a game's playtests. `at` is the newest one, also when it showed no moment. */
export interface GameMomentSightings { at: number; sightings: GameMomentSighting[]; /** The maps a hero was sent through. */ walked?: string[] }

export interface GameMomentView extends GameMoment {
  /** Its stage's place among the approved ones, and how far that is. */
  stage: number;
  state: GameStageState;
  /** The newest picture a playtest took of it. Absent: none has. */
  seen?: Pick<GameMomentSighting, 'picture' | 'image' | 'at'>;
}

/** GET /api/projects/:id/game/moments, `pixo game moments`. */
export interface GameMomentsResponse {
  /** In the order of the plan. Empty for a plan without "The whole game". */
  moments: GameMomentView[];
  /** A playtest has run since OpenPixo keeps this list. Before that, "not seen" says nothing about the game. */
  tracked: boolean;
  /** The number of the stage being built or tried. Null once all are finished. */
  currentStage: number | null;
  /** What no playtest has seen of the stage being built or tried, the big moment first. Empty while nothing is tracked. */
  unseen: string[];
  /** Names the newest playtest gave that the plan does not have. */
  unknown: string[];
  /** What nobody has tried of the places the game has maps for, one sentence each. */
  places?: string[];
}

const WHOLE_GAME = /^(?:the\s+)?(?:whole|full|entire)\s+game\b|^(?:整个|整款|完整)\s*游戏/iu;
const STAGE_NUMBER = /(?:\bstages?|阶段)[\s*]*(\d{1,2})|第\s*(\d{1,2})\s*个?\s*阶段/iu;
const STAGE_HEAD = /^(?:stages?|built in|made in|(?:制作|所在|所属|出现)?阶段|制作)$/iu;
const PICTURE = /[\p{L}\p{N}_@%./\\-]+\.(?:png|jpe?g|webp)\b/giu;
const LINK = /\[([^\]]*)\]\(([^)]*)\)/gu;
const BIG = /\bbig(?:gest)?[\s_-]*(?:moment|scene|fight|combination)|\bbiggest\b|\bclimax|高潮|大场面|大场景|最大的?(?:场面|时刻|爆发)|重头戏/iu;
/** A head over what follows it, or a line about the story as a whole. Neither is a moment. */
const GENERIC = /^(?:(?:all\s+|the\s+)?(?:places?|locations?|maps?|levels?|areas?|rooms?|screens?|story|story\s+moments?|moments?|plot|scenes?|dialogue|length|playtime|duration|progress|difficulty|controls?|saving|characters?|enemies|items?)|(?:所有|全部|主要)?(?:地点|场景|地图|关卡|区域|故事|剧情|剧情时刻|故事时刻|世界故事|时刻|对话|时长|游戏时长|难度|操作|存档|进度|角色|敌人|道具))(?:\s*(?:and|&|\+|\/|、|与|和)\s*.{1,20})?$/iu;
const NOTHING = /^\W*(?:no\b|none\b|没有|无)/iu;
const STORY_PREFIX = /^(?:story(?:\s+moments?)?|剧情|故事|故事时刻|剧情时刻)\s*\d{0,2}\s*(?:—|–|-|·|[:：])\s*/iu;
const BRACKETS = /\s*[(（]([^()（）]*)[)）]/gu;

/** The pictures a line names. A link that shows a name says it once, whatever path of this PC is behind it. */
function picturesOf(line: string): string[] {
  const said = line.replace(LINK, (_, shown: string, to: string) => ` ${new RegExp(PICTURE).test(shown) ? shown : to} `);
  return [...new Set([...said.matchAll(PICTURE)].map(match => match[0].replaceAll('\\', '/').replace(/^\.\//u, '')))];
}

/** `town.png` in one line of a plan and `references/town.png` in another are one picture. */
function samePicture(a: string, b: string): boolean {
  const [long, short] = (a.length < b.length ? [b, a] : [a, b]).map(path => path.toLowerCase());
  return long === short || long!.endsWith(`/${short}`);
}

const words = (text: string) => plain(text).replace(/[`*]+/gu, '').replace(/\s+/gu, ' ').trim();

/** `**The launch (升空)** — everyone counts` as its name and the rest, or null for a line that names nothing. */
function nameAndText(line: string): { name: string; text: string } | null {
  const body = line.replace(/^\s*(?:[-*+]\s+|\d{1,2}[.)、]\s*)/u, '').trim();
  const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)\s*(.*)$/u.exec(body);
  // A bracket between the name and its separator describes the name: `**Gate** (1 screen wide): …`.
  if (bold && bold[1]!.length <= GAME_MOMENT_LIMITS.name * 2) {
    return { name: bold[1]!, text: bold[2]!.replace(/^(?:[(（][^()（）]*[)）])?\s*(?:[:：]|—+|–|-(?=\s)|　)?\s*/u, bracket => bracket.replace(/\s*(?:[:：]|—+|–|-)?\s*$/u, ' ')).trim() };
  }
  let depth = 0, code = false;
  for (let at = 0; at < body.length && at <= GAME_MOMENT_LIMITS.name * 2; at++) {
    const char = body[at]!;
    if (char === '`') code = !code;
    if (code) continue;
    if ('(（「“'.includes(char)) depth++;
    else if (')）」”'.includes(char)) depth = Math.max(0, depth - 1);
    if (depth || at === 0) continue;
    // `23:48` is a time, and `well-lit` one word.
    const cut = char === '：' ? 1 : char === ':' && !/^\d/u.test(body.slice(at + 1)) ? 1 : /^(?:——|—|–)/u.test(body.slice(at)) ? /^—+|^–/u.exec(body.slice(at))![0].length
      : /^\s-\s/u.test(body.slice(at)) ? 3 : 0;
    if (cut) return { name: body.slice(0, at), text: body.slice(at + cut).trim() };
  }
  return null;
}

function moment(name: string, text: string, line: string): (Omit<GameMoment, 'stageId'>) | null {
  const pictures = picturesOf(line);
  const clean = words(name).replace(/\s*[:：]$/u, '').replace(STORY_PREFIX, '');
  // `开场（渡鸦镇）` is called by both names, and shown by the first.
  const shown = clean.replace(BRACKETS, '').trim() || clean;
  if (!shown || shown.length > GAME_MOMENT_LIMITS.name || !/[\p{L}\p{N}]/u.test(shown) || GENERIC.test(shown) && !(pictures.length && !NOTHING.test(text))) return null;
  return { name: shown, text: words(text).slice(0, GAME_MOMENT_LIMITS.text), pictures, ...(BIG.test(clean) ? { big: true as const } : {}) };
}

function wholeGameLines(plan: { about: string; rest: string }): string[] {
  for (const part of [plan.about, plan.rest]) {
    const lines = part.split(/\r?\n/u), fenced = fencedLines(lines);
    const title = (line: string) => HEADING.exec(line)?.[2] ?? /^\s*\*\*([^*]+)\*\*\s*[:：]?\s*$/u.exec(line)?.[1];
    const from = lines.findIndex((line, at) => !fenced[at] && WHOLE_GAME.test(words(title(line) ?? '')));
    if (from < 0) continue;
    const level = HEADING.exec(lines[from]!)?.[1]!.length ?? 6;
    const end = lines.findIndex((line, at) => at > from && !fenced[at] && (HEADING.exec(line)?.[1]!.length ?? 9) <= level);
    return lines.slice(from + 1, end < 0 ? undefined : end).filter((line, at) => !fenced[from + 1 + at] && !FENCE.test(line));
  }
  return [];
}

const cells = (row: string) => row.trim().replace(/^\||\|$/gu, '').split('|').map(cell => cell.trim());
const stageNumber = (text: string) => { const found = STAGE_NUMBER.exec(text); return found ? Number(found[1] ?? found[2]) : null; };

/**
 * What the approved plan promises, from the lines of "The whole game" / "整个游戏": one per place and story moment,
 * each with its stage. Agents write them as a list, as plain lines or as a table, in either language. A line that
 * names no stage is a note, unless the plan has only one stage and none of its lines names it. A big moment that a
 * stage has as a screen of its own, and the section left out, is added. A plan without the section promises nothing here.
 */
export function gamePlanMoments(plan: { about: string; rest: string; stages: ReadonlyArray<{ id: string; screens: readonly GameScreenTarget[] }> }): GameMoment[] {
  const lines = wholeGameLines(plan), { stages } = plan;
  if (!lines.length || !stages.length) return [];
  const found: Array<Omit<GameMoment, 'stageId'> & { number: number | null }> = [];
  let column = -1, table = false;
  for (const line of lines) {
    if (!line.trim() || HEADING.test(line)) { table = false; continue; }
    if (line.trim().startsWith('|')) {
      const row = cells(line);
      if (!table) { table = true; column = row.findIndex(cell => STAGE_HEAD.test(words(cell))); continue; }
      if (row.every(cell => /^:?-*:?$/u.test(cell))) continue;
      const number = column < 0 ? stageNumber(line) : Number(/\d{1,2}/u.exec(row[column] ?? '')?.[0] ?? NaN);
      const said = moment(row[0]!, row.filter((_, at) => at !== 0 && at !== column).join(' · '), line);
      if (said) found.push({ ...said, number: number && Number.isFinite(number) ? number : null });
      continue;
    }
    table = false;
    const said = nameAndText(line), made = said?.text ? moment(said.name, said.text, line) : null;
    if (made) found.push({ ...made, number: stageNumber(line) });
  }
  const only = stages.length === 1 && found.every(item => item.number === null) ? stages[0]! : null;
  const list: GameMoment[] = [];
  const add = (item: GameMoment) => {
    const same = list.find(other => gameStageTitleKey(other.name) === gameStageTitleKey(item.name));
    if (!same && list.length < GAME_MOMENT_LIMITS.perPlan) list.push(item);
  };
  for (const { number, ...item } of found) {
    const stage = only ?? (number === null ? undefined : stages[number - 1]);
    if (stage) add({ stageId: stage.id, ...item });
  }
  if (!list.length) return [];
  for (const stage of stages) {
    for (const screen of stage.screens.filter(item => BIG.test(item.name) || BIG.test(item.target))) {
      // A place that names every picture of the game says nothing about this one.
      const told = list.filter(item => (item.big || item.pictures.length === 1) && item.pictures.some(picture => samePicture(picture, screen.target)));
      for (const item of told) item.big = true;
      if (!told.length) add({ stageId: stage.id, name: screen.name.slice(0, GAME_MOMENT_LIMITS.name), text: '', pictures: [screen.target], big: true });
    }
  }
  return stages.flatMap(stage => list.filter(item => item.stageId === stage.id));
}

/** `"moment"` of a capture or burst: a name, or a few when one picture shows them all. */
export function parseGameMoment(value: unknown, wrong: (why: string) => never): string | string[] {
  const names = Array.isArray(value) ? value : [value];
  if (!names.length || names.length > GAME_MOMENT_LIMITS.perPicture || names.some(name => typeof name !== 'string' || !name.trim() || name.length > GAME_MOMENT_LIMITS.claim)) {
    return wrong(`"moment" is the plan's name for what the picture shows, such as "The launch", or a list of up to ${GAME_MOMENT_LIMITS.perPicture}. \`${PRODUCT_CLI_NAME} game moments\` lists them.`);
  }
  return typeof value === 'string' ? value.trim() : (names as string[]).map(name => name.trim());
}

/** Everything a playtest says its pictures show: the steps of its script, and the bursts its player asked for. */
export function gameMomentClaims(script: readonly GamePlaytestStep[], bursts: readonly GamePlaytestBurst[] = []): GameMomentClaim[] {
  return [...script, ...bursts].flatMap(step => {
    const picture = 'capture' in step ? step.capture : 'burst' in step ? step.burst : null;
    const { moment } = step as { moment?: string | string[] };
    return picture === null || !moment ? [] : [moment].flat().map(name => ({ moment: name, picture }));
  }).slice(0, GAME_MOMENT_LIMITS.perPlaytest);
}

/** Claims from outside, or null when they are not some. */
export function checkedGameMomentClaims(value: unknown): GameMomentClaim[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > GAME_MOMENT_LIMITS.perPlaytest) return null;
  const claims = value.map(item => item as Partial<GameMomentClaim> | null);
  if (claims.some(claim => typeof claim?.moment !== 'string' || !claim.moment.trim() || claim.moment.length > GAME_MOMENT_LIMITS.claim
    || typeof claim.picture !== 'string' || !/^[\w-]{1,64}$/u.test(claim.picture))) return null;
  return claims.map(claim => ({ moment: claim!.moment!, picture: claim!.picture! }));
}

const nameKey = (name: string) => gameStageTitleKey(name.replace(/^(?:the|a|an)\s+/iu, ''));

/**
 * The moments a picture shows. A name given for it decides alone. Without one, only what cannot mean anything else
 * counts: a picture called like the moment, or put beside the one picture the plan names for it. A label such as
 * `boss` stays unread, because "seen" is believed.
 */
function shownMoments(moments: readonly GameMoment[], { moment, picture, compared }: GameMomentSighting): GameMoment[] {
  const called = (name: string) => moments.filter(item => nameKey(item.name) === nameKey(name));
  if (moment !== undefined) {
    const same = called(moment);
    if (same.length) return same;
    // `Story — Awakening the blade (night two)` still names one of them, and so does `last evening`.
    const key = nameKey(moment), near = moments.filter(item => key.length > 1 && (key.includes(nameKey(item.name)) || nameKey(item.name).includes(key)));
    return near.length === 1 ? near : [];
  }
  const same = called(picture);
  if (same.length || !compared) return same;
  const beside = moments.filter(item => item.pictures.some(path => samePicture(path, compared)));
  const fewest = Math.min(...beside.map(item => item.pictures.length)), own = beside.filter(item => item.pictures.length === fewest);
  return own.length === 1 ? own : [];
}

/** The plan's moments beside what playtests saw of them. `kept` is null while no playtest was registered. */
export function gameMomentsOf(view: Pick<GamePlanView, 'about' | 'rest' | 'currentStageId'> & { stages: readonly GameStageView[] }, kept: GameMomentSightings | null): GameMomentsResponse {
  const stages = approvedGameStages({ stages: [...view.stages] });
  const found = gamePlanMoments({ about: view.about, rest: view.rest, stages });
  const seen = new Map<GameMoment, GameMomentSighting>(), unknown = new Set<string>();
  for (const sighting of kept?.sightings ?? []) {
    const shown = shownMoments(found, sighting);
    if (!shown.length && sighting.moment !== undefined && sighting.at === kept!.at) unknown.add(sighting.moment);
    for (const moment of shown) if ((seen.get(moment)?.at ?? 0) <= sighting.at) seen.set(moment, sighting);
  }
  const moments = found.map((moment): GameMomentView => {
    const stage = stages.find(item => item.id === moment.stageId)!, sight = seen.get(moment);
    return { ...moment, stage: stage.number!, state: stage.state, ...(sight ? { seen: { picture: sight.picture, image: sight.image, at: sight.at } } : {}) };
  });
  // During the turn that begins a stage its state is still `todo`, and that turn often builds all of it.
  const open = kept ? moments.filter(moment => !moment.seen && moment.stageId === view.currentStageId) : [];
  return { moments, tracked: kept !== null, currentStage: stages.find(stage => stage.id === view.currentStageId)?.number ?? null, unseen: [...open.filter(moment => moment.big), ...open.filter(moment => !moment.big)].map(moment => moment.name),
    unknown: found.length ? [...unknown] : [] };
}

/** The last lines of a playtest or a verification. None when there is nothing to say. */
export function gameMomentLines({ unseen, unknown, places = [] }: Pick<GameMomentsResponse, 'unseen' | 'unknown' | 'places'>): string[] {
  const more = unseen.length - GAME_MOMENT_LIMITS.told;
  return [
    ...(unknown.length ? [`Not in the plan by that name: ${unknown.join(', ')}. \`${PRODUCT_CLI_NAME} game moments\` lists the names.`] : []),
    ...(unseen.length ? [`Not seen in a playtest yet: ${unseen.slice(0, GAME_MOMENT_LIMITS.told).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`,
      `Play one with its own keys, and name it where you picture it: {"capture":"picture-name","moment":${JSON.stringify(unseen[0])}}`] : []),
    ...places,
  ];
}
