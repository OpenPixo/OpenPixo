import type { GameEngineId } from './game-project.js';
import { MOTION_MODES, type MotionMode, type MotionPlayer } from './pixo-motion.js';

/**
 * Which engine's player can play which kind of moving character. This is the only place that says so: installing, the
 * warnings before paying, `pixo motion`, the game prompt and the pages all ask here. `e2e/tests/motion/player-modes.test.ts`
 * holds it against the player files in `game-sdk/openpixo-motion`, so a player that learns a kind changes this table too.
 */
export const MOTION_ENGINE_MODES = {
  web: MOTION_MODES,
  phaser: MOTION_MODES,
  godot: ['bust'],
  // no player yet
  unity: [],
} as const satisfies Record<MotionPlayer | 'unity', readonly MotionMode[]>;
export type MotionEngine = keyof typeof MOTION_ENGINE_MODES;

/** The row of the table for a game's engine. An engine that is not here has no player. */
const ROW: Partial<Record<GameEngineId, MotionEngine>> = { 'web-generic': 'web', threejs: 'web', phaser: 'phaser', godot: 'godot', unity: 'unity' };

const plays = (engine: MotionEngine, mode: MotionMode): boolean => (MOTION_ENGINE_MODES[engine] as readonly MotionMode[]).includes(mode);

/** Whether a game made with this engine can play this kind. `null` while the engine is not known: nobody can say yet. */
export function motionPlaysIn(engine: GameEngineId | null | undefined, mode: MotionMode): boolean | null {
  if (!engine || engine === 'unknown') return null;
  const row = ROW[engine];
  return row ? plays(row, mode) : false;
}

/** The engines that can play this kind. */
export const motionEnginesFor = (mode: MotionMode): MotionEngine[] => (Object.keys(MOTION_ENGINE_MODES) as MotionEngine[]).filter(engine => plays(engine, mode));

const NAMES: Record<MotionEngine, string> = { web: 'web', phaser: 'Phaser', godot: 'Godot', unity: 'Unity' };
/** The same in English, for the command line and agents: "web, Phaser and Godot". */
export const motionEngineWords = (mode: MotionMode): string => new Intl.ListFormat('en-GB').format(motionEnginesFor(mode).map(engine => NAMES[engine]));
/** What each kind is called in a sentence. */
export const MOTION_MODE_WORDS: Record<MotionMode, string> = { bust: 'Bust characters', full: 'Full-body characters', 'living-cg': 'Living CGs' };
