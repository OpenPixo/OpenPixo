import { describe, expect, it } from 'vitest';
import { GAME_ASSERTION_LIMITS, evaluateGameAssertions, gameAssertionsFor, gameStarterPlaytest, type GameSnapshot } from '@openpixo/contracts';
import { createBoardSession } from '../../game-templates/phaser3-vite/files/src/kit.ts';
import * as quests from '../../game-sdk/openpixo-gameplay/quests.ts';
import * as inventory from '../../game-sdk/openpixo-gameplay/inventory.ts';
import * as events from '../../game-sdk/openpixo-gameplay/events.ts';
import * as persistence from '../../game-sdk/openpixo-gameplay/persistence.ts';
import * as deckbuilder from '../../game-sdk/openpixo-gameplay/deckbuilder.ts';
import * as towers from '../../game-sdk/openpixo-gameplay/tower-defense.ts';
import * as farming from '../../game-sdk/openpixo-gameplay/farming.ts';
import * as rpg from '../../game-sdk/openpixo-gameplay/rpg.ts';
import * as tactics from '../../game-sdk/openpixo-gameplay/tactics.ts';
import * as management from '../../game-sdk/openpixo-gameplay/management.ts';

// A module's default actions and the shared playtest preset must agree on what
// the player actually achieves, even after continuing from a save mid-loop.
const cases = [
  { genre: 'deckbuilder', module: deckbuilder, path: 'round', wrong: 0 },
  { genre: 'tower-defense', module: towers, path: 'wave', wrong: 0 },
  { genre: 'turn-based-rpg', module: rpg, path: 'enemyHp', wrong: 1 },
  { genre: 'tactics', module: tactics, path: 'actions', wrong: 0 },
  { genre: 'management', module: management, path: 'capacity', wrong: 0 },
];

describe('playable Phaser modules', () => {
  const helpers = { quests, events, inventory, persistence };

  it.each([{}, { persistence }, { quests, events, inventory }, helpers])('replays farming controls and rejects a missing storage operation %#', modules => {
    for (const omit of ['', 's', 'r', 'l']) {
      const game = createBoardSession(farming, {}, modules);
      const snapshots: GameSnapshot[] = [];
      let saved = '';
      const store = { setItem(_key: string, value: string) { saved = value; }, getItem: () => saved };
      for (const step of gameStarterPlaytest('farming')!.script) {
        if ('capture' in step) snapshots.push({ step: step.capture, state: game.state() });
        if (!('key' in step) || step.key === omit) continue;
        if (step.key === 'Enter') game.act(game.actions()[0]!.id);
        else if (step.key === 's') game.save(store, 'test');
        else if (step.key === 'r') game.restart();
        else if (step.key === 'l' && saved) game.load(store, 'test');
        else if (step.key === 'l') expect(() => game.load(store, 'test')).toThrow();
        else throw new Error('Unexpected control ' + step.key);
      }
      const report = evaluateGameAssertions(snapshots, gameAssertionsFor('life-sim'));
      expect(report.ok, JSON.stringify(report.checks.filter(c => !c.ok))).toBe(!omit);
    }
  });

  it.each([...cases, { genre: 'life-sim', module: farming }])('connects $genre actions to one durable quest reward', ({ module }) => {
    let saved = '';
    const store = { setItem(_key: string, value: string) { saved = value; }, getItem: () => saved };
    const game = createBoardSession(module, {}, helpers);
    expect(game.state().quest).toMatchObject({ progress: 0, seals: 0 });
    for (const step of module.demoSteps) {
      game.act(step);
      const before = game.state();
      game.save(store, 'test');
      expect(JSON.parse(saved).modules.quest).toBeDefined();
      game.restart();
      expect(game.state().quest?.progress).toBe(0);
      game.load(store, 'test');
      expect(game.state().quest).toEqual(before.quest);
    }
    expect(game.state().quest).toMatchObject({ claimed: true, seals: 1 });
    game.load(store, 'test');
    expect(game.state().quest?.seals).toBe(1);
  });

  it('rejects broken writes, mismatched rewards and bad rules without changing the running game', () => {
    const game = createBoardSession(farming, {}, helpers);
    expect(() => game.save({ setItem() { throw new Error('quota'); } }, 'test')).toThrow('quota');
    expect(game.state().saves).toBe(0);
    for (const id of ['plant-berry', 'sleep', 'sleep', 'harvest', 'craft', 'sell']) game.act(id);
    expect(game.state().quest).toMatchObject({ claimed: true, seals: 1 });
    game.act('reload');
    expect(game.state().loads).toBe(0);
    let saved = '';
    game.save({ setItem(_key, value) { saved = value; } }, 'test');
    game.restart();
    const before = game.state();
    for (const key of ['quest', 'save', 'step']) {
      const bad = JSON.parse(saved);
      bad.modules[key] = null;
      expect(() => game.load({ getItem: () => JSON.stringify(bad) }, 'test')).toThrow();
      expect(game.state()).toEqual(before);
    }
    const forged = JSON.parse(saved);
    forged.modules.quest.seals = 2;
    expect(() => game.load({ getItem: () => JSON.stringify(forged) }, 'test')).toThrow(/reward/);
    expect(game.state()).toEqual(before);
    const legacy = JSON.stringify({ save: JSON.parse(saved).modules.save, step: 0 });
    game.load({ getItem: () => legacy }, 'test');
    expect(game.state()).toMatchObject({ coins: 19, quest: { progress: 0, seals: 0 } });
  });

  it('keeps large crop catalogues within the capture limit without losing held stock', () => {
    const crops = Array.from({ length: 500 }, (_, i) => ({ ...farming.defaultCrops[0]!, id: 'herb-' + i }));
    const game = createBoardSession(farming, { crops });
    game.act('plant-herb-499');
    game.act('sleep');
    game.act('harvest');
    expect(JSON.stringify(game.state()).length).toBeLessThan(GAME_ASSERTION_LIMITS.snapshotBytes);
    expect(game.state().inventory).toContainEqual({ id: 'herb-499', harvest: 2, goods: 0 });
  });

  it.each(cases)('[P0] $genre restores progress and detects a broken final step', ({ genre, module, path, wrong }) => {
    const game = module.createKit();
    const snapshots: GameSnapshot[] = [];
    for (const step of module.demoSteps) {
      const restored = module.createKit();
      restored.load(game.save());
      expect(restored.state()).toEqual(game.state());
      expect(restored.actions().map(action => action.id)).toContain(step);
      game.act(step);
      restored.act(step);
      expect(restored.state()).toEqual(game.state());
      snapshots.push({ step, state: restored.state() });
    }

    const assertions = gameAssertionsFor(genre);
    expect(assertions.length).toBeGreaterThan(0);
    const valid = evaluateGameAssertions(snapshots, assertions);
    expect(valid.ok, JSON.stringify(valid.checks.filter(check => !check.ok))).toBe(true);

    const last = snapshots.at(-1)!;
    const broken = [...snapshots.slice(0, -1), { step: last.step, state: { ...last.state, [path]: wrong } }];
    const failed = evaluateGameAssertions(broken, assertions);
    expect(failed.ok).toBe(false);
    expect(failed.checks).toContainEqual(expect.objectContaining({ step: last.step, path, ok: false }));
  });
});
