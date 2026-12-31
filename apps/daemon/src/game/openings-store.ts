import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { opensLater, parseGameUrlQuery, type GameOpening, type GameVerifyResult } from '@openpixo/contracts';
import { writePrivateFileAtomic } from '../storage/private-file.js';

/**
 * Where the agent opened a web game while it tested it (`--query at=finale`), so that the user can start there too.
 * Each has the first picture of it, which stays on disk as long as it is named here (`pruneGameVerifyArtifacts`).
 */
export const GAME_OPENINGS_FILE = 'openings.json';
const MOST = 12;
/** A screen the agent only reached by playing on for a while is not where the parameters lead. */
const SHOWN_WITHIN_MS = 10_000;
/** The game stands there by now, and the script has hardly begun. */
const SETTLED_MS = 1500;

interface Kept extends GameOpening { at: number }

const work = new Map<string, Promise<unknown>>();
/** Workers register results at the same time, and each reads the list before it writes it. */
function inOrder(dir: string, task: () => Promise<void>): Promise<void> {
  const next = (work.get(dir) ?? Promise.resolve()).catch(() => {}).then(task);
  work.set(dir, next);
  void next.catch(() => {}).finally(() => { if (work.get(dir) === next) work.delete(dir); });
  return next;
}

/** The same place with other dice is the same place. */
function placeOf(query: string): string {
  const params = new URLSearchParams(query);
  params.delete('seed'); params.sort();
  return params.toString();
}

/** What was kept, the newest first. Whatever is not one of our entries is passed over. */
export async function readGameOpenings(dir: string): Promise<Kept[]> {
  const stored = await readFile(path.join(dir, GAME_OPENINGS_FILE), 'utf8').then(text => JSON.parse(text) as { openings?: unknown }, () => null);
  return (Array.isArray(stored?.openings) ? stored.openings as Kept[] : []).filter(item => {
    try { return opensLater(parseGameUrlQuery(item?.opensAt)) && Number.isFinite(item.at) && Array.isArray(item.targets); } catch { return false; }
  });
}

/** Call it with a registered result of the game as it is now. */
export async function keepGameOpening(dir: string, { status, capture, comparison, playtest, screenshots }: GameVerifyResult, at = Date.now()): Promise<void> {
  const opensAt = playtest ? playtest.query : capture?.query;
  if (!opensLater(opensAt) || status === 'unavailable' || playtest?.pageErrors.length) return;
  const picture = playtest ? playtest.frames.filter(({ atMs }) => atMs <= SETTLED_MS).at(-1) ?? playtest.frames[0] : screenshots[0];
  if (!picture) return;
  const targets = playtest ? (playtest.comparisons ?? []).filter(({ step }) => playtest.frames.some(({ label, atMs }) => label === step && atMs <= SHOWN_WITHIN_MS)).map(({ target }) => target)
    : comparison ? [comparison.target] : [];
  await inOrder(dir, async () => {
    const before = await readGameOpenings(dir), place = placeOf(opensAt), same = before.find(item => placeOf(item.opensAt) === place);
    const now: Kept = { opensAt, at, image: picture.ref, targets: [...new Set([...targets, ...same?.targets ?? []])] };
    const others = before.filter(item => item !== same).map(item => ({ ...item, targets: item.targets.filter(target => !targets.includes(target)) }));
    await writePrivateFileAtomic(path.join(dir, GAME_OPENINGS_FILE), JSON.stringify({ openings: [now, ...others].slice(0, MOST) }));
  });
}
