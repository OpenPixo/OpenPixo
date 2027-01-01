/**
 * Treatments for what a game tells about a fight: numbers for a hit, a bar or hearts for health. A creator looks at one in a
 * small made-up fight, puts it into the game as files that can be edited, and sees afterwards what a playtest showed of it.
 *
 * The code and the presets live in `game-sdk/openpixo-hud`. `/api/projects/:id/game/hud` and `pixo game hud` share these shapes.
 */
import { isHealthField } from './game-course.js';
import type { GameEngineId, GamePlaytestReport } from './game-project.js';

export const GAME_HUD_PARTS = ['damage-numbers', 'health-bar', 'hearts'] as const;
export type GameHudPart = typeof GAME_HUD_PARTS[number];
export const GAME_HUD_LANGUAGES = ['en', 'zh'] as const;
export type GameHudText = Record<typeof GAME_HUD_LANGUAGES[number], string>;
export type GameHudStyle = Record<string, number | boolean | string>;
/** The folder of settings that the game reads, beside its other data. */
export const GAME_HUD_DIR = 'hud';

export interface GameHudPreset {
  id: string;
  part: GameHudPart;
  name: GameHudText;
  intent: GameHudText;
  /** What it is good at, and when it fails. */
  tradeoff: GameHudText;
  warning: GameHudText;
  engines: GameEngineId[];
  /** The made-up fight that shows it best. */
  scenario: string;
  style: GameHudStyle;
}
export interface GameHudScenario { id: string; name: GameHudText }
/** `game-sdk/openpixo-hud/presets.json`. A higher version means that the files of every preset may have changed. */
export interface GameHudManifest { version: number; presets: GameHudPreset[]; scenarios: GameHudScenario[] }

/** What may stand in the settings of a part, with the least and the most. Anything else in the file belongs to the game. */
export const GAME_HUD_STYLES: Record<GameHudPart, Record<string, readonly [number, number] | 'yes-no' | readonly string[]>> = {
  'damage-numbers': {
    shows: ['hp-lost', 'raw', 'shield-lost'], mergeMs: [0, 1000], lifetimeMs: [200, 5000], maxVisible: [0, 60], risePx: [0, 200], spreadPx: [0, 200],
    popMs: [0, 500], popScale: [1, 3], criticalScale: [1, 4], compactFrom: [1000, 1e9], reducedMotion: 'yes-no',
  },
  'health-bar': { trail: 'yes-no', holdMs: [0, 3000], drainMs: [0, 3000], healMs: [0, 3000], dangerAt: [0, 1], pulseHz: [0, 3], reducedMotion: 'yes-no' },
  hearts: { trail: 'yes-no', holdMs: [0, 3000], drainMs: [0, 3000], healMs: [0, 3000], dangerAt: [0, 1], pulseHz: [0, 3], perHeart: [1, 100], reducedMotion: 'yes-no' },
};

/** What is wrong with the settings of a part, in plain words. Empty when a game can use them. */
export function gameHudStyleFaults(part: GameHudPart, style: unknown): string[] {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return ['The settings are not a JSON object.'];
  const given = style as Record<string, unknown>;
  return Object.entries(GAME_HUD_STYLES[part]).flatMap(([name, may]) => {
    const value = given[name];
    if (may === 'yes-no') return typeof value === 'boolean' ? [] : [`${name} must be true or false.`];
    if (typeof may[0] === 'string') return (may as readonly string[]).includes(value as string) ? [] : [`${name} must be one of ${may.join(', ')}.`];
    const [least, most] = may as readonly [number, number];
    return typeof value === 'number' && value >= least && value <= most ? [] : [`${name} must be a number from ${least} to ${most}.`];
  });
}

const plainId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(value);
const text = (value: unknown): value is GameHudText => Boolean(value) && typeof value === 'object' && GAME_HUD_LANGUAGES.every(language => { const one = (value as Record<string, unknown>)[language]; return typeof one === 'string' && one.length > 0 && one.length <= 300; });

/** Throws when the bundled presets are broken, and names what. */
export function checkedGameHudManifest(value: unknown): GameHudManifest {
  const { version, presets, scenarios } = (value ?? {}) as Partial<GameHudManifest>;
  if (!Number.isInteger(version) || version! < 1 || !Array.isArray(presets) || !Array.isArray(scenarios)) throw new Error('The HUD presets cannot be read.');
  const scenarioIds = new Set(scenarios.map(one => one.id)), ids = new Set<string>();
  for (const one of scenarios) if (!plainId(one.id) || !text(one.name)) throw new Error(`The HUD scenario ${String(one.id)} is not complete.`);
  for (const one of presets) {
    if (!plainId(one.id) || ids.has(one.id) || !GAME_HUD_PARTS.includes(one.part) || ![one.name, one.intent, one.tradeoff, one.warning].every(text) || !Array.isArray(one.engines) || !one.engines.length || !scenarioIds.has(one.scenario)) throw new Error(`The HUD preset ${String(one.id)} is not complete.`);
    const faults = gameHudStyleFaults(one.part, one.style);
    if (faults.length) throw new Error(`The HUD preset ${one.id}: ${faults.join(' ')}`);
    ids.add(one.id);
  }
  return { version: version!, presets, scenarios };
}

/** What a part needs from the game before it shows anything. Copied files alone connect nothing. */
export type GameHudNeed = 'accepted-hit-event' | 'health-event' | 'game-clock' | 'target-place' | 'restart';

/** What is in the game already. `edited`: somebody changed the file, so it is theirs now. */
export type GameHudFileState = 'missing' | 'current' | 'outdated' | 'edited';
export interface GameHudInstalled {
  part: GameHudPart;
  /** The preset named in the settings. */
  preset: string | null;
  /** The settings file, and the code file that draws. */
  style: { file: string; state: GameHudFileState };
  code: { file: string; state: GameHudFileState };
  /** What is wrong with the settings. */
  faults: string[];
  /** Whether another source file of the game mentions the code. That is no proof that it works. */
  used: boolean;
}

/** GET `/presets` */
export interface GameHudPresetsResponse {
  engine: GameEngineId;
  version: number;
  /** Only what this game's engine can show. Empty for the others, which keep the written guides. */
  presets: (GameHudPreset & { needs: GameHudNeed[] })[];
  scenarios: GameHudScenario[];
  installed: GameHudInstalled[];
  limits: typeof GAME_HUD_STYLES;
  /** Set when the last `apply` can still be taken back. */
  undo: GameHudUndoable | null;
  /** What the newest playtest of the game showed, whoever started it. `changedSince`: the game has changed after it. */
  playtest: { atMs: number; changedSince: boolean; evidence: GameHudEvidence } | null;
}

export const GAME_HUD_PREVIEW = { presets: 3, width: 480, height: 320, stepMs: 1000 / 60, moments: 12, seed: 7 } as const;
/** POST `/preview`. Reads and draws only. */
export interface GameHudPreviewRequest {
  /** One to three presets, side by side in the same fight. `current` stands for the settings in the game. */
  presets: string[];
  scenario?: string;
  reducedMotion?: boolean;
  language?: keyof GameHudText;
  /** Also draw the moments into one PNG. */
  picture?: boolean;
}
export interface GameHudPreviewSide { preset: string; part: GameHudPart; name: GameHudText; style: GameHudStyle }
/** One look at the fight. Every number here comes from the code that the game gets. */
export interface GameHudPreviewMoment {
  atMs: number;
  /** Why this moment: `start`, `hit`, `lifting`, `settled` or `end`. */
  why: 'start' | 'hit' | 'lifting' | 'settled' | 'end';
  bodies: { id: string; hp: number; max: number }[];
  sides: { texts: { target: string; text: string }[]; bar?: { fill: number; trail: number; text: string } }[];
}
export interface GameHudPreviewResponse {
  /** A made-up fight, never the game. Only a playtest of the game shows whether it fits. */
  fixture: true;
  scenario: string;
  seed: number;
  durationMs: number;
  stepMs: number;
  size: { width: number; height: number };
  sides: GameHudPreviewSide[];
  moments: GameHudPreviewMoment[];
  /** A whole page that plays it, with its own controls. Show it in a frame that only allows scripts. */
  page: string;
  /** The moments side by side, PNG as base64. */
  picture?: string;
}

/** POST `/apply` */
export interface GameHudApplyRequest {
  preset: string;
  /** Only say what would change. */
  dryRun?: boolean;
  /** Take the settings of the preset even though somebody edited those in the game. Code that somebody edited is never replaced. */
  replaceStyle?: boolean;
}
export interface GameHudFileChange {
  file: string;
  role: 'code' | 'style';
  /** `kept`: somebody edited it, so it was left alone. */
  change: 'added' | 'updated' | 'unchanged' | 'kept';
  /** Lines that change, as in a unified diff. Empty when none do, and shortened when there are very many. */
  diff: string;
}
export interface GameHudUndoable { id: string; preset: string; atMs: number; files: string[] }
export interface GameHudApplyResponse {
  preset: string;
  part: GameHudPart;
  version: number;
  dryRun: boolean;
  files: GameHudFileChange[];
  needs: GameHudNeed[];
  used: boolean;
  /** What is left to do in the game, for an agent or a programmer. */
  steps: string[];
  /** How the code is connected, in the game's own engine and language. */
  example: string;
  undo: GameHudUndoable | null;
}
/** POST `/undo`. Takes back what the last `apply` wrote, unless somebody changed it since. With an `id` only when that was the last one. */
export interface GameHudUndoRequest { id?: string }
export interface GameHudUndoResponse { preset: string; files: { file: string; change: 'removed' | 'restored' | 'kept' }[] }

export function parseGameHudPreviewRequest(value: unknown): GameHudPreviewRequest {
  const { presets, scenario, reducedMotion, language, picture } = (value ?? {}) as Partial<GameHudPreviewRequest>;
  if (!Array.isArray(presets) || !presets.length || presets.length > GAME_HUD_PREVIEW.presets || !presets.every(plainId) || new Set(presets).size !== presets.length) throw new Error(`Name one to ${GAME_HUD_PREVIEW.presets} different HUD presets.`);
  if (scenario !== undefined && !plainId(scenario)) throw new Error('There is no such scenario.');
  if (language !== undefined && !GAME_HUD_LANGUAGES.includes(language)) throw new Error(`The language is one of ${GAME_HUD_LANGUAGES.join(', ')}.`);
  for (const [name, flag] of Object.entries({ reducedMotion, picture })) if (flag !== undefined && typeof flag !== 'boolean') throw new Error(`${name} must be true or false.`);
  return { presets: [...presets], ...(scenario ? { scenario } : {}), ...(reducedMotion ? { reducedMotion } : {}), ...(language ? { language } : {}), ...(picture ? { picture } : {}) };
}

export function parseGameHudApplyRequest(value: unknown): GameHudApplyRequest {
  const { preset, dryRun, replaceStyle } = (value ?? {}) as Partial<GameHudApplyRequest>;
  if (!plainId(preset) || preset === 'current') throw new Error('Name one HUD preset.');
  for (const [name, flag] of Object.entries({ dryRun, replaceStyle })) if (flag !== undefined && typeof flag !== 'boolean') throw new Error(`${name} must be true or false.`);
  return { preset, ...(dryRun ? { dryRun } : {}), ...(replaceStyle ? { replaceStyle } : {}) };
}

export function parseGameHudUndoRequest(value: unknown): GameHudUndoRequest {
  const { id } = (value ?? {}) as GameHudUndoRequest;
  if (id !== undefined && (typeof id !== 'string' || !id || id.length > 100)) throw new Error('The id of what to take back must be text.');
  return id === undefined ? {} : { id };
}

/**
 * What a playtest showed of the numbers and the health, kept apart: what was seen, what looks wrong, and what nobody saw.
 * It is no score, and it leaves the look to somebody who opens the pictures. A missed attack and a broken camera both end as
 * `unobserved`, never as a pass.
 */
export type GameHudOutcome = 'mismatch' | 'agrees' | 'unobserved';
export type GameHudSeen =
  /** A health field of the game's own state fell or rose. */
  | { kind: 'health'; field: string; from: number; to: number; atMs: number }
  /** Numbers that popped up said what was lost. */
  | { kind: 'numbers-fit'; fits: number; times: number }
  /** What the code from OpenPixo says it has shown. */
  | { kind: 'labels'; text: string }
  /** `ref` opens the picture, where the playtest kept it. */
  | { kind: 'film'; name: string; pictures: number; ref?: string };
export type GameHudSuspicion =
  | { kind: 'wrong-number'; field: string; shown: number; took: number; atMs: number; wrong: number; times: number }
  /** Only once. It may belong to something else. */
  | { kind: 'odd-number'; field: string; shown: number; took: number; atMs: number }
  | { kind: 'labels-dropped'; dropped: number }
  | { kind: 'labels-moved'; moved: number };
export type GameHudMissing = 'no-playtest' | 'no-pictures' | 'no-watch' | 'no-health' | 'no-hit' | 'no-numbers' | 'other-amount' | 'no-film';
export interface GameHudEvidence { outcome: GameHudOutcome; observed: GameHudSeen[]; suspected: GameHudSuspicion[]; missing: GameHudMissing[] }

/** The one field a game adds to `openpixoState()` with `labels.report()`. */
const LABELS = /^active (\d+)\/(\d+) peak (\d+) dropped (\d+) moved (\d+)(?: lost ([\d.]+) healed ([\d.]+))?/;
const HEALTH_CHANGES = 6;

/**
 * Also takes the short form that an agent reads, which leaves out empty lists. `shows` is what the game's own settings say a
 * number means: one that leaves out the armour on purpose is not wrong because less health was lost.
 */
export function gameHudEvidence(playtest: Partial<GamePlaytestReport> | null | undefined, shows: unknown = 'hp-lost'): GameHudEvidence {
  const observed: GameHudSeen[] = [], suspected: GameHudSuspicion[] = [], missing: GameHudMissing[] = [];
  if (!playtest || playtest.reasonCode) return { outcome: 'unobserved', observed, suspected, missing: ['no-playtest'] };
  const { watch, bursts = [], frames = [], overview } = playtest, compared = shows === 'hp-lost', wrongs = compared ? watch?.numbers ?? [] : [], told = compared ? watch?.told : undefined, states = (playtest.states ?? []).filter(one => one.state);
  if (!frames.length && !overview) missing.push('no-pictures');

  const lines = new Map<string, [number, number][]>();
  for (const { atMs, state } of states) for (const [field, value] of Object.entries(state)) {
    if (typeof value === 'number' && isHealthField(field, value, name => state[name])) lines.set(field, [...lines.get(field) ?? [], [atMs, value]]);
  }
  const changes = [...lines].flatMap(([field, points]) => points.flatMap(([atMs, to], i) => i && points[i - 1]![1] !== to ? [{ kind: 'health' as const, field, from: points[i - 1]![1], to, atMs }] : [])).sort((a, b) => a.atMs - b.atMs);
  observed.push(...changes.slice(0, HEALTH_CHANGES));
  // Somebody looked at the state about once a second, and the watcher at every step. Without either, nobody knows what the game says of its health.
  if (states.length && !watch?.told) {
    if (!lines.size) missing.push('no-health');
    else if (!changes.some(({ from, to }) => to < from)) missing.push('no-hit');
  }

  if (!watch) missing.push('no-watch');
  else if (!compared) missing.push('other-amount');
  else {
    for (const { field, times, wrong, shown, took, atMs } of wrongs) suspected.push({ kind: 'wrong-number', field, shown, took, atMs, wrong, times });
    if (told?.fits) observed.push({ kind: 'numbers-fit', fits: told.fits, times: told.times });
    if (told?.off && !wrongs.length) suspected.push({ kind: 'odd-number', ...told.off });
    if (!told) missing.push('no-numbers');
  }

  let last: RegExpExecArray | null = null;
  for (const { state } of states) for (const value of Object.values(state)) if (typeof value === 'string') last = LABELS.exec(value) ?? last;
  if (last) {
    observed.push({ kind: 'labels', text: last.input });
    if (Number(last[4])) suspected.push({ kind: 'labels-dropped', dropped: Number(last[4]) });
    if (Number(last[5])) suspected.push({ kind: 'labels-moved', moved: Number(last[5]) });
  }
  observed.push(...bursts.map(({ name, pictures, image }) => ({ kind: 'film' as const, name, pictures, ...(image?.ref ? { ref: image.ref } : {}) })));
  if (!bursts.length) missing.push('no-film');

  const outcome: GameHudOutcome = wrongs.length ? 'mismatch' : told?.fits && !told.off ? 'agrees' : 'unobserved';
  return { outcome, observed, suspected, missing };
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const MISSING: Record<GameHudMissing, string> = {
  'no-playtest': 'There is no playtest to look at.',
  'no-pictures': 'The playtest has no pictures.',
  'no-watch': 'Nobody compared the numbers with the health. That needs a playtest on the fast clock with some input, in Phaser 3 or 2D Godot 4.',
  'no-health': 'The state of the game names no health, so nobody knows what a hit cost.',
  'no-hit': 'No health fell. The attack may have missed, whatever a picture is called.',
  'no-numbers': 'No number could be laid beside a single loss. Merged, shortened and simultaneous numbers have to be read in the pictures.',
  'other-amount': 'The settings say that the numbers show something else than the health that was lost, so they were not compared with it. Read them in the pictures.',
  'no-film': 'No moment was filmed close up. A burst step around the hit shows the number come and go.',
};
/** The evidence in words, for an agent and for a terminal. */
export function gameHudEvidenceLines({ outcome, observed, suspected, missing }: GameHudEvidence): string[] {
  const title = { mismatch: 'The numbers do not say what was lost. That is only right when the game means to show something else, such as the damage before armour.', agrees: 'The numbers that were seen say what was lost.', unobserved: 'Whether the numbers are right was not seen.' }[outcome];
  return [title,
    ...observed.map(one => 'Seen: ' + (one.kind === 'health' ? `${one.field} went from ${one.from} to ${one.to} at ${seconds(one.atMs)}.`
      : one.kind === 'numbers-fit' ? `${one.fits} of ${one.times} numbers beside a single loss said what it was.` : one.kind === 'labels' ? `The labels reported "${one.text}".` : `"${one.name}" was filmed in ${one.pictures} pictures.`)),
    ...suspected.map(one => 'Suspected: ' + (one.kind === 'wrong-number' ? `${one.wrong} of ${one.times} numbers were not what ${one.field} lost. At ${seconds(one.atMs)} one showed ${one.shown} and took ${one.took || 'nothing'}.`
      : one.kind === 'odd-number' ? `One number at ${seconds(one.atMs)} showed ${one.shown} while ${one.field} lost ${one.took}. Hit the same target again to be sure.`
      : one.kind === 'labels-dropped' ? `${one.dropped} numbers left early because too many stood there.` : `${one.moved} numbers had to be moved to stay in the window.`)),
    ...missing.map(one => 'Not seen: ' + MISSING[one])];
}
