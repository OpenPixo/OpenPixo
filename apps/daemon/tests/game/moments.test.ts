import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameMomentClaim, GameMomentsResponse } from '@openpixo/contracts';
import { insertProject } from '../../src/db.js';
import { gameMomentNotes } from '../../src/game/moments-cli.js';
import { keepGameMoments, readGameMoments } from '../../src/game/moments-store.js';
import { runGameCli } from '../../src/game/verify-cli.js';
import { gameVerifyArtifactDir, registerGameVerifyResult } from '../../src/game/verify-store.js';
import { registerGameMomentsRoutes, type RegisterGameMomentsRoutesDeps } from '../../src/routes/game-moments.js';
import { openPlanGame, type PlanGame } from './plan-game-fixture.js';

const CAMP = `Step 4 of 5: Plan
A camp of three days.

## The whole game

- **Campfire clearing** — the whole camp; shown in \`art/play.png\`; Stage 1.
- **The ritual** — everyone grows antlers; shown in \`art/ritual.png\`; Stage 1.
- **First snow** — the last evening; Stage 2.

### Stage 1: The camp
Three days.
### Stage 2: Winter
It snows.
Ready for approval.`;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC', 'base64');

let game: PlanGame, dir: string;
beforeEach(async () => { game = await openPlanGame({ plan: CAMP, realTime: true }); dir = gameVerifyArtifactDir(game.artifactsRoot, 'game'); await mkdir(dir, { recursive: true }); });
afterEach(async () => { vi.restoreAllMocks(); process.exitCode = undefined; await game.close(); });

interface Played { labels?: string[]; films?: string[]; compare?: Record<string, string>; moments?: GameMomentClaim[]; query?: string; pressed?: boolean; frozen?: string; failed?: boolean; run?: string; walked?: string[] }
const picture = async () => { const ref = randomUUID(); await writeFile(path.join(dir, `${ref}.png`), PNG); return { ref, width: 1, height: 1 }; };
/** What the CLI registers after a playtest, as `playtestGame` leaves it. */
async function played({ labels = [], films = [], compare = {}, moments, query, pressed = true, frozen, failed = false, run = 'run-1', walked }: Played = {}) {
  const logRef = randomUUID(); await writeFile(path.join(dir, `${logRef}.log`), 'ready');
  const frames = await Promise.all([undefined, ...labels].map(async (label, i) => ({ ...await picture(), atMs: i * 100, ...(label ? { label } : {}) })));
  return registerGameVerifyResult(dir, {
    status: failed ? 'failed' : 'passed', missingTools: [], screenshots: frames.map(({ ref, width, height }) => ({ ref, width, height })), ...(frozen ? { frozen } : {}),
    steps: [{ name: 'run', argv: ['npm', 'run', 'dev'], exitCode: 0, durationMs: 10, logRef, timedOut: false, status: 'passed' }],
    playtest: { completed: !failed, inputSupported: true, inputReplayed: pressed, durationMs: 1000, frames, console: [], pageErrors: failed ? ['boom'] : [], fps: null,
      ...(films.length ? { bursts: await Promise.all(films.map(async name => ({ name, atMs: 100, durationMs: 1200, pictures: 12, image: await picture() }))) } : {}),
      ...(Object.keys(compare).length ? { comparisons: await Promise.all(Object.entries(compare).map(async ([step, target]) => ({ step, target, image: await picture() }))) } : {}),
      ...(query ? { query } : {}), ...(moments ? { moments } : {}),
      ...(walked ? { fast: true, walk: { way: 'all', ended: 'everywhere', hero: { name: 'fox', size: [40, 60] }, steps: 9, stops: 1, lost: 0, crossed: [], stoppedBy: [], touched: [], lostApart: 0, unseen: 0, places: walked } } : {}) },
  }, run);
}

const server = { base: '', close: async () => {} };
beforeEach(async () => {
  const app = express(), listening = app.listen(0, '127.0.0.1');
  registerGameMomentsRoutes(app, { db: game.db, paths: { ARTIFACTS_DIR: game.artifactsRoot, PROJECTS_DIR: game.projectsRoot }, planKeeper: game.keeper,
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameMomentsRoutesDeps);
  await once(listening, 'listening');
  Object.assign(server, { base: `http://127.0.0.1:${(listening.address() as AddressInfo).port}`, close: () => new Promise(done => { listening.close(done); listening.closeAllConnections(); }) });
});
afterEach(() => server.close());
const moments = async (id = 'game') => await (await fetch(`${server.base}/api/projects/${id}/game/moments`)).json() as GameMomentsResponse;
const seen = async () => (await moments()).moments.flatMap(moment => moment.seen ? [moment.name] : []);
const start = () => game.begin('Start building', { runId: 'run-1' });

describe('what a playtest has seen of the plan', () => {
  it('says nothing before the first playtest, then names what is left of the stage at work', async () => {
    await start();
    expect(await moments()).toMatchObject({ tracked: false, currentStage: 1, unseen: [], moments: [{ name: 'Campfire clearing', stage: 1 }, { name: 'The ritual' }, { name: 'First snow', stage: 2, state: 'todo' }] });
    await played({ labels: ['start'] });
    expect(await moments()).toMatchObject({ tracked: true, unseen: ['Campfire clearing', 'The ritual'], unknown: [] });
  });

  it('keeps the picture of a named capture or burst, also once the result it came from is gone', async () => {
    await start();
    const result = await played({ labels: ['antlers'], films: ['dance'], moments: [{ moment: 'The ritual', picture: 'antlers' }, { moment: 'Campfire clearing', picture: 'dance' }] });
    expect((result.playtest as { moments?: unknown }).moments).toHaveLength(2);
    const { moments: list, unseen } = await moments();
    expect(unseen).toEqual([]);
    expect(list.map(moment => moment.seen?.picture)).toEqual(['dance', 'antlers', undefined]);
    for (let i = 0; i < 12; i++) await played();
    expect(existsSync((await moments()).moments[1]!.seen!.image.path!)).toBe(true);
    // A newer one takes its place, and the old picture goes.
    await played({ labels: ['again'], moments: [{ moment: 'The ritual', picture: 'again' }] });
    expect((await moments()).moments[1]!.seen!.picture).toBe('again');
    expect(existsSync(list[1]!.seen!.image.path!)).toBe(false);
  });

  it('reads a name of the plan from the picture beside it, and never guesses from a label', async () => {
    await start();
    await played({ labels: ['ritual-pick'] });
    expect(await seen()).toEqual([]);
    await played({ labels: ['dusk'], compare: { dusk: 'art/ritual.png' } });
    expect(await seen()).toEqual(['The ritual']);
  });

  it('says a name back that the plan does not have, until the next playtest', async () => {
    await start();
    await played({ labels: ['a'], moments: [{ moment: 'Harvest', picture: 'a' }] });
    expect((await moments()).unknown).toEqual(['Harvest']);
    await played();
    expect((await moments()).unknown).toEqual([]);
  });

  const ritual = { labels: ['r'], moments: [{ moment: 'The ritual', picture: 'r' }] };
  it.each([
    ['a game opened on the moment without a key', { ...ritual, query: 'screen=ritual', pressed: false }, []],
    ['a game opened near the moment and then played', { ...ritual, query: 'start=ritual' }, ['The ritual']],
    ['a playtest that failed later', { ...ritual, failed: true }, ['The ritual']],
    ['a frozen copy of the game as it is', { ...ritual, frozen: '0123abcd-012345' }, ['The ritual']],
    ['the game as it was before the turn', { ...ritual, frozen: '0123abcd-bef345' }, []],
    ['a picture that was never taken', { labels: ['other'], moments: [{ moment: 'The ritual', picture: 'r' }] }, []],
  ] satisfies Array<[string, Played, string[]]>)('counts %s', async (_, input, names) => {
    await start();
    await played(input);
    expect(await seen()).toEqual(names);
  });

  it('keeps every playtest that workers register at the same time', async () => {
    await start();
    await Promise.all([played(ritual), played({ labels: ['c'], moments: [{ moment: 'Campfire clearing', picture: 'c' }] }), played(), played()]);
    expect(await seen()).toEqual(['Campfire clearing', 'The ritual']);
  });

  it('forgets what an undone turn had shown, and a copied game has seen the same', async () => {
    await start();
    await played(ritual);
    const between = Date.now();
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(between + 5));
    insertProject(game.db, { id: 'copy', name: 'Copy', createdAt: 1, updatedAt: 1, metadata: game.project().metadata! });
    await game.keeper.copied('game', 'copy');
    expect((await moments('copy')).moments[1]!.seen!.image.path).toContain(gameVerifyArtifactDir(game.artifactsRoot, 'copy'));
    await played({ labels: ['c'], moments: [{ moment: 'Campfire clearing', picture: 'c' }], run: 'run-2' });
    await game.keeper.restored('game', between);
    expect(await seen()).toEqual(['The ritual']);
    expect((await readdir(path.join(dir, 'moments'))).length).toBe(1);
  });

  it('keeps a bounded number of pictures, and the named ones longest', async () => {
    await start();
    await played(ritual);
    for (let round = 0; round < 3; round++) await played({ labels: Array.from({ length: 20 }, (_, i) => `shot-${round}-${i}`) });
    expect(await seen()).toEqual(['The ritual']);
    expect((await readdir(path.join(dir, 'moments'))).length).toBe(25);
  });

  it('refuses claims that are none, and survives a list it cannot read', async () => {
    await expect(played({ moments: [{ moment: 'x', picture: '../x' }] })).rejects.toThrow('Invalid playtest report');
    await writeFile(path.join(dir, 'moments.json'), '{');
    expect(await readGameMoments(dir)).toBeNull();
    await played(ritual);
    expect((await readGameMoments(dir))!.sightings.map(item => item.moment)).toEqual(['The ritual']);
    await expect(keepGameMoments(dir, { status: 'unavailable', steps: [], screenshots: [], missingTools: [] }, undefined)).resolves.toBeUndefined();
  });

  it('has nothing to say about a game planned without the section, or without a plan', async () => {
    await game.close();
    game = await openPlanGame();
    await server.close();
    const app = express(), listening = app.listen(0, '127.0.0.1');
    await once(listening, 'listening');
    expect(await gameMomentNotes({ base: `http://127.0.0.1:${(listening.address() as AddressInfo).port}`, projectId: 'game', headers: {} })).toEqual({ lines: [], json: {} });
    listening.close(); listening.closeAllConnections();
  });
});

// escape-run (r2, 2026-12-30): thorns hung over the hero's head, and half of a log hurt while the other did not. Nobody had walked there.
describe('a place nobody has walked through', () => {
  const put = async (file: string, text: string) => { const full = path.join(game.folder(), file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, text); };
  const forest = async () => { await put('index.html', '<script src="main.js"></script>'); await put('package.json', '{"dependencies":{"phaser":"4.0.0"}}'); await put('maps/forest.json', '{}'); await put('maps/cave.json', '{}'); await put('main.js', "load('maps/forest.json'); load('maps/cave.json');"); };

  it('is named at the end of a playtest until a walk went through it', async () => {
    await start();
    await forest();
    expect((await moments()).places).toBeUndefined();
    await played();
    const line = 'Nobody has walked through cave, forest yet. A player finds the wall that is none in the first minute: `pixo game playtest --walk` sends the hero everywhere, after a script that brings it there.';
    expect((await moments()).places).toEqual([line]);
    expect((await gameMomentNotes({ base: server.base, projectId: 'game', headers: {} })).lines.at(-1)).toBe(line);
    await played({ walked: ['forest'] });
    expect((await moments()).places).toEqual([expect.stringContaining('through cave yet')]);
    await played();
    await played({ walked: ['cave', 'forest'] });
    expect((await moments()).places).toBeUndefined();
  });
  it('counts again once the turn that walked is undone, and a map no code loads is named instead', async () => {
    await start();
    await forest();
    await played();
    const between = Date.now();
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(between + 5));
    await played({ walked: ['cave', 'forest'], run: 'run-2' });
    await game.keeper.restored('game', between);
    expect((await moments()).places).toEqual([expect.stringContaining('through cave, forest yet')]);
    await put('main.js', "load('maps/forest.json');");
    expect((await moments()).places).toEqual([expect.stringContaining('maps/cave.json is not named anywhere'), expect.stringContaining('through forest yet')]);
  });
});

describe('pixo game moments', () => {
  const run = async (...args: string[]) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runGameCli(['moments', '--project', 'game', '--daemon-url', server.base, ...args]);
    return log.mock.calls.map(call => String(call[0])).join('\n');
  };

  it('lists each moment with its picture and the plan\'s words', async () => {
    await start();
    await played({ labels: ['r'], moments: [{ moment: 'The ritual', picture: 'r' }] });
    const file = (await moments()).moments[1]!.seen!.image.path;
    expect(await run()).toBe(`Stage 1 (being built)
- Campfire clearing: not seen yet
  The plan: the whole camp; shown in art/play.png; Stage 1.
- The ritual: seen, ${file}
  The plan: everyone grows antlers; shown in art/ritual.png; Stage 1.

Stage 2 (not started)
- First snow: not built yet
  The plan: the last evening; Stage 2.`);
    expect(await readFile(file!)).toEqual(PNG);
  });

  it('gives the same as JSON, and the lines a playtest ends with', async () => {
    await start();
    await played();
    expect(JSON.parse(await run('--json'))).toEqual(await moments());
    const lines = ['Not seen in a playtest yet: Campfire clearing, The ritual.', 'Play one with its own keys, and name it where you picture it: {"capture":"picture-name","moment":"Campfire clearing"}'];
    expect(await gameMomentNotes({ base: server.base, projectId: 'game', headers: {} })).toEqual({ lines, json: { moments: lines } });
  });
});
