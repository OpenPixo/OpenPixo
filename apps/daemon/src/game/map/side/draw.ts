import sharp from 'sharp';
import { gameSideFloor, type GameMapFinding, type GameSideMap, type GameSidePoint } from '@openpixo/contracts';

const WIDE = 1600, MARGIN = 36, BETWEEN = 34;
/** One row of the drawing shows this many screens at most. */
const SCREENS = 3;
const MARK = { start: '#ffffff', exit: '#40e0ff', thing: '#ffd84a', spawn: '#ff8a5c', problem: '#ff2f3f', lamp: '#ffc070' };
const escape = (text: string) => text.replace(/[&<>"]/gu, one => `&#${one.charCodeAt(0)};`);

/**
 * The place in flat colours with its measures, in rows one below the other: enough to judge its ways, heights and
 * gaps before anything is painted. Problems are numbered in the order of the findings.
 */
export async function drawSide(map: GameSideMap, findings: readonly GameMapFinding[] = []): Promise<Buffer> {
  const { size: [width, height], view, start, hero, ledges = [], things = [], spawns = [], exits = [], lamps = [] } = map, across = Math.min(view[0] * SCREENS, Math.max(width, view[0])), zoom = (WIDE - MARGIN * 2) / across, high = height * zoom;
  const rows = Math.ceil(width / across - 1e-6), full = Math.round(MARGIN + rows * (high + BETWEEN) + MARGIN / 2), n = (value: number) => Math.round(value * 10) / 10;
  const grid = [50, 100, 200, 250, 500, 1000, 2000].find(step => step * zoom >= 60) ?? 5000, parts: string[] = [];
  const word = (x: number, y: number, text: string, color: string, anchor = 'middle') => `<text x="${n(x)}" y="${n(y)}" fill="${color}" text-anchor="${anchor}" stroke="#0a0d12" stroke-width="3" paint-order="stroke">${escape(text)}</text>`;
  for (let row = 0; row < rows; row++) {
    const x0 = row * across, end = Math.min(width, x0 + across), top = MARGIN + row * (high + BETWEEN), at = ([x, y]: GameSidePoint): GameSidePoint => [n((x - x0) * zoom + MARGIN), n(y * zoom + top)], here = (x: number, past = 0) => x + past >= x0 && x - past <= end;
    const lines: string[] = [], over: string[] = [];
    for (let x = Math.ceil(x0 / grid) * grid; x <= end; x += grid) { const [sx] = at([x, 0]); lines.push(`<path d="M${sx} ${n(top)}V${n(top + high)}" stroke="#ffffff" stroke-opacity=".1"/>`); over.push(`<text x="${sx}" y="${n(top - 6)}" fill="#8fa3b0" text-anchor="middle" font-weight="400">${x}</text>`); }
    for (let y = 0; y <= height; y += grid) { const [, sy] = at([0, y]); lines.push(`<path d="M${MARGIN} ${sy}H${n(MARGIN + (end - x0) * zoom)}" stroke="#ffffff" stroke-opacity=".1"/>`); over.push(`<text x="${MARGIN - 5}" y="${sy + 4}" fill="#8fa3b0" text-anchor="end" font-weight="400" font-size="10">${y}</text>`); }
    for (const { at: spot, reach, color = MARK.lamp } of lamps) if (here(spot[0], reach)) { const [x, y] = at(spot); lines.push(`<circle cx="${x}" cy="${y}" r="${n(reach * zoom)}" fill="${color}" fill-opacity=".14" stroke="${color}" stroke-dasharray="4 5"/>`); }
    for (const line of map.ground) lines.push(`<path d="M${at([line[0]![0], height]).join(' ')}L${line.map(point => at(point).join(' ')).join('L')}L${at([line.at(-1)![0], height]).join(' ')}Z" fill="#4c4239"/><path d="M${line.map(point => at(point).join(' ')).join('L')}" fill="none" stroke="#82aa6e" stroke-width="5" stroke-linejoin="round"/>`);
    for (const { id, at: spot, width: wide, moves } of ledges) if (here(spot[0] + wide / 2, wide / 2)) {
      const [x, y] = at(spot), w = n(wide * zoom);
      lines.push(`<path d="M${x} ${y}h${w}l${-Math.min(9, w / 4)} 14h${-(w - 2 * Math.min(9, w / 4))}Z" fill="#5d5147"${moves ? ' stroke="#c9b6ff" stroke-dasharray="5 4"' : ''}/><path d="M${x} ${y}h${w}" stroke="#82aa6e" stroke-width="5"/>`);
      over.push(word(x + w / 2, y + 28, id, moves ? '#c9b6ff' : '#b9d3ab'));
    }
    for (const { id, at: spot, size: [w, h] } of things) if (here(spot[0], w / 2)) { const [x, y] = at(spot); lines.push(`<rect x="${n(x - w * zoom / 2)}" y="${n(y - h * zoom)}" width="${n(w * zoom)}" height="${n(h * zoom)}" fill="${MARK.thing}" fill-opacity=".22" stroke="${MARK.thing}" stroke-width="1.5"/>`); over.push(word(x, y - h * zoom - 5, id, MARK.thing)); }
    for (const { id, at: spot } of spawns) if (here(spot[0])) { const [x, y] = at(spot); over.push(`<circle cx="${x}" cy="${y}" r="5" fill="${MARK.spawn}"/>`, word(x, y - 9, id, MARK.spawn)); }
    for (const { id, at: spot } of exits) if (here(spot[0])) { const [x, y] = at(spot); over.push(`<path d="M${x} ${y}v${n(-90 * zoom - 14)}" stroke="${MARK.exit}" stroke-width="4"/>`, word(Math.min(x, WIDE - MARGIN * 1.5), y - 90 * zoom - 20, id, MARK.exit)); }
    if (here(start[0])) {
      const [x, y] = at(start), [w, h] = hero?.size ?? [view[1] * 0.06, view[1] * 0.1];
      over.push(`<rect x="${n(x - w * zoom / 2)}" y="${n(y - h * zoom)}" width="${n(w * zoom)}" height="${n(h * zoom)}" rx="3" fill="${MARK.start}"/>`, word(Math.max(x, MARGIN + 16), y - h * zoom - 6, 'start', MARK.start));
      if (hero) {
        // The jump that everything is measured with, once, where it starts.
        const [far, up] = hero.jump, foot = gameSideFloor(map, start) ?? start[1], arc = Array.from({ length: 25 }, (_, i) => at([start[0] + far * i / 24, foot - up * 4 * (i / 24) * (1 - i / 24)]).join(' '));
        over.push(`<path d="M${arc.join('L')}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="3 4"/>`);
      }
    }
    if (!row) { const [x, y] = at([Math.min(width - view[0], Math.max(0, start[0] - view[0] / 2)), Math.min(height - view[1], Math.max(0, start[1] - view[1] * 0.7))]); over.push(`<rect x="${x}" y="${y}" width="${n(view[0] * zoom)}" height="${n(view[1] * zoom)}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="12 8"/>`); }
    findings.forEach((found, i) => {
      if (found.level !== 'problem' || !here(found.at[0]) || (row && found.at[0] === x0)) return;
      const [x, y] = at(found.at);
      over.push(`<circle cx="${x}" cy="${y}" r="11" fill="${MARK.problem}" stroke="#fff" stroke-width="2"/><text x="${x}" y="${y + 5}" fill="#fff" text-anchor="middle">${i + 1}</text>`);
    });
    const box = `x="${MARGIN}" y="${n(top)}" width="${n((end - x0) * zoom)}" height="${n(high)}"`;
    parts.push(`<clipPath id="row${row}"><rect ${box}/></clipPath><rect ${box} fill="#1f2c38"/><g clip-path="url(#row${row})">${lines.join('')}</g>${over.join('')}`);
  }
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDE}" height="${full}" font-family="Segoe UI, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-weight="600" font-size="13"><rect width="100%" height="100%" fill="#10141a"/>${parts.join('')}</svg>`)).png({ compressionLevel: 9 }).toBuffer();
}
