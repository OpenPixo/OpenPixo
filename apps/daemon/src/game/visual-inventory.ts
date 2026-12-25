import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_VISUAL_FILE, gameGenreId, type GameProjectSetup } from '@openpixo/contracts';

/** An editable layout draft, never permission to generate or buy assets. */
export function draftVisualInventory(target: string, setup?: GameProjectSetup) {
  const { width, height } = setup?.display ?? { width: 1280, height: 720 };
  const deck = gameGenreId(setup?.genre) === 'deckbuilder';
  const piece = (id: string, x: number, y: number, w: number, h: number,
    fit: 'contain' | 'cover' | 'nine' = 'contain', states: string[] = ['normal']) => {
    const px = (value: number) => Math.round(value * width / 1280);
    const py = (value: number) => Math.round(value * height / 720);
    return {
      id, bounds: [px(x), py(y), px(x+w) - px(x), py(y+h) - py(y)], fit,
      ...(fit === 'nine' ? { slice: [8, 8, 8, 8] } : {}),
      ...(states.includes('pressed') ? { kind: 'button' } : {}),
      states: Object.fromEntries(states.map(state => [state, 'art/' + id + (state === 'normal' ? '' : '-' + state) + '.png'])),
    };
  };
  const button = ['normal', 'hover', 'pressed', 'disabled'];
  const components = [
    piece('background', 0, 0, 1280, 720, 'cover'),
    piece('player', 145, 134, 280, 285),
    ...(deck ? [piece('enemy', 838, 116, 310, 303),
      piece('player-health', 158, 428, 256, 34, 'nine', ['normal', 'fill']),
      piece('enemy-health', 868, 428, 256, 34, 'nine', ['normal', 'fill']),
      piece('intent', 950, 30, 92, 82), piece('resource', 65, 532, 114, 114),
      piece('card-frame', 553, 472, 174, 235, 'contain', button),
      piece('card-art', 570, 501, 140, 96, 'cover'), piece('cost-orb', 533, 464, 54, 54),
      piece('end-turn', 1022, 574, 204, 78, 'nine', button)]
      : [piece('hud', 30, 24, 336, 72, 'nine')]),
  ];
  return { version: 1, width, height, screens: [{ id: deck ? 'combat' : 'play', target, components }],
    ...(deck ? { deferred: {
      reward: [piece('panel', 210, 88, 860, 552, 'nine')],
      map: [piece('map-node', 610, 325, 60, 60, 'contain', [...button, 'visited'])],
      shop: [piece('merchant', 76, 116, 420, 530)],
    } } : {}) };
}

/** The draft as `seedVisualInventory` writes it. */
export const draftVisualInventoryText = (target: string, setup?: GameProjectSetup): string => JSON.stringify(draftVisualInventory(target, setup), null, 2) + '\n';

/** Only initialize the exact blank file shipped in the Phaser template. */
export async function seedVisualInventory(dir: string, target: string, setup?: GameProjectSetup, canWrite: () => boolean = () => true) {
  const root = await realpath(dir);
  const file = path.join(root, GAME_VISUAL_FILE);
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.nlink !== 1 || info.size > 128 || await realpath(file) !== file) return;
  if ((await readFile(file, 'utf8')).trim() !== '{"version":1,"width":1280,"height":720,"screens":[]}') return;
  if (!canWrite()) return;
  await writeFile(file, draftVisualInventoryText(target, setup));
}
