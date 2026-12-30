import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseGamePlaytestRequest, type EngineProfile, type GameWebCaptureResult } from '@openpixo/contracts';
import { readGodotFastRound } from '../../src/game/playtest-godot-fast.js';
import { readGameMoments } from '../../src/game/moments-store.js';
import { playtestGame } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-moments-')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

const imageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC';
const profile: EngineProfile = { detectorVersion: 1, engine: 'phaser', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', tools: [], detectedAt: 0,
  commands: { run: { argv: ['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"], cwd: '.', timeoutMs: 5000 } } };

it('keeps the picture of a moment that the script or the player named', async () => {
  const frame = (label?: string) => ({ imageBase64, width: 1, height: 1, atMs: 100, ...(label ? { label } : {}) });
  const captureWeb = async (): Promise<GameWebCaptureResult> => ({ status: 'passed', playtest: { completed: true, durationMs: 1000, console: [], pageErrors: [], fps: { min: 50, avg: 60, samples: 6 },
    frames: [frame(), frame('dusk'), frame('plain'), frame('crowd#1'), frame('crowd#2')], bursts: [{ burst: 'crowd', moment: 'The boss' }] } });
  const result = await playtestGame({ profile, projectDir: dir, artifactDir: dir, resolveTool: () => process.execPath, captureWeb,
    request: { durationMs: 1000, script: [{ key: 'e', press: true }, { capture: 'dusk', moment: 'The ritual' }, { capture: 'plain' }] } });
  await registerGameVerifyResult(dir, result, 'run-1');
  expect((await readGameMoments(dir))!.sightings.flatMap(({ moment, picture }) => moment ? [[moment, picture]] : [])).toEqual([['The ritual', 'dusk'], ['The boss', 'crowd']]);
});

it('reads the name a Godot player gave its burst', async () => {
  await writeFile(path.join(dir, 'x.round.json'), JSON.stringify({ frame: 30, done: true, played: true, shots: [], states: [], bursts: [{ burst: 'dawn', moment: 'The dawn' }] }));
  expect((await readGodotFastRound(dir, 'x', parseGamePlaytestRequest({ durationMs: 1000, fast: true, player: 'checks/player.gd' })))!.bursts).toEqual([{ burst: 'dawn', moment: 'The dawn' }]);
});
