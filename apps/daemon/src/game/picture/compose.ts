import type { GamePictureScenePart } from '@openpixo/contracts';
import type { Rgb, Sprite } from './raster.js';
import { paint } from './images.js';
import { shine, type ThrownLight } from './light.js';

/** Everything put back in place. It should look like the picture it came from. */
export interface Pieces { stage: Rgb; parts: GamePictureScenePart[]; sprites: ReadonlyMap<string, Sprite>; lights: ThrownLight[]; rest?: Sprite | undefined }

const IN_FRONT = new Set(['actor', 'player', 'panel', 'button', 'pickup', 'glitter', 'effect', 'light']);
export const inFront = (part: GamePictureScenePart): boolean => IN_FRONT.has(part.does ?? '');

export function compose({ stage, parts, sprites, lights, rest }: Pieces): Rgb {
  const out: Rgb = { ...stage, data: stage.data.slice() }, ordered = [...parts].sort((a, b) => a.z - b.z);
  for (const behind of [true, false]) {
    for (const light of lights) if (light.behind === behind) shine(out, light);
    if (!behind && rest) paint(out, rest, 0, 0);
    for (const part of ordered) if (inFront(part) !== behind) paint(out, sprites.get(part.id)!, part.x, part.y);
  }
  return out;
}
