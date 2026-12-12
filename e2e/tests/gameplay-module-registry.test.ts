import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  GAME_HELPER_IDS, GAME_MODULE_IDS, GAME_MODULE_REGISTRY, evaluateGameAssertions,
  gameAssertionsFor, gameStarterModules, gameStarterPlaytest, parseGamePlaytestRequest,
  resolveGameModules, type GameSnapshot,
} from '@openpixo/contracts';
import { createActionKit, type ActionModules } from '../../game-sdk/openpixo-gameplay/action-rpg.ts';

const sdk = new URL('../../game-sdk/openpixo-gameplay/', import.meta.url);

it('[P0] matches every installable module to a case-sensitive SDK filename', () => {
  const files = readdirSync(sdk, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => entry.name);
  expect(files.sort()).toEqual(GAME_MODULE_IDS.map(id => id + '.ts').sort());
  expect(Object.keys(GAME_MODULE_REGISTRY).sort()).toEqual([...GAME_MODULE_IDS].sort());
  for (const id of GAME_MODULE_IDS) {
    const order = resolveGameModules([id]);
    expect(order.at(-1)).toBe(id);
    expect(new Set(order).size).toBe(order.length);
    order.forEach((item, index) => {
      for (const dependency of GAME_MODULE_REGISTRY[item].requires) {
        expect(order.slice(0, index), item).toContain(dependency);
      }
    });
  }
});

it('[P0] installs only helpers on a Three.js board with no playable kit', () => {
  const ids = gameStarterModules('threejs-vite', {
    perspective: 'top-down-3d', architecture: { world: 'board' }, modules: ['crafting', 'building', 'quests'],
  });
  expect([...ids].sort()).toEqual(['building', 'crafting', 'events', 'inventory', 'map', 'quests']);
  for (const id of ids) expect(GAME_HELPER_IDS).toContain(id);
});

it.each(['action-rpg', 'roguelike'])('[P0] replays the %s starter using only its selected modules', async genre => {
  const ids = gameStarterModules('phaser3-vite', { genre, perspective: 'isometric-2d' });
  expect(ids).toContain('action-rpg');
  expect(ids.includes('runs')).toBe(genre === 'roguelike');
  expect(ids.includes('dungeon')).toBe(genre === 'roguelike');
  // Loading every helper here could mask a missing dependency in a newly generated project.
  const modules = Object.fromEntries(await Promise.all(ids.map(async id =>
    [id, await import(new URL(id + '.ts', sdk).href)] as const))) as ActionModules;
  const request = parseGamePlaytestRequest({ ...gameStarterPlaytest(genre), assertGenre: genre });
  const rules = gameAssertionsFor(genre);
  function replay(skipLastInput: boolean) {
    const game = createActionKit(modules);
    const snapshots: GameSnapshot[] = [];
    const lastKey = request.script.map(step => 'key' in step).lastIndexOf(true);
    for (const [index, step] of request.script.entries()) {
      if ('wait' in step) game.tick(step.wait / 1000);
      else if ('capture' in step) snapshots.push({ step: step.capture, state: game.state() });
      else if ('key' in step && 'press' in step && step.key === 'Enter') {
        if (!skipLastInput || index !== lastKey) expect(game.act('next')).toBe(true);
        game.tick((step.holdMs ?? 80) / 1000);
      } else throw new Error('Unhandled starter input ' + JSON.stringify(step));
    }
    return evaluateGameAssertions(snapshots, rules);
  }
  const passed = replay(false);
  expect(passed.ok, JSON.stringify(passed.checks.filter(check => !check.ok))).toBe(true);
  const failed = replay(true);
  expect(failed.checks).toContainEqual(expect.objectContaining({
    step: genre === 'roguelike' ? 'upgrade' : 'exit', ok: false,
  }));
});
