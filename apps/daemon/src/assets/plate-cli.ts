import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { measurePaintedPlate, PRODUCT_CLI_NAME, type PaintedPlate, type PlateSides } from '@openpixo/contracts';
import { decode, findPictures } from './repaint/files.js';

/** `pixo asset plate`: where words may lie on a painted button, panel or scroll, and what of it may not be stretched. */
export async function runAssetPlateCli(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help || !positionals.length) {
    console.log(`${PRODUCT_CLI_NAME} asset plate <pictures...> [--json]
Finds the free middle of painted buttons, panels, cards and scrolls. Words that stay in it touch no frame.
room: how far the frame reaches in from the left, top, right and bottom side, in the picture's pixels (Godot's content margins, CSS padding).
corners: what keeps its size when the plate grows (texture margins of a nine-slice, border-image-slice).`);
    if (!values.help) process.exitCode = 1;
    return;
  }
  const plates: { path: string; width: number; height: number; plate: PaintedPlate | null }[] = [];
  for (const file of await findPictures(process.cwd(), positionals)) {
    const { w: width, h: height, data } = await decode(await readFile(file), file);
    plates.push({ path: file, width, height, plate: measurePaintedPlate({ width, height, data }) });
  }
  if (values.json) { process.stdout.write(`${JSON.stringify({ plates }, null, 2)}\n`); return; }
  const sides = ({ left, top, right, bottom }: PlateSides): string => `left ${left}, top ${top}, right ${right}, bottom ${bottom}`;
  for (const { path: file, width, height, plate } of plates) console.log(`${file} (${width}x${height}): ${plate ? `room ${sides(plate.room)}; corners ${sides(plate.corners)}` : 'no free middle to put words in'}`);
}
