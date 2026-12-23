import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { MOTION_ENGINE_MODES, MOTION_MODES, MOTION_PLAYERS, motionEngineWords, motionPlaysIn, type MotionEngine, type MotionMode } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';

/**
 * Which player can play which kind of moving character is written down once, in `MOTION_ENGINE_MODES`, and people pay
 * on the strength of it. Here the players themselves are asked: a kind counts as played when the player knows what
 * only that kind's files have. A player that is updated without the table, or the other way round, fails here.
 */
const SDK = path.resolve(import.meta.dirname, '../../../game-sdk/openpixo-motion');
const read = (file: string): string => existsSync(path.join(SDK, file)) ? readFileSync(path.join(SDK, file), 'utf8') : '';
/** The parts only a full-body file has. */
const FULL_BODY_PARTS = ['legs', 'skirtF', 'tailB', 'groundShadow'];

/** What a player's own code can play: a bust needs the grid every standing file has. */
function modesIn(source: string, knows: (part: string) => boolean): MotionMode[] {
  if (!/\.grid\b/u.test(source)) return [];
  return ['bust', ...(FULL_BODY_PARTS.every(knows) ? ['full' as const] : []), ...(/["']living-cg["']/u.test(source) ? ['living-cg' as const] : [])];
}

const PLAYERS: Record<MotionEngine, () => MotionMode[]> = {
  web: () => { const source = read('web/pixo-motion.min.js'); return modesIn(source, part => new RegExp(`["'.]${part}\\b`, 'u').test(source)); },
  // the Phaser player is the web player on a Phaser image
  phaser: () => /import \{ createPixoMotion \} from '\.\/pixo-motion\.min\.js'/u.test(read('phaser/pixo-motion-phaser.js')) ? PLAYERS.web() : [],
  // the Godot player looks every part's kind up in a fixed table, and stops at one that is not there
  godot: () => {
    const source = read('godot/addons/pixo_motion/pixo_motion.gd'), kinds = /^const KIND := (\{[^}]*\})/mu.exec(source)?.[1] ?? '{}';
    return modesIn(source, part => Object.hasOwn(JSON.parse(kinds) as object, part));
  },
  unity: () => existsSync(path.join(SDK, 'unity')) ? modesIn(read('unity/PixoMotion.cs'), () => true) : [],
};

describe('which player can play which kind of moving character', () => {
  it.each(Object.keys(MOTION_ENGINE_MODES) as MotionEngine[])('[P1] is what the %s player\'s own files say', engine => {
    expect(PLAYERS[engine]()).toEqual([...MOTION_ENGINE_MODES[engine]]);
  });

  it('[P1] has a row for every player, and an answer for every kind', () => {
    for (const player of MOTION_PLAYERS) expect(MOTION_ENGINE_MODES[player].length, player).toBeGreaterThan(0);
    for (const mode of MOTION_MODES) expect(motionPlaysIn('phaser', mode), mode).toBe(true);
  });

  it('[P1] answers for a game by its engine, and says nothing while that is not known', () => {
    expect([motionPlaysIn('godot', 'bust'), motionPlaysIn('godot', 'full'), motionPlaysIn('godot', 'living-cg')]).toEqual([true, false, false]);
    expect([motionPlaysIn('threejs', 'living-cg'), motionPlaysIn('web-generic', 'full')]).toEqual([true, true]);
    expect([motionPlaysIn('unity', 'bust'), motionPlaysIn('cocos-creator', 'bust')]).toEqual([false, false]);
    expect([motionPlaysIn('unknown', 'full'), motionPlaysIn(undefined, 'full')]).toEqual([null, null]);
    expect([motionEngineWords('bust'), motionEngineWords('full'), motionEngineWords('living-cg')]).toEqual(['web, Phaser and Godot', 'web and Phaser', 'web and Phaser']);
  });
});
