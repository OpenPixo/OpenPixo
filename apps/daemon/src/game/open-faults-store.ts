import { copyFile, lstat, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { GAME_MAP_WALK_FAULTS, GAME_OPEN_FAULT_LIMITS, GAME_OPEN_SCREEN_FAULTS, PRODUCT_CLI_NAME, sortGameOpenFindings, type GameCaptureSettings, type GameDrawingFault, type GameOpenFault, type GameOpenFaultKind, type GameOpenFinding, type GameVerifyResult } from '@openpixo/contracts';
import { writePrivateFileAtomic } from '../storage/private-file.js';
import { isBeforeTurnCopy } from './frozen-copy.js';
import { inOrder } from './moments-store.js';

/**
 * What checks found wrong at a place or on a screen, beside the results of a game's checks. Of each run the last look at each is kept,
 * also one that found nothing: the newest look says what is open, and when a turn is undone the one before it does.
 */
const FILE = 'open-faults.json';
const MOST = { perSubject: 6, looks: 240 } as const;
const KINDS: ReadonlySet<string> = new Set([...GAME_MAP_WALK_FAULTS, ...GAME_OPEN_SCREEN_FAULTS]);

interface Look extends GameOpenFinding {
  /** How the game was then. For a frozen copy that is when it was made. */
  at: number;
  runId?: string;
  /** How far the hero went. A shorter walk may only have missed it. */
  steps?: number;
}
/** What one result says about a place or a screen, and which of the faults found there earlier it would have seen. */
type Seen = Pick<Look, 'place' | 'file' | 'again' | 'steps'> & { found: Omit<GameOpenFault, 'since'>[]; sees: (kind: GameOpenFaultKind, before: Look) => boolean };

const word = (text: string) => /^[\w./=,:-]+$/u.test(text) ? text : JSON.stringify(text);
const verifyAgain = (target: string, { waitFor, waitMs, query }: GameCaptureSettings = {}) => `\`${[`${PRODUCT_CLI_NAME} game verify --steps run --screenshot --compare ${word(target)}`,
  ...(waitFor ? [`--wait-for ${word(waitFor.path + (waitFor.equals === undefined ? '' : `=${String(waitFor.equals)}`))}`] : []), ...(waitMs === undefined ? [] : [`--delay ${waitMs / 1000}`]), ...(query ? [`--query ${word(query)}`] : [])].join(' ')}\``;

function screenFaults(drawing: readonly GameDrawingFault[]): Seen['found'] {
  return GAME_OPEN_SCREEN_FAULTS.flatMap(kind => {
    const names = [...new Set(drawing.filter(fault => fault.kind === kind).map(fault => fault.kind === 'font' ? fault.font : fault.name))];
    return names.length ? [{ kind, count: names.length, names: names.slice(0, GAME_OPEN_FAULT_LIMITS.names) }] : [];
  });
}

/**
 * Where a result looked. Only checks that say a sure thing about a place or screen they can find again: a walk held against the map of its
 * place, and a screen measured beside its picture. What every playtest measures anew, such as sound, is not among them.
 */
function seenIn({ status, comparison, drawing, capture, visual, playtest }: GameVerifyResult): Seen[] {
  if (!playtest) {
    // A screen the game stopped on with an error has no small letters either.
    const whole = status === 'passed' || Boolean(drawing?.length || visual?.issues.length);
    return comparison && drawing ? [{ file: comparison.target, again: verifyAgain(comparison.target, capture), found: screenFaults(drawing), sees: () => whole }] : [];
  }
  const whole = !playtest.pageErrors.length, screens = new Map<string, { step: string; drawing: GameDrawingFault[] }>(), { walk, query } = playtest;
  for (const { step, target, drawing } of playtest.comparisons ?? []) if (drawing) screens.set(target, { step, drawing: [...screens.get(target)?.drawing ?? [], ...drawing] });
  const { place } = walk ?? {}, folk = walk?.others?.length;
  return [
    ...(walk && place ? [{ place: place.name, file: place.file, steps: walk.steps, found: place.wrong.map(kind => ({ kind, count: 1, names: [] })),
      again: `\`${PRODUCT_CLI_NAME} game playtest --walk${query ? ` --query ${word(query)}\`` : '`, after a script that brings the hero there'}`,
      sees: (kind: GameOpenFaultKind, before: Look) => whole && (kind === 'others-through' || kind === 'off-road' ? Boolean(folk) : !walk.short && (walk.ended === 'everywhere' || walk.steps * 2 >= (before.steps ?? 0))) }] : []),
    ...[...screens].map(([file, { step, drawing }]): Seen => ({ file, again: `${JSON.stringify({ capture: step, compare: file })} in the --script of a playtest`, found: screenFaults(drawing), sees: () => whole })),
  ];
}

const subject = ({ place, file }: Pick<Look, 'place' | 'file'>) => `${place === undefined ? 'screen' : 'place'}:${file}`;

async function readLooks(dir: string): Promise<Look[]> {
  try {
    const { looks } = JSON.parse(await readFile(path.join(dir, FILE), 'utf8')) as { looks: Look[] };
    // A file from before a kind went away can still name it.
    return Array.isArray(looks) ? looks.filter(look => typeof look?.file === 'string' && Number.isFinite(look.at) && Array.isArray(look.faults))
      .map(look => ({ ...look, faults: look.faults.filter(fault => KINDS.has(fault?.kind)) })) : [];
  } catch { return []; }
}
/** Oldest first. */
const writeLooks = (dir: string, looks: readonly Look[]) => writePrivateFileAtomic(path.join(dir, FILE), JSON.stringify({ version: 1, looks }));

/** When a frozen copy was made. Null once it is gone. */
const copiedAt = (frozenDir: string | undefined, id: string) => frozenDir === undefined ? null : stat(path.join(frozenDir, id)).then(({ birthtimeMs, mtimeMs }) => Math.min(birthtimeMs || mtimeMs, mtimeMs), () => null);

/** Remembers what a registered result found and where it looked without finding anything. */
export async function keepOpenGameFaults(dir: string, result: GameVerifyResult, { runId, frozenDir, at = Date.now() }: { runId?: string | undefined; frozenDir?: string | undefined; at?: number } = {}): Promise<void> {
  const seen = result.status === 'unavailable' || isBeforeTurnCopy(result.frozen) ? [] : seenIn(result);
  if (!seen.length) return;
  const copied = result.frozen === undefined ? at : await copiedAt(frozenDir, result.frozen);
  await inOrder(dir, async () => {
    let looks = await readLooks(dir);
    for (const { found, sees, ...where } of seen) {
      const same = looks.filter(look => subject(look) === subject(where));
      // Nobody knows how old that copy was, so any look at the game itself counts more.
      if (copied === null && same.length) continue;
      const when = copied ?? at, before = same.filter(look => look.at <= when).at(-1), first = new Map(before?.faults.map(fault => [fault.kind, fault.since]));
      const missed = before?.faults.filter(fault => !found.some(({ kind }) => kind === fault.kind) && !sees(fault.kind, before)) ?? [];
      const look: Look = { ...where, at: when, faults: [...found.map(fault => ({ ...fault, since: first.get(fault.kind) ?? when })), ...missed], ...(runId ? { runId } : {}) };
      if (missed.length && before) look.steps = Math.max(look.steps ?? 0, before.steps ?? 0);
      const others = [...same.filter(other => other.runId !== runId || other.at > when), look].sort((a, b) => a.at - b.at).slice(-MOST.perSubject);
      looks = [...looks.filter(other => !same.includes(other)), ...others];
    }
    await writeLooks(dir, looks.sort((a, b) => a.at - b.at).slice(-MOST.looks));
  });
}

/** What is open in the game as it is, without what this result says itself. A map or picture that is gone leaves nothing to look at. */
export async function openGameFaults(dir: string, projectDir: string, result: GameVerifyResult): Promise<GameOpenFinding[]> {
  const newest = new Map((await readLooks(dir)).map(look => [subject(look), look])), said = new Map(seenIn(result).map(one => [subject(one), one.found]));
  const open = await Promise.all([...newest].map(async ([key, { place, file, faults, again }]): Promise<GameOpenFinding[]> => {
    const left = faults.filter(fault => !said.get(key)?.some(({ kind }) => kind === fault.kind));
    return left.length && (await lstat(path.join(projectDir, file)).catch(() => null))?.isFile() ? [{ ...(place === undefined ? {} : { place }), file, faults: left, again }] : [];
  }));
  return sortGameOpenFindings(open.flat());
}

/** The result as it is handed out. A worker in a frozen copy repairs nothing, so it is not reminded. */
export async function withOpenGameFaults<Result extends GameVerifyResult>(result: Result, dir: string, projectDir: string): Promise<Result> {
  const open = result.status === 'unavailable' || result.frozen !== undefined ? [] : await openGameFaults(dir, projectDir, result).catch(() => []);
  return open.length ? { ...result, open } : result;
}

/** The game went back to how it was at `at`, with what was wrong then. The runs in `keepRunIds` stayed. */
export function forgetOpenGameFaults(dir: string, at: number, keepRunIds: readonly string[] = []): Promise<void> {
  return inOrder(dir, async () => {
    const looks = await readLooks(dir), left = looks.filter(look => look.at <= at || (look.runId !== undefined && keepRunIds.includes(look.runId)));
    if (left.length < looks.length) await writeLooks(dir, left);
  });
}

/** A copied game has the same faults. */
export async function copyOpenGameFaults(from: string, to: string): Promise<void> {
  if (!(await readLooks(from)).length) return;
  await mkdir(to, { recursive: true });
  await copyFile(path.join(from, FILE), path.join(to, FILE));
}
