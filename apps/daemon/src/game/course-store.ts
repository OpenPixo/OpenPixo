import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { checkedGameCourse, type GameCourse, type GamePlaytestRequest } from '@openpixo/contracts';
import { writePrivateFileAtomic } from '../storage/private-file.js';
import { readGameFiles } from './shipping/files.js';

/** One round of a player, and which version of the game it was played in. */
export interface PlayedRound { version: string; at: number; course: GameCourse }

/** Named by the player, so that nothing else reads or removes them (`pruneGameVerifyArtifacts` knows only results and pictures). */
const fileOf = (dir: string, player: string) => path.join(dir, `round-${player}.json`);
const VERSIONS = 3;

/** The same player, or the same script, with the same start. Other dice are still the same player. */
export function roundPlayer({ player, script, query }: Pick<GamePlaytestRequest, 'player' | 'script' | 'query'>): string {
  const start = new URLSearchParams(query); start.delete('seed'); start.sort();
  return createHash('sha256').update(JSON.stringify([player ?? script, start.toString()])).digest('hex').slice(0, 32);
}

/** The game's own code, without its checks. */
export async function gameVersion(projectDir: string, godot: boolean): Promise<string> {
  const hash = createHash('sha256');
  for (const { file, text } of (await readGameFiles(projectDir, godot)).texts) hash.update(`${file}\0${text}\0`);
  return hash.digest('hex').slice(0, 16);
}

/** Keeps a round, and gives back this player's last one in another version of the game. */
export async function keepRound(dir: string, player: string, round: PlayedRound): Promise<PlayedRound | null> {
  const stored = await readFile(fileOf(dir, player), 'utf8').then(text => JSON.parse(text) as unknown).catch(() => null);
  const others = (Array.isArray(stored) ? stored as Partial<PlayedRound>[] : []).flatMap(one => {
    const course = checkedGameCourse(one?.course);
    return course && typeof one.version === 'string' && Number.isFinite(one.at) && one.version !== round.version ? [{ version: one.version, at: one.at!, course }] : [];
  });
  await writePrivateFileAtomic(fileOf(dir, player), JSON.stringify([round, ...others].slice(0, VERSIONS)));
  return others[0] ?? null;
}
