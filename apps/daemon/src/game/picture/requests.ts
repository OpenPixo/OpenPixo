import { goesBeyond, type GamePictureList, type GamePicturePart } from '@openpixo/contracts';
import type { Box, Size } from './raster.js';

/**
 * What the image model is asked for. Every edit starts from one saved picture and keeps its framing:
 * `plate0` is the picture itself, `plate1` the same without the nearest layer, and so on to the empty
 * stage. A map paints each thing of one layer in a flat colour, so that a tool can cut along it.
 * Live words go first: the plates start from `clean`, the picture without them. A plate painted from the
 * picture itself brings them back, and a "24/24" with two balls that did not exist stood on a play screen
 * for the whole game (pinball-fight, 2026-12-30).
 */
export interface PictureEdit {
  /** Saved picture it starts from, and the name of the result. */
  from: string;
  key: string;
  prompt: string;
  /** What it is known by, when the prompt says more. A new word for what stays is no reason to paint it again. */
  known?: string;
  /** What versions up to 1.1.4 asked with. An edit they paid for still serves. */
  former?: string;
  /** The map of what this edit takes away, named before it, to look afterwards whether it did. */
  map?: string;
  /** The scene has to stay where it was. A map may come back shifted: it is lined up later. */
  steady: boolean;
}

/** Flat colours far apart from each other, the first for the first name of a layer. */
export const MAP_COLOURS: ReadonlyArray<readonly [name: string, hex: string]> = [['pure red', 'FF0000'], ['pure green', '00FF00'], ['pure blue', '0000FF'], ['yellow', 'FFFF00'],
  ['magenta', 'FF00FF'], ['cyan', '00FFFF'], ['orange', 'FF8000'], ['dark green', '008000'], ['purple', '8000FF'], ['white', 'FFFFFF'], ['navy', '000080'], ['brown', '804000'],
  ['pink', 'FF80C0'], ['olive', '808000'], ['teal', '008080'], ['grey', '808080']];

const SAME = 'Same framing, size and positions as image 1, pixel for pixel.';
/** Added when a first answer stretched or moved the scene. */
export const STAY = ' A first try stretched the picture. Everything that stays must keep its exact place and its exact size, down to the lower edge. Do not recompose or rescale anything.';
export const EXTEND = 'Paint the grey so that the same place simply goes on. Add nothing that draws attention. Keep the middle exactly as it is.';

const COUNTED = /\b(?:all|every|each|both|two|three|four|five|six|seven|eight|nine|ten|[2-9]|[1-9]\d+)\b/iu;
/** The image model only knows how many there are if somebody says so. */
export const told = (part: Pick<GamePicturePart, 'what' | 'count'>) => (part.count ?? 1) < 2 || COUNTED.test(part.what) ? part.what : `all ${part.count} of these, not just one: ${part.what}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const mapPrompt = (parts: ReadonlyArray<Pick<GamePicturePart, 'what' | 'count'>>): string =>
  `Edit image 1 into a colour map of its objects, for cutting them out. ${SAME} Fill each object listed here with one single flat colour right up to its outer edge, outline included: `
  + 'no shading, no texture, no glow, no lines inside, no text, no blur, hard edges. '
  + parts.map((part, i) => `${capital(told(part))}: ${MAP_COLOURS[i]![0]} #${MAP_COLOURS[i]![1]}.`).join(' ') + ' Everything else: black #000000.';
/**
 * The map of what goes for good. 55 of 121 lists also named what the game draws itself, such as a dotted path, a flash or a pointer. Asked for the
 * letters alone, the map left a dotted path out, and it came back into the sky for the whole game (a slingshot game, 2026-12-31). When it did mark
 * such a thing, that became a line of words. So it has a colour of its own.
 */
export const writingMapPrompt = (words: string): string =>
  `Edit image 1 into a colour map, for taking things out of it. ${SAME} Every marked thing is one single flat colour right up to its outer edge, outline included: `
  + `no shading, no texture, no glow, no lines inside, no text, no blur, hard edges. This list says what will be taken out: "${words}" `
  + `Of all this, the letters and digits themselves, not the panel behind them: ${MAP_COLOURS[0]!.join(' #')}. `
  + `Of all this, whatever is no writing, such as a dotted line, an arrow, a flash or a figure, each whole and to its last dot: ${MAP_COLOURS[1]!.join(' #')}. `
  + 'What the list keeps, and everything it does not name: black #000000.';
/**
 * `whole` is for things that become parts. Without these words the model took the filling out of a card and left its frame (tower-path, 2026-12-30).
 * `stays` is what the list takes away later. Without it the ring around a bowl went with the bowl, and two plates became one (camp-day, 2026-12-31).
 */
export const platePrompt = (things: string, note = '', whole = false, stays = ''): string =>
  `Edit image 1. Remove only these things${whole ? ', each of them whole with its own rim and frame' : ''}, together with the shadows they cast, and paint what was behind them so that nothing looks missing: ${things}. ${note} ${stays && `These stay, complete with every ring, frame and empty socket: ${stays}. `}Keep everything else exactly as it is. ${SAME}`;
const percent = (part: number, whole: number) => Math.round(100 * part / whole);
/** Another one of a kind that nobody listed. What it is called in the list says where the listed one stands, not this one. */
export const alikePrompt = (what: string, { x, y, w, h }: Box, all: Size): string =>
  `another one that looks like "${what}", centered ${percent(x + w / 2, all.w)} percent from the left and ${percent(y + h / 2, all.h)} percent from the top`;
/** The place as the picture shows it is smeared where the things stood. Told in words what to keep, the model painted another place again. */
export const smearPrompt = ({ x, y, w, h }: Box, all: Size): string =>
  `Edit image 1. The surface between ${percent(x, all.w)} and ${percent(x + w, all.w)} percent from the left and between ${percent(y, all.h)} and ${percent(y + h, all.h)} percent from the top is smeared and blurred in spots. `
  + `Paint each of these spots like the clean surface around it, as sharp as the rest of the picture. Every path, surface and edge keeps its place and its width, and nothing new is added. Keep everything else exactly as it is. ${SAME}`;
export const walkPrompt = (legs: string): string =>
  `Edit this 2 by 2 sheet. Show the four key poses of one ${legs === 'four legs' ? 'crawling' : 'walking'} cycle on ${legs}, in reading order. `
  + 'Everything above the hips stays the same drawing in the same place. Each copy stays in its own quarter. Flat pure green #00ff00, no shadow, no text.';

/** The layers that hold things, without the one that only names live writing. */
export const cutLayers = (list: GamePictureList) => list.layers.filter(layer => layer.parts?.length);
export const liveWriting = (list: GamePictureList): string => list.layers.filter(layer => !layer.parts?.length).map(layer => layer.remove).join('; ');
export const thrownLights = (list: GamePictureList) => cutLayers(list).flatMap(layer => layer.parts!.flatMap(part => part.light ?? []));

/** The edits that need nothing but the picture. Walks and the scenery past the edges come after the cut. */
export function pictureEdits(list: GamePictureList): PictureEdit[] {
  const layers = cutLayers(list), words = liveWriting(list), lights = thrownLights(list), edits: PictureEdit[] = [];
  if (words) {
    edits.push({ from: 'plate0', key: 'writing-map', prompt: writingMapPrompt(words), former: mapPrompt([{ what: words + ' (only the letters and digits themselves, not the panel behind them)' }]), steady: false },
      { from: 'plate0', key: 'writing', prompt: platePrompt(words), map: 'writing-map', steady: true });
  }
  layers.forEach((layer, i) => {
    const things = layer.remove || layer.parts!.map(told).join('; '), stays = layers.slice(i + 1).flatMap(later => later.parts!.map(told)).join('; ');
    edits.push({ from: `plate${i}`, key: `map${i + 1}`, prompt: mapPrompt(layer.parts!), steady: false },
      { from: words && !i ? 'clean' : `plate${i}`, key: `plate${i + 1}`, prompt: platePrompt(things, layer.note, true, stays), known: platePrompt(things, layer.note, true), former: platePrompt(things, layer.note), map: `map${i + 1}`, steady: true });
  });
  if (lights.length) {
    edits.push({ from: `plate${layers.length}`, key: 'unlit', steady: true, prompt: `Edit image 1. Take away only this light, its reflections and the shadows inside it: ${lights.join('; ')}. `
      + `What remains is the same surface in the unlit colours of the rest of the scene. All other lights stay. Keep everything else exactly as it is. ${SAME}` });
  }
  return edits;
}
/** How many pictures a list asks for in all, for the art list and the budget. */
export const pictureEditCount = (list: GamePictureList): number =>
  pictureEdits(list).length + cutLayers(list).flatMap(layer => layer.parts!).reduce((sum, part) => sum + (part.walks ? part.count ?? 1 : 0), 0) + (goesBeyond(list) ? 1 : 0);
