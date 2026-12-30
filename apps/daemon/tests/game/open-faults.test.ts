import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameDrawingFault, GameVerifyResult, GameWalkReport } from '@openpixo/contracts';
import { insertProject } from '../../src/db.js';
import { gameAgentReport } from '../../src/game/agent-report.js';
import { withPlayerNotes } from '../../src/game/cli-report.js';
import { gameFrozenDir } from '../../src/game/frozen-copy.js';
import { gameVerifyArtifactDir } from '../../src/game/verify-store.js';
import { registerGameVerifyRoutes, type RegisterGameVerifyRoutesDeps } from '../../src/routes/game-verify.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { openPlanGame, type PlanGame } from './plan-game-fixture.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC', 'base64');
const server = { base: '', close: async () => {} };
let game: PlanGame, dir: string;
beforeEach(async () => {
  game = await openPlanGame({ realTime: true });
  dir = gameVerifyArtifactDir(game.artifactsRoot, 'game');
  await mkdir(dir, { recursive: true });
  for (const file of ['maps/garden.json', 'maps/cave.json', 'concept/play.png', 'concept/bag.png', 'concept/map.png', 'concept/end.png']) await put(file);
  const app = express(), listening = app.use(express.json()).listen(0, '127.0.0.1');
  registerGameVerifyRoutes(app, { db: game.db, paths: { ARTIFACTS_DIR: game.artifactsRoot, PROJECTS_DIR: game.projectsRoot, RUNTIME_DATA_DIR: game.artifactsRoot },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameVerifyRoutesDeps);
  await once(listening, 'listening');
  Object.assign(server, { base: `http://127.0.0.1:${(listening.address() as AddressInfo).port}/api/projects`, close: () => new Promise(done => { listening.close(done); listening.closeAllConnections(); }) });
});
afterEach(async () => { vi.restoreAllMocks(); await server.close(); await game.close(); });

const put = async (file: string) => { const full = path.join(game.folder(), file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, '{}'); };
const picture = async () => { const ref = randomUUID(); await writeFile(path.join(dir, `${ref}.png`), PNG); return { ref, width: 1, height: 1 }; };
/** What the CLI of a run registers, and the notes its agent reads. */
async function register(result: Partial<GameVerifyResult>, run = 'run-1'): Promise<string[]> {
  const logRef = randomUUID(); await writeFile(path.join(dir, `${logRef}.log`), 'ready');
  const response = await fetch(`${server.base}/game/game/verify/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: `Bearer ${toolTokenRegistry.mint({ projectId: 'game', runId: run }).token}` },
    body: JSON.stringify({ result: { status: 'passed', missingTools: [], screenshots: [], ...result, steps: [{ name: 'run', argv: ['npm', 'run', 'dev'], exitCode: 0, durationMs: 10, logRef, timedOut: false, status: result.status ?? 'passed' }] } }) });
  const registered = await response.json() as GameVerifyResult;
  expect(registered, JSON.stringify(registered)).toHaveProperty('steps');
  const told = withPlayerNotes(registered);
  expect(gameAgentReport(told)).not.toHaveProperty('open');
  return 'notes' in told ? told.notes : [];
}
const open = (notes: string[]) => notes.filter(note => /not seen repaired/iu.test(note));

const SAID = { 'hero-through': 'The hero walked through what the map calls solid: table at 3,3 4,3.', stopped: 'Something stopped the hero where the map is open, at 6,1 7,1.', 'others-through': 'Others walked through what the map calls solid: guest (3) for 23% of their way (table).', 'off-road': 'Others went beside the way "ring": cart for 39% of their way.' };
interface Walked { place?: string | null; wrong?: (keyof typeof SAID)[]; steps?: number; ended?: GameWalkReport['ended']; others?: number; query?: string; frozen?: string; run?: string; errors?: string[] }
const playtest = async (more: object = {}) => { const frame = await picture(); return { screenshots: [frame], playtest: { completed: true, inputSupported: true, inputReplayed: true, durationMs: 1000, frames: [{ ...frame, atMs: 0 }], console: [], pageErrors: [], fps: null, ...more } }; };
const walk = async ({ place = 'garden', wrong = [], steps = 900, ended = 'time', others = 4, query, frozen, run, errors = [] }: Walked = {}) => register({ ...(frozen ? { frozen } : {}), status: errors.length ? 'failed' : 'passed',
  ...await playtest({ fast: true, pageErrors: errors, ...(query ? { query } : {}), walk: { way: 'all', ended, hero: { name: 'fox', size: [40, 60] }, steps, stops: 1, lost: 0, crossed: [], stoppedBy: [], touched: [], lostApart: 0, unseen: 0, places: ['cave', 'garden'],
    ...(others ? { others: [{ name: 'guest', count: others, through: [] }] } : {}), ...(place ? { place: { name: place, file: `maps/${place}.json`, wrong } } : {}), ...(wrong.length ? { maps: wrong.map(kind => `${place}: ${SAID[kind]}`) } : {}) } }) }, run);
const part = (...names: string[]): GameDrawingFault[] => names.map(name => ({ kind: 'missing-part', name, share: 0.7 }));
const small = (...names: string[]): GameDrawingFault[] => names.map(name => ({ kind: 'small-text', name, size: 12, least: 16 }));
const compare = async (target: string, drawing: GameDrawingFault[] | undefined, more: Partial<GameVerifyResult> = {}, run?: string) =>
  register({ status: drawing?.length ? 'failed' : 'passed', screenshots: [await picture()], comparison: { target, image: await picture() }, ...(drawing ? { drawing } : {}), ...more }, run);
const play = async (compared: Record<string, GameDrawingFault[] | undefined> = {}, run?: string) => {
  const { screenshots: [first], playtest: report } = await playtest(), steps = await Promise.all(Object.entries(compared).map(async ([target, drawing], i) => ({ shot: await picture(), step: `shot-${i}`, target, drawing })));
  return register({ screenshots: [first!, ...steps.map(({ shot }) => shot)], playtest: { ...report, frames: [...report.frames, ...steps.map(({ shot, step }, i) => ({ ...shot, atMs: 100 + i, label: step }))],
    ...(steps.length ? { comparisons: await Promise.all(steps.map(async ({ step, target, drawing }) => ({ step, target, image: await picture(), ...(drawing ? { drawing } : {}) }))) } : {}) } }, run);
};
const check = () => register({});
const pass = async (ms = 6) => { const from = Date.now(); await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(from + ms)); return from; };

// night-shop (r3b, 2026-12-30): a walk found people in the furniture, the agent changed the map file and called it calibrated, and ten later checks said nothing.
describe('what a check found wrong at a place', () => {
  it('is said by every later check until a walk no longer finds it there', async () => {
    const own = await walk({ wrong: ['hero-through', 'others-through'], query: 'at=yard' });
    // The walk itself says it in its own words.
    expect(own).toHaveLength(2);
    const line = 'Found a minute ago and not seen repaired since: in garden the hero and others walk through what the map calls solid. Look again with `pixo game playtest --walk --query at=yard`. Tell the user what you leave as it is.';
    expect(await play()).toEqual([line]);
    expect(await check()).toEqual([line]);
    expect(open(await walk())).toEqual([]);
    expect(await play()).toEqual([]);
  });

  it('is not repaired by a walk that did not look there', async () => {
    await walk({ wrong: ['hero-through', 'others-through'] });
    expect(open(await walk({ place: 'cave' }))).toHaveLength(1);
    expect(open(await walk({ place: null }))).toHaveLength(1);
    // The keys stopped after a few steps, or the page broke.
    expect(open(await walk({ steps: 20, ended: 'keys-stopped' }))).toEqual([expect.stringContaining('in garden the hero walks through what the map calls solid. Look again with `pixo game playtest --walk`, after a script that brings the hero there.')]);
    expect(open(await walk({ errors: ['boom'] }))).toHaveLength(1);
    expect(open(await walk({ steps: 30, ended: 'everywhere' }))).toEqual([]);
  });

  it('stays open for the others while nobody else walks there, and has the newest words', async () => {
    await walk({ wrong: ['hero-through', 'others-through', 'off-road'] });
    expect(open(await walk({ wrong: ['stopped'], others: 0 }))).toEqual([expect.stringContaining('in garden others walk through what the map calls solid, and others leave their road.')]);
    expect(open(await play())).toEqual([expect.stringContaining('in garden others walk through what the map calls solid, something stops the hero where the map is open, and others leave their road.')]);
  });
});

describe('what a check found wrong on a screen', () => {
  it('stays open until the same check no longer finds it beside the same picture', async () => {
    expect(open(await compare('concept/play.png', part('jar', 'lamp', 'gate', 'well'), { capture: { query: 'at=play&x=1', waitFor: { path: 'phase', equals: 'day' }, waitMs: 2000 } }))).toEqual([]);
    const line = 'Found a minute ago and not seen repaired since: beside concept/play.png 4 painted parts are missing or changed (jar, lamp, gate and 1 more). Look again with `pixo game verify --steps run --screenshot --compare concept/play.png --wait-for phase=day --delay 2 --query "at=play&x=1"`. Tell the user what you leave as it is.';
    expect(await compare('concept/bag.png', [])).toEqual([line]);
    // A replay does not look for the parts of a cut picture, and one that measured nothing looked at nothing.
    expect(await play({ 'concept/play.png': [] })).toEqual([line]);
    expect(await play({ 'concept/play.png': undefined })).toEqual([line]);
    expect(open(await compare('concept/play.png', part('jar')))).toEqual([]);
    expect(open(await check())).toEqual([expect.stringContaining('beside concept/play.png jar was painted there and is missing or changed.')]);
    expect(await compare('concept/play.png', [])).toEqual([]);
    expect(await check()).toEqual([]);
  });

  it('counts only what cannot be another state of the game', async () => {
    await compare('concept/play.png', [{ kind: 'colour', name: 'hat', shown: '#111111', wanted: '#eeeeee' }, { kind: 'size', name: 'hat', shown: [9, 9], wanted: [20, 20] }]);
    expect(await check()).toEqual([]);
  });

  it('keeps when it was first found, and says at most two lines', async () => {
    const now = vi.spyOn(Date, 'now'), at = Date.now();
    now.mockReturnValue(at - 3 * 3600_000);
    await play({ 'concept/play.png': small('Start', 'Buy') });
    now.mockReturnValue(at - 40 * 60_000);
    await play({ 'concept/play.png': small('Start'), 'concept/bag.png': [{ kind: 'enlarged', name: 'panel', source: [100, 100], shown: [300, 300], scale: [3, 3] }] });
    now.mockReturnValue(at);
    expect(open(await check())).toEqual([
      'Found 3 hours ago and not seen repaired since: beside concept/play.png a text is too small to read ("Start"). Look again with {"capture":"shot-0","compare":"concept/play.png"} in the --script of a playtest.',
      expect.stringMatching(/^Found 40 minutes ago .*beside concept\/bag\.png panel is enlarged and looks blurred.* Tell the user what you leave as it is\.$/u),
    ]);
    await walk({ wrong: ['stopped'] });
    expect(open(await check())).toEqual([expect.stringMatching(/^Found a minute ago .*in garden something stops the hero/u), expect.stringMatching(/^Not seen repaired either: concept\/play\.png, concept\/bag\.png\. /u)]);
  });
});

describe('what belongs to the game as it is', () => {
  const frozenAt = async (id: string, at: number) => { const copy = path.join(gameFrozenDir(game.artifactsRoot, 'game'), id); await mkdir(copy, { recursive: true }); await utimes(copy, at / 1000, at / 1000); return id; };

  it('a frozen copy adds what it shows, unless the game was looked at since', async () => {
    const early = await frozenAt('0123abcd-012345', Date.now() - 60_000);
    // The worker that plays the copy repairs nothing, so it is not reminded.
    expect(await walk({ wrong: ['hero-through'], frozen: early })).toHaveLength(1);
    expect(open(await walk({ place: 'cave', frozen: early }))).toEqual([]);
    expect(open(await play())).toHaveLength(1);
    await walk();
    expect(open(await play())).toEqual([]);
    await walk({ wrong: ['hero-through'], frozen: early });
    expect(open(await play())).toEqual([]);
  });

  it('a frozen copy closes what is older than itself, and the game before the turn says nothing', async () => {
    await walk({ wrong: ['stopped'] });
    await walk({ frozen: '0123abcd-bef345' });
    expect(open(await play())).toHaveLength(1);
    await walk({ frozen: await frozenAt('0123abcd-aaaaaa', Date.now() - 60_000) });
    expect(open(await play())).toHaveLength(1);
    await pass();
    await walk({ frozen: await frozenAt('0123abcd-bbbbbb', Date.now()) });
    expect(open(await play())).toEqual([]);
  });

  it('a check that could not run neither reminds nor closes', async () => {
    await walk({ wrong: ['stopped'] });
    expect(await register({ status: 'unavailable' })).toEqual([]);
    expect(open(await play())).toHaveLength(1);
  });

  it('an undone turn takes its repairs and its findings back, and a copied game has the same open', async () => {
    await walk({ wrong: ['hero-through'] });
    const between = await pass();
    insertProject(game.db, { id: 'copy', name: 'Copy', createdAt: 1, updatedAt: 1, metadata: game.project().metadata! });
    await game.keeper.copied('game', 'copy');
    expect(JSON.parse(await readFile(path.join(gameVerifyArtifactDir(game.artifactsRoot, 'copy'), 'open-faults.json'), 'utf8')).looks).toHaveLength(1);
    await walk({ run: 'run-2' });
    await compare('concept/play.png', part('jar'), {}, 'run-2');
    expect(open(await play())).toEqual([expect.stringContaining('concept/play.png')]);
    await game.keeper.restored('game', between);
    expect(open(await play())).toEqual([expect.stringContaining('in garden')]);
  });

  it('a map or picture that is gone reminds of nothing', async () => {
    await walk({ wrong: ['hero-through'] });
    await compare('concept/play.png', part('jar'));
    await rm(path.join(game.folder(), 'maps/garden.json'));
    expect(open(await check())).toEqual([expect.stringContaining('concept/play.png')]);
    await rm(path.join(game.folder(), 'concept/play.png'));
    expect(await check()).toEqual([]);
  });

  it('works without the file, and with one that cannot be read', async () => {
    expect(await check()).toEqual([]);
    await writeFile(path.join(dir, 'open-faults.json'), '{');
    expect(await check()).toEqual([]);
    await walk({ wrong: ['stopped'] });
    expect(open(await check())).toHaveLength(1);
  });

  it('refuses a place that lies outside of the game', async () => {
    await expect(walk({ place: '../garden', wrong: ['stopped'] })).rejects.toThrow('Invalid playtest walk');
  });

  it('is there for the game view beside the last check', async () => {
    await check();
    await walk({ wrong: ['hero-through'] });
    const latest = await (await fetch(`${server.base}/game/game/verify/latest`)).json() as GameVerifyResult;
    expect(latest.open).toMatchObject([{ place: 'garden', faults: [{ kind: 'hero-through' }] }]);
  });
});
