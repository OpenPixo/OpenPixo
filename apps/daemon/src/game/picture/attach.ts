import type { GamePictureList, GamePicturePoint, GamePictureScenePart } from '@openpixo/contracts';
import type { Sprite } from './raster.js';

/** A doorway in its gate, a pane in its frame: what fills another thing's opening moves with it. */
export function attach(parts: GamePictureScenePart[], list: GamePictureList, sprites: ReadonlyMap<string, Sprite>, u: number): void {
  const asked = new Map(list.layers.flatMap(layer => layer.parts ?? []).flatMap(part => part.with ? [[part.id, part.with] as const] : []));
  const corners = (part: GamePictureScenePart): GamePicturePoint[] => (part.outline ?? []).map(([x, y]) => [x + part.x, y + part.y]);
  /** How much of a part lies on the other's own pixels instead of in its opening. */
  const covered = (part: GamePictureScenePart, on: GamePictureScenePart) => {
    const a = sprites.get(part.id)!, b = sprites.get(on.id)!;
    let all = 0, both = 0;
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
      if (a.data[(y * a.w + x) * 4 + 3]! <= 127) continue;
      all++;
      const i = x + part.x - on.x, j = y + part.y - on.y;
      if (i >= 0 && j >= 0 && i < b.w && j < b.h && b.data[(j * b.w + i) * 4 + 3]! > 127) both++;
    }
    return both / Math.max(1, all);
  };
  const within = (part: GamePictureScenePart, on: GamePictureScenePart) => {
    const outline = corners(on), points = corners(part);
    if (outline.length < 3 || points.length < 3) return false;
    return [1, -1].some(sign => points.every(([x, y]) => outline.every(([x0, y0], i) => {
      const [x1, y1] = outline[(i + 1) % outline.length]!;
      return sign * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) / (Math.hypot(x1 - x0, y1 - y0) + 1e-6) > -6 * u;
    })));
  };
  const fixed = parts.filter(part => ['solid', 'scenery'].includes(part.does ?? 'solid'));
  for (const part of parts) if (asked.has(part.kind)) part.with = asked.get(part.kind)!;
  for (const part of fixed) {
    if (part.with) continue;
    const holder = fixed.find(on => on !== part && on.w * on.h > part.w * part.h && within(part, on) && covered(part, on) < 0.3);
    if (holder) part.with = holder.id;
  }
}
