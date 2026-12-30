import { components, enclosed, maskOf, pixels, spread, type Gray, type Ids } from './raster.js';

/** Up to this wide, in thousandths of the picture's short side, a thing is a small mark. A map places larger ones well enough. */
const SMALL = 110;
/** What went away with a thing differs at least this much. */
const GONE = 40;

/**
 * Maps draw small marks larger than they are, and some of them a few pixels off, so that a cut along the map bites into them (camp-day,
 * 2026-12-30: ticks, smiles and a moon on their cards). A mark that lies on something is therefore cut along what went away with it.
 */
export function fitMarks(ids: Ids, change: Gray, deeper: Ids, u: number): Ids {
  const { w, h } = ids, size = new Map<number, number>(), lying = new Map<number, number>();
  for (let i = 0; i < ids.data.length; i++) { const id = ids.data[i]!; if (id) { size.set(id, (size.get(id) ?? 0) + 1); if (deeper.data[i]) lying.set(id, (lying.get(id) ?? 0) + 1); } }
  const marks = new Set([...size].filter(([id, n]) => n < (SMALL * u) ** 2 && (lying.get(id) ?? 0) > 0.6 * n).map(([id]) => id));
  if (!marks.size) return ids;

  // Each area that went away belongs to the thing it touches most on the map, where a mark also reaches into its neighbours.
  const areas = components(maskOf(ids, i => change.data[i]! > GONE)), touch = new Map<number, Map<number, number>>();
  for (let i = 0; i < ids.data.length; i++) if (areas.data[i] && ids.data[i]) {
    const on = touch.get(areas.data[i]!) ?? new Map<number, number>();
    on.set(ids.data[i]!, (on.get(ids.data[i]!) ?? 0) + 1); touch.set(areas.data[i]!, on);
  }
  const owner = new Map<number, number>(), real = new Map<number, number>(), unsure: [number, [number, number][]][] = [];
  const give = (area: number, id: number) => { owner.set(area, id); real.set(id, (real.get(id) ?? 0) + areas.sizes[area]!); };
  for (const [area, on] of touch) {
    const near = [...on].sort((a, b) => b[1] - a[1]), [id, most] = near[0]!, all = near.reduce((sum, [, n]) => sum + n, 0), n = areas.sizes[area]!;
    if (most >= 0.6 * all && (most >= 0.25 * n || most === all && n <= 1.5 * size.get(id)!)) { if (marks.has(id)) give(area, id); }
    else if (near.length > 1 && near.every(([one]) => marks.has(one))) unsure.push([area, near]);
  }
  // The star beside a moon and the steam over a bowl belong to the nearest mark.
  const beside = spread({ w, h, data: ids.data.map(id => marks.has(id) ? id : 0) }, maskOf(ids, i => !ids.data[i] || marks.has(ids.data[i]!)), pixels(12 * u)), reach = new Map<number, Map<number, number>>();
  for (let i = 0; i < beside.data.length; i++) { const area = areas.data[i]!, id = beside.data[i]!; if (area && id && !touch.has(area) && deeper.data[i]) { const on = reach.get(area) ?? new Map<number, number>(); on.set(id, (on.get(id) ?? 0) + 1); reach.set(area, on); } }
  for (const [area, on] of reach) { const n = areas.sizes[area]!, [[id, most]] = [...on].sort((a, b) => b[1] - a[1]) as [[number, number]]; if (n > 9 * u * u && n < 0.3 * size.get(id)! && most > 0.25 * n) give(area, id); }
  // One between two marks belongs to the one that has the least so far.
  const share = (id: number) => (real.get(id) ?? 0) / size.get(id)!;
  for (const [area, near] of unsure) {
    const [id] = near.filter(([, n]) => n > 0.1 * areas.sizes[area]!).sort((a, b) => share(a[0]) - share(b[0]))[0] ?? near[0]!;
    give(area, id);
  }
  const fits = new Set([...real].filter(([id, n]) => n > 0.3 * size.get(id)! && n < 1.5 * size.get(id)!).map(([id]) => id));
  if (!fits.size) return ids;

  const next: Ids = { w, h, data: new Int32Array(w * h) };
  for (let i = 0; i < next.data.length; i++) { const id = ids.data[i]!, on = owner.get(areas.data[i]!); next.data[i] = on !== undefined && fits.has(on) ? on : fits.has(id) ? 0 : id; }
  // Eyes and a mouth as dark as the plate behind them went away unseen.
  for (const id of fits) {
    const holes = enclosed(maskOf(ids, i => next.data[i] === id)), covered = new Map<number, number>();
    for (let i = 0; i < holes.data.length; i++) if (holes.data[i] && ids.data[i] === id) covered.set(holes.data[i]!, (covered.get(holes.data[i]!) ?? 0) + 1);
    for (let i = 0; i < holes.data.length; i++) { const hole = holes.data[i]!; if (hole && !next.data[i] && (holes.sizes[hole]! < 0.05 * real.get(id)! || (covered.get(hole) ?? 0) > 0.5 * holes.sizes[hole]!)) next.data[i] = id; }
  }
  return next;
}
