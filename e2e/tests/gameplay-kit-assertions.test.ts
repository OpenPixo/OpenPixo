import { describe, expect, it } from 'vitest';
import { evaluateGameAssertions, gameAssertionsFor, type GameSnapshot } from '@openpixo/contracts';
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
  { genre: 'life-sim', module: farming, path: 'coins', wrong: -1 },
  { genre: 'turn-based-rpg', module: rpg, path: 'enemyHp', wrong: 1 },
  { genre: 'tactics', module: tactics, path: 'actions', wrong: 0 },
  { genre: 'management', module: management, path: 'capacity', wrong: 0 },
];

describe('playable Phaser modules', () => {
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
