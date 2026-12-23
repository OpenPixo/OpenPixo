import { MOTION_MODE_WORDS, motionEngineWords, motionPlaysIn, type GameEngineId, type MotionMode } from '@openpixo/contracts';
import { ENGINE_NAMES } from '../publish/web-project.js';

/** Where a kind of moving character plays, for the price and the help. */
export const motionPlaysWhere = (mode: MotionMode): string => `${MOTION_MODE_WORDS[mode]} play in ${motionEngineWords(mode)} games.`;

/** Why a game with this engine cannot play this kind, with the engines that can; null when it can, or when its engine is not known yet. */
export function motionEngineRefusal(engine: GameEngineId | null | undefined, mode: MotionMode): string | null {
  if (motionPlaysIn(engine, mode) !== false) return null;
  return `${MOTION_MODE_WORDS[mode]} cannot play in ${ENGINE_NAMES[engine!] ?? engine} games yet. They play in ${motionEngineWords(mode)} games.`;
}
