import { cropRgba, cutDrawings, encodePng, measureFrame, readRgba, resizeRgba, sheetCells, type Rgba } from '../../assets/ops/frames.js';

/** Up to here black is the paper of a sheet of light, and not a dim light. */
const PAPER = 10;
export interface CutPart { name: string; image: Buffer; /** It runs into the drawing next to it or off the sheet. */ cut: boolean }

/** Light on black becomes light on nothing: how bright it was is how much of it there is. */
function offBlack({ data }: Rgba): void {
  for (let i = 0; i < data.length; i += 4) {
    const most = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
    if (most) for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c]! / most * 255);
    data[i + 3] = Math.round(Math.max(0, most - PAPER) / (255 - PAPER) * data[i + 3]!);
  }
}

/** Takes a painted sheet apart. Every part is trimmed and at most twice as wide as `drawn`, the widest it is ever shown. */
export async function cutSheet(file: string, columns: number, rows: number, names: readonly (string | null)[], light: boolean, drawn: (name: string) => number | null): Promise<CutPart[]> {
  const sheet = await readRgba(file), parts: CutPart[] = [];
  if (light) offBlack(sheet);
  else {
    let clear = 0;
    for (let i = 3; i < sheet.data.length; i += 4) if (sheet.data[i]! < 5) clear++;
    if (clear < sheet.width * sheet.height * 0.05) throw new Error('This sheet has no transparent background. Solid parts are made with --transparent. Light painted on black is cut with --light');
  }
  const { frames, cut } = cutDrawings(sheet, sheetCells(sheet.width, sheet.height, columns, rows).slice(0, names.length));
  for (const [i, name] of names.entries()) {
    if (!name) continue;
    const { bounds } = measureFrame(frames[i]!);
    if (!bounds) throw new Error(`The cell of "${name}" is empty`);
    const whole = cropRgba(frames[i]!, bounds), most = drawn(name), part = most ? Math.min(1, most * 2 / whole.width) : 1;
    parts.push({ name, cut: cut[i]!, image: await encodePng(part < 1 ? await resizeRgba(whole, Math.max(1, Math.round(whole.width * part)), Math.max(1, Math.round(whole.height * part)), false) : whole) });
  }
  return parts;
}
