import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatGameSetup, gameSetupFromCliFlags, runProjectGameSetupCli } from '../../src/game/setup-cli.js';
import { runGameTemplateProjectCli } from '../../src/game/templates-cli.js';

vi.mock('../../src/daemon-url.js', () => ({ resolveDaemonUrl: async () => 'http://127.0.0.1:4555' }));

const deps = { base: 'http://127.0.0.1:4555', requestHeaders: {}, mintImportToken: async () => null };
const architecture = { world: 'rooms', combat: 'active', progression: 'loot' } as const;
const fetchMock = vi.fn<typeof fetch>();
const previousExit = process.exitCode;
const output = () => JSON.parse(String(vi.mocked(process.stdout.write).mock.calls[0]?.[0]));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.exitCode = undefined;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = previousExit;
});

it('sends camera and independent gameplay choices through create-game and returns the raw response', async () => {
  const result = { project: { id: 'p1' }, conversationId: 'c1' };
  fetchMock.mockResolvedValueOnce(Response.json(result));
  await runGameTemplateProjectCli('create-game', {
    json: true, template: 'phaser3-vite', dir: tmpdir(), name: 'example', perspective: 'isometric-2d', ...architecture,
  }, deps);
  expect(fetchMock.mock.calls[0]?.[0]).toBe(deps.base + '/api/projects/game-from-template');
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).setup).toEqual({ perspective: 'isometric-2d', architecture });
  expect(output()).toEqual(result);
});

it('previews, creates and clears requested helpers without persisting their implicit dependencies', async () => {
  const modules = 'quests, crafting,quests';
  fetchMock.mockResolvedValueOnce(Response.json({ templates: [] }));
  await runGameTemplateProjectCli('game-templates', { modules, json: true }, deps);
  expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('modules')).toBe('quests,crafting');
  fetchMock.mockResolvedValueOnce(Response.json({ project: { id: 'p1' } }));
  await runGameTemplateProjectCli('create-game', { template: 'phaser3-vite', modules, dir: tmpdir(), name: 'inventory', json: true }, deps);
  expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).setup).toEqual({ modules: ['quests', 'crafting'] });
  const setup = { architecture, modules: ['quests', 'crafting'] as ('quests' | 'crafting')[] };
  expect(formatGameSetup({ setup, missingSteps: [] })).toContain('modules\tquests,crafting');
  fetchMock.mockResolvedValueOnce(Response.json({ setup })).mockResolvedValueOnce(Response.json({ setup: { architecture } }));
  await runProjectGameSetupCli(['p1', '--modules=', '--json']);
  expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({ setup: { architecture } });
  for (const invalid of ['action-rpg', '../escape', 'quests,,crafting']) {
    await expect(gameSetupFromCliFlags({ modules: invalid })).rejects.toThrow(/modules/);
  }
});

it('updates only the requested choices in game-setup, keeping other answers and displaying them', async () => {
  const result = { setup: { perspective: 'isometric-3d' as const, architecture }, missingSteps: [] };
  fetchMock.mockResolvedValueOnce(Response.json({ setup: { architecture: { ...architecture, world: 'arena' } } }))
    .mockResolvedValueOnce(Response.json(result));
  await runProjectGameSetupCli(['p1', '--perspective', 'isometric-3d', '--world', 'rooms', '--json']);
  expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
  expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ setup: result.setup });
  expect(output()).toEqual(result);
  expect(formatGameSetup(result)).toContain('world\trooms\ncombat\tactive\nprogression\tloot');
});

it('overrides individual fields from a setup file and rejects invalid choices', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pixo-setup-flags-'));
  try {
    const file = join(dir, 'setup.json');
    await writeFile(file, JSON.stringify({ architecture }));
    await expect(gameSetupFromCliFlags({ 'setup-file': file, combat: 'auto', progression: '' }))
      .resolves.toEqual({ architecture: { world: 'rooms', combat: 'auto' } });
    await expect(gameSetupFromCliFlags({ combat: 'unknown' })).rejects.toThrow(/architecture.combat/);
    await writeFile(file, JSON.stringify({ architecture: ['arena'] }));
    await expect(gameSetupFromCliFlags({ 'setup-file': file, world: 'rooms' })).rejects.toThrow(/architecture/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('accepts explicit none, clears individual axes, and never writes invalid setup choices', async () => {
  const base = { genre: 'puzzle', architecture: { world: 'board' as const } };
  await expect(gameSetupFromCliFlags({ combat: 'none', progression: 'none' }, base))
    .resolves.toEqual({ genre: 'puzzle', architecture: { world: 'board', combat: 'none', progression: 'none' } });
  await expect(gameSetupFromCliFlags({ world: '' }, base)).resolves.toEqual({ genre: 'puzzle' });
  fetchMock.mockResolvedValueOnce(Response.json({ setup: base }));
  await runProjectGameSetupCli(['p1', '--combat', 'invalid', '--json']);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(output().error.message).toMatch(/architecture.combat/);
  expect(process.exitCode).toBe(1);
});

it('lists starter compatibility in text and leaves game-templates --json intact', async () => {
  const catalog = { templates: [
    { id: 'kit', name: 'Kit', description: 'Rooms', perspectives: ['isometric-2d'], architecture },
    { id: 'legacy', name: 'Legacy', description: 'Blank' },
  ] };
  fetchMock.mockImplementation(async () => Response.json(catalog));
  await runGameTemplateProjectCli('game-templates', {}, deps);
  expect(console.log).toHaveBeenCalledWith('kit\tKit\tRooms\tperspective=isometric-2d world=rooms combat=active progression=loot');
  expect(console.log).toHaveBeenCalledWith('legacy\tLegacy\tBlank');
  expect(fetchMock.mock.calls[0]?.[0]).toBe(deps.base + '/api/game-templates');
  await runGameTemplateProjectCli('game-templates', { json: true }, deps);
  expect(output()).toEqual(catalog);
});

it('previews only the five compatibility fields without sending notes, art paths or a desktop token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pixo-template-query-'));
  try {
    const file = join(dir, 'setup.json');
    await writeFile(file, JSON.stringify({
      genre: 'action RPG & tactics', perspective: 'isometric-2d', architecture,
      notes: 'private', pitch: 'private pitch', art: { references: ['art/private.png'] },
    }));
    const result = { templates: [], excluded: [
      { id: 'kit', conflicts: [{ field: 'combat', requested: 'none', supported: ['auto'] }] },
    ] };
    const mintImportToken = vi.fn(async () => null);
    fetchMock.mockResolvedValueOnce(Response.json(result));
    await runGameTemplateProjectCli('game-templates', {
      json: true, 'setup-file': file, combat: 'none',
    }, { ...deps, mintImportToken });
    expect(fetchMock).toHaveBeenCalledWith(
      deps.base + '/api/game-templates?genre=action+RPG+%26+tactics&perspective=isometric-2d&world=rooms&combat=none&progression=loot',
      { method: 'GET', headers: {} },
    );
    expect(mintImportToken).not.toHaveBeenCalled();
    expect(output()).toEqual(result);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('explains each exclusion from the daemon together with the compatible starters', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({
    templates: [{ id: 'plain', name: 'Plain', description: 'Blank' }],
    excluded: [{ id: 'kit', conflicts: [
      { field: 'perspective', requested: 'isometric-2d', supported: ['top-down-2d', 'ui-2d'] },
      { field: 'world', requested: 'board', supported: ['arena'] },
    ] }],
  }));
  await runGameTemplateProjectCli('game-templates', { perspective: 'isometric-2d', world: 'board' }, deps);
  expect(fetchMock.mock.calls[0]?.[0]).toBe(deps.base + '/api/game-templates?perspective=isometric-2d&world=board');
  expect(console.log).toHaveBeenCalledWith('plain\tPlain\tBlank');
  expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/excluded.*kit.*perspective=isometric-2d.*top-down-2d.*ui-2d.*world=board.*arena/i));
});

it('rejects an invalid preview before contacting the daemon', async () => {
  await runGameTemplateProjectCli('game-templates', { json: true, combat: 'invalid' }, deps);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(output().error.message).toMatch(/architecture.combat/);
  expect(process.exitCode).toBe(1);
});
