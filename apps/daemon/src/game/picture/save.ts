import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GamePictureScene } from '@openpixo/contracts';
import { pack } from './atlas.js';
import { sprite, writeRgb, writeSprite } from './images.js';
import type { PeeledPicture } from './peel.js';
import type { ThrownLight } from './light.js';
import { contactSheet } from './sheet.js';

function lightSprite({ box, blend, colour, strength }: ThrownLight) {
  const out = sprite(box.w, box.h);
  for (let i = 0; i < strength.data.length; i++) {
    for (let c = 0; c < 3; c++) out.data[i * 4 + c] = Math.round(colour.data[i * 3 + c]!);
    // An added light carries its strength in the colour.
    out.data[i * 4 + 3] = blend === 'add' ? 255 : Math.round(strength.data[i]! * 255);
  }
  return out;
}
/** What the game loads. Files of an earlier cut that this one no longer has are removed. */
export async function saveScene(dir: string, cut: PeeledPicture): Promise<void> {
  await mkdir(dir, { recursive: true });
  const { image, json } = pack(cut.sprites), made = new Set<string>(), put = (name: string) => { made.add(name); return path.join(dir, name); };
  await writeRgb(put('backdrop.png'), cut.stage);
  await writeSprite(put('atlas.png'), image);
  await writeFile(put('atlas.json'), JSON.stringify(json));
  if (cut.beyond) await writeRgb(put('beyond.png'), cut.beyond);
  for (const light of cut.lights) await writeSprite(put(`light-${light.id}.png`), lightSprite(light));
  if (cut.rest) await writeSprite(put('light-rest.png'), cut.rest);
  await writeFile(put('scene.json'), `${JSON.stringify(cut.scene satisfies GamePictureScene, null, 1)}\n`);
  for (const name of await readdir(dir)) if (!made.has(name) && (name === 'beyond.png' || /^light-.*\.png$/u.test(name))) await rm(path.join(dir, name));
}
/** What the agent looks at before it builds on the cut. */
export async function saveProof(dir: string, cut: PeeledPicture): Promise<string[]> {
  await writeFile(path.join(dir, 'parts.jpg'), await contactSheet(cut.scene.parts, cut.sprites));
  await writeRgb(path.join(dir, 'again.jpg'), cut.again);
  await writeRgb(path.join(dir, 'empty.jpg'), cut.stage);
  return ['parts.jpg', 'again.jpg', 'empty.jpg'];
}
