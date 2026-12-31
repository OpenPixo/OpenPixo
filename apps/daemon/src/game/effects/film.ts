import type { GameEffect, GameEffectLayer } from '@openpixo/contracts';

/** What of game-sdk/openpixo-effects/web/pixo-effects.ts is used here. */
interface Piece { show(x: number, y: number, turn: number, wide: number, tall: number, alpha: number, tint: number | null, foot: number): void; remove(): void }
interface Player { new(stage: { width(art: string): number; add(art: string, layer: GameEffectLayer, order: number): Piece }, find: (name: string) => GameEffect): {
  play(effect: GameEffect, x: number, y: number, options: { size: number; aim: number; seed: number }): { move(x: number, y: number, aim: number): void; stop(): void }; advance(seconds: number): void; readonly busy: boolean;
} }

/** One picture as it lies on the screen, in pixels of the game. */
export interface Shown { art: string; light: boolean; place: number; order: number; foot: number; x: number; y: number; turn: number; wide: number; tall: number; alpha: number; tint: number | null; pivot: readonly [number, number] }
export interface Take {
  at: readonly [number, number];
  /** It flies from here to `at`, at `speed` pixels a second. */
  from?: readonly [number, number] | undefined; speed: number;
  /** What plays where it arrives. */
  then?: GameEffect | undefined;
  size: number; aim: number;
}

export const FRAME = 1 / 60;
const LONGEST = 6, PLACES = ['ground', 'among', 'front'];
/** How long something that never ends is watched when it doesn't fly anywhere. */
const LINGERS = 1.2;

/** Runs the player that the game gets, and notes every frame. */
export async function filmEffect(script: string, effect: GameEffect, take: Take, width: (art: string) => number): Promise<Shown[][]> {
  const { PixoEffects } = await import(`data:text/javascript;base64,${Buffer.from(script).toString('base64')}`) as { PixoEffects: Player };
  const there = new Map<Piece, Shown>();
  const effects = new PixoEffects({
    width,
    add(art, layer, order) {
      const shown: Shown = { art, light: layer.light === true, place: PLACES.indexOf(String(layer.place ?? 'front')), order, foot: 0, x: 0, y: 0, turn: 0, wide: 0, tall: 0, alpha: 0, tint: null, pivot: (layer.pivot as [number, number] | undefined) ?? [0.5, 0.5] };
      const piece: Piece = { show(x, y, turn, wide, tall, alpha, tint, foot) { Object.assign(shown, { x, y, turn, wide, tall, alpha, tint, foot }); there.set(piece, shown); }, remove() { there.delete(piece); } };
      return piece;
    },
  }, () => effect);
  const { at, from, speed, then, size } = take, way = from ? Math.hypot(at[0] - from[0], at[1] - from[1]) : 0, arrives = from ? way / speed : LINGERS;
  const aim = from ? Math.atan2(at[1] - from[1], at[0] - from[0]) : take.aim, start = from ?? at, run = effects.play(effect, start[0], start[1], { size, aim, seed: 1 });
  const frames: Shown[][] = [], note = () => frames.push([...there.values()].filter(one => one.alpha > 0.004).map(one => ({ ...one })).sort((a, b) => a.place - b.place || (a.place === 1 ? a.foot - b.foot : 0) || a.order - b.order));
  note();
  let gone = false;
  for (let time = FRAME; time <= LONGEST && (effects.busy || !gone); time += FRAME) {
    if (!gone) {
      const part = from ? Math.min(1, time / arrives) : 0;
      run.move(start[0] + (at[0] - start[0]) * part, start[1] + (at[1] - start[1]) * part, aim);
      if (time >= arrives) { gone = true; run.stop(); if (then) effects.play(then, at[0], at[1], { size, aim, seed: 2 }); }
    }
    effects.advance(FRAME);
    note();
    if (gone && !effects.busy) break;
  }
  while (frames.length > 1 && !frames.at(-1)!.length) frames.pop();
  return frames;
}
