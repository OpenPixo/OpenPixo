import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { checkedGameMomentClaims, gameStageTitleKey, type GameMomentSighting, type GameMomentSightings, type GameVerifyResult } from '@openpixo/contracts';
import { writePrivateFileAtomic } from '../storage/private-file.js';
import { gameFrameSize } from './frame-store.js';
import { isBeforeTurnCopy } from './frozen-copy.js';

/**
 * The pictures playtests took that may show something the plan promises, beside the results of a game's checks.
 * The plan is not asked here: it can change after the playtest, so `gameMomentsOf` reads both together. The
 * pictures are copies, because the originals go with the tenth newer result.
 */
const FILE = 'moments.json';
const FOLDER = 'moments';
/** Pictures somebody named, and those that only have a label. A painted frame is about 200 KB. */
const MOST = { named: 60, labelled: 24 } as const;
const REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface Kept extends Omit<GameMomentSighting, 'image'> { ref: string; ext: 'jpg' | 'png'; runId?: string }
interface Walked { place: string; at: number; runId?: string }
interface Stored { version: 1; at: number; sightings: Kept[]; walked?: Walked[] }

const work = new Map<string, Promise<unknown>>();
/** Workers register playtests at the same time, and each reads the list before it writes it. */
export function inOrder<T>(dir: string, task: () => Promise<T>): Promise<T> {
  const next = (work.get(dir) ?? Promise.resolve()).catch(() => {}).then(task);
  work.set(dir, next);
  void next.catch(() => {}).finally(() => { if (work.get(dir) === next) work.delete(dir); });
  return next;
}

const pictureFile = (dir: string, { ref, ext }: Pick<Kept, 'ref' | 'ext'>) => path.join(dir, FOLDER, `${ref}.${ext}`);
const keyOf = ({ moment, compared, picture }: Pick<Kept, 'moment' | 'compared' | 'picture'>) =>
  moment !== undefined ? `named:${gameStageTitleKey(moment) || moment}` : compared ? `beside:${compared}` : `label:${picture}`;

async function readStored(dir: string): Promise<Stored | null> {
  try {
    const stored = JSON.parse(await readFile(path.join(dir, FILE), 'utf8')) as Stored;
    return Number.isFinite(stored?.at) && Array.isArray(stored.sightings) ? { version: 1, at: stored.at, sightings: stored.sightings.filter(item => REF.test(item?.ref)),
      ...(Array.isArray(stored.walked) ? { walked: stored.walked.filter(item => typeof item?.place === 'string') } : {}) } : null;
  } catch { return null; }
}

/** `all`: every sighting that has a picture on disk. Those that did not stay lose it. */
async function replaceStored(dir: string, all: readonly Kept[], after: Omit<Stored, 'version'>): Promise<void> {
  await writePrivateFileAtomic(path.join(dir, FILE), JSON.stringify({ version: 1, ...after } satisfies Stored));
  for (const gone of all) if (!after.sightings.includes(gone)) await rm(pictureFile(dir, gone), { force: true }).catch(() => {});
}

/** The newest of each, as many as fit. */
function newest(list: readonly Kept[]): Kept[] {
  const byKey = new Map([...list].sort((a, b) => a.at - b.at).map(item => [keyOf(item), item]));
  const last = (named: boolean, most: number) => [...byKey.values()].filter(item => (item.moment !== undefined || item.compared !== undefined) === named).sort((a, b) => a.at - b.at).slice(-most);
  return [...last(true, MOST.named), ...last(false, MOST.labelled)];
}

/**
 * Remembers what a registered playtest pictured. A game that `--query` opened on a screen, without one key pressed,
 * showed a drawing of the moment and not that it can be reached. The game as it was before the turn shows nothing
 * of the game there is now. A playtest that failed still saw what it saw.
 */
export function keepGameMoments(dir: string, result: GameVerifyResult, claimed: unknown, runId?: string, at = Date.now()): Promise<void> {
  const { playtest } = result, claims = checkedGameMomentClaims(claimed) ?? [];
  if (!playtest || result.status === 'unavailable' || isBeforeTurnCopy(result.frozen)) return Promise.resolve();
  const played = Boolean(playtest.inputReplayed) || playtest.query === undefined;
  const pictures = !played ? [] : [
    ...playtest.frames.flatMap(frame => frame.label === undefined ? [] : [{ picture: frame.label, file: frame.path, compared: playtest.comparisons?.find(pair => pair.step === frame.label)?.target }]),
    ...(playtest.bursts ?? []).map(burst => ({ picture: burst.name, file: burst.image.path, compared: undefined })),
  ];
  return inOrder(dir, async () => {
    const before = await readStored(dir), all = [...before?.sightings ?? []];
    // The first time a hero went through a place counts, so an undone turn takes back only its own.
    const known = before?.walked ?? [], places = playtest.walk?.hero && !playtest.walk.short ? (playtest.walk.places ?? []).filter(place => !known.some(item => item.place === place)) : [];
    const walked = [...known, ...places.map((place): Walked => ({ place, at, ...(runId ? { runId } : {}) }))];
    if (pictures.length) await mkdir(path.join(dir, FOLDER), { recursive: true });
    for (const { picture, file, compared } of pictures) {
      if (!file) continue;
      const names = claims.filter(claim => claim.picture === picture).map(claim => claim.moment);
      for (const moment of names.length ? names : [undefined]) {
        const item: Kept = { picture, at, ref: randomUUID(), ext: file.endsWith('.png') ? 'png' : 'jpg',
          ...(moment === undefined ? {} : { moment }), ...(compared === undefined ? {} : { compared }), ...(runId ? { runId } : {}) };
        await copyFile(file, pictureFile(dir, item));
        all.push(item);
      }
    }
    await replaceStored(dir, all, { at, sightings: newest(all), ...(walked.length ? { walked } : {}) });
  });
}

/** What was kept, or null while no playtest was. A picture that is gone was not seen. */
export async function readGameMoments(dir: string): Promise<GameMomentSightings | null> {
  const stored = await readStored(dir);
  if (!stored) return null;
  const sightings = await Promise.all(stored.sightings.map(async ({ ref, ext, runId: _runId, ...sighting }): Promise<GameMomentSighting[]> => {
    const file = pictureFile(dir, { ref, ext: ext === 'png' ? 'png' : 'jpg' }), size = await readFile(file).then(gameFrameSize).catch(() => null);
    return size ? [{ ...sighting, image: { ref, ...size, path: file } }] : [];
  }));
  return { at: stored.at, sightings: sightings.flat(), ...(stored.walked ? { walked: stored.walked.map(({ place }) => place) } : {}) };
}

/** The game went back to how it was at `at`: nobody has seen what was built since. The runs in `keepRunIds` stayed. */
export function forgetGameMoments(dir: string, at: number, keepRunIds: readonly string[] = []): Promise<void> {
  return inOrder(dir, async () => {
    const before = await readStored(dir);
    if (!before) return;
    const stays = (item: { at: number; runId?: string }) => item.at <= at || (item.runId !== undefined && keepRunIds.includes(item.runId)), sightings = before.sightings.filter(stays), walked = before.walked?.filter(stays);
    if (sightings.length < before.sightings.length || (walked?.length ?? 0) < (before.walked?.length ?? 0)) await replaceStored(dir, before.sightings, { at: before.at, sightings, ...(walked ? { walked } : {}) });
  });
}

/** A copied game was seen as much as the one it came from. */
export async function copyGameMoments(from: string, to: string): Promise<void> {
  if (!await readStored(from)) return;
  await cp(path.join(from, FOLDER), path.join(to, FOLDER), { recursive: true }).catch(() => {});
  await mkdir(to, { recursive: true });
  await copyFile(path.join(from, FILE), path.join(to, FILE));
}
