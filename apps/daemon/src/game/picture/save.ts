import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PICTURE_GODOT_DIR, type GamePictureScene } from '@openpixo/contracts';
import { pack } from './atlas.js';
import { godotPartFile, godotScene } from './godot-scene.js';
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
const sha = (text: string) => createHash('sha256').update(text.replace(/\r\n/gu, '\n')).digest('hex');
/** The window the game is laid out for. Without a setting it is Godot's own. */
async function godotWindow(gameDir: string) {
  const text = await readFile(path.join(gameDir, 'project.godot'), 'utf8').catch(() => ''), size = (side: string, usual: number) => Number(new RegExp(`^window/size/viewport_${side}=(\\d+)`, 'mu').exec(text)?.[1] ?? usual);
  return { w: size('width', 1152), h: size('height', 648) };
}
/**
 * The same cut for a Godot game: every part as its own picture, and a scene that opens as the picture. A scene somebody changed stays as it
 * is, and the new one is put beside it.
 */
export async function saveGodotScene(gameDir: string, cut: PeeledPicture): Promise<{ scene: string; kept?: string }> {
  const { name } = cut.scene, folder = `${GAME_PICTURE_GODOT_DIR}/${name}`, dir = path.join(gameDir, ...folder.split('/')), made = new Set<string>(), put = (file: string) => { made.add(file); return path.join(dir, file); };
  await mkdir(dir, { recursive: true });
  const before = await readFile(path.join(dir, 'scene.json'), 'utf8').then(text => JSON.parse(text) as GamePictureScene, () => null).then(scene => scene?.godot);
  await writeRgb(put('backdrop.png'), cut.stage);
  for (const [id, image] of cut.sprites) await writeSprite(put(godotPartFile(id)), image);
  if (cut.beyond) await writeRgb(put('beyond.png'), cut.beyond);
  for (const light of cut.lights) await writeSprite(put(`light-${light.id}.png`), lightSprite(light));
  if (cut.rest) await writeSprite(put('light-rest.png'), cut.rest);
  const text = godotScene({ scene: cut.scene, empty: cut.again, window: await godotWindow(gameDir), root: `res://${GAME_PICTURE_GODOT_DIR}` });
  const there = await readFile(path.join(dir, `${name}.tscn`), 'utf8').catch(() => null), changed = there !== null && sha(there) !== before?.scene, file = changed ? `${name}.new.tscn` : `${name}.tscn`;
  await writeFile(path.join(dir, file), text);
  await writeFile(path.join(dir, 'scene.json'), `${JSON.stringify({ ...cut.scene, godot: { scene: changed ? before?.scene ?? '' : sha(text), files: [...made] } } satisfies GamePictureScene, null, 1)}\n`);
  // Pictures of an earlier cut that this one no longer has. Whatever somebody put there stays.
  for (const old of before?.files ?? []) if (!made.has(old) && path.basename(old) === old) for (const gone of [old, `${old}.import`]) await rm(path.join(dir, gone), { force: true });
  return { scene: `${folder}/${file}`, ...(changed ? { kept: `${folder}/${name}.tscn was changed by hand and stays as it is. The new one is ${file} beside it` } : {}) };
}
/** What the agent looks at before it builds on the cut. */
export async function saveProof(dir: string, cut: PeeledPicture): Promise<string[]> {
  await writeFile(path.join(dir, 'parts.jpg'), await contactSheet(cut.scene.parts, cut.sprites));
  await writeRgb(path.join(dir, 'again.jpg'), cut.again);
  await writeRgb(path.join(dir, 'empty.jpg'), cut.stage);
  return ['parts.jpg', 'again.jpg', 'empty.jpg'];
}
