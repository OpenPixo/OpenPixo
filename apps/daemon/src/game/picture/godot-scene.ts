import type { GamePictureScene, GamePictureScenePart, GamePictureWriting } from '@openpixo/contracts';
import { inFront } from './compose.js';
import type { Box, Rgb, Size } from './raster.js';

/**
 * A cut picture as a Godot scene that opens looking like the picture. In five builds of one game every plate, icon and clock was painted anew
 * from a description, five times in another shape, because only Phaser games could use the cut (r1 to r3d camp-day, 2026-12-30).
 */

/** A part of the interface stands in the window and not in the place. */
const isInterface = (part: GamePictureScenePart): boolean => part.does === 'panel' || part.does === 'button';
const inside = (box: Box, [x, y]: readonly [number, number]): boolean => x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h;
const middle = ({ x, y, w, h }: Box): [number, number] => [x + w / 2, y + h / 2];

/** The panel or button something is painted on: the smallest one around its middle, behind it. */
export function holderOf(parts: readonly GamePictureScenePart[], box: Box, z = Infinity): GamePictureScenePart | undefined {
  return parts.filter(part => isInterface(part) && part.z < z && part.w * part.h > box.w * box.h && inside(part, middle(box))).sort((a, b) => a.w * a.h - b.w * b.h)[0];
}

/** Where new words may go: beside the painted ones up to the next icon, ornament or frame, and how they stand in there. */
export interface WordRoom extends Box { align: 'left' | 'center' | 'right' }
/** This far from the colour around the words, in this share of their height, is something painted. */
const PAINTED = 44, SHARE = 0.12;
export function wordRoom(empty: Rgb, { x, y, w, h, size }: GamePictureWriting, holder?: Box): WordRoom {
  const top = Math.max(0, y), bottom = Math.min(empty.h, y + h), tall = Math.max(1, bottom - top), at = (px: number, py: number, c: number) => empty.data[(py * empty.w + px) * 3 + c]!;
  // The usual colour behind the words.
  const usual = [0, 1, 2].map(c => { const all: number[] = []; for (let py = top; py < bottom; py += 2) for (let px = Math.max(0, x); px < Math.min(empty.w, x + w); px += 2) all.push(at(px, py, c)); return all.sort((a, b) => a - b)[all.length >> 1] ?? 0; });
  const taken = (px: number) => { let n = 0; for (let py = top; py < bottom; py++) if (Math.max(...usual.map((value, c) => Math.abs(at(px, py, c) - value))) > PAINTED) n++; return n > tall * SHARE; };
  const least = holder ? holder.x : x - w * 0.25, most = holder ? holder.x + holder.w : x + w * 1.25, air = size * 0.5;
  let from = x, to = x + w;
  while (from - 1 >= Math.max(0, least) && !taken(from - 1)) from--;
  while (to < Math.min(empty.w, most) && !taken(to)) to++;
  from = Math.min(x, from + air); to = Math.max(x + w, to - air);
  const aside = x + w / 2 - (from + to) / 2, align = Math.abs(aside) <= Math.max((to - from) * 0.08, size * 0.4) ? 'center' : aside < 0 ? 'left' : 'right';
  const left = align === 'left' ? x : from, right = align === 'right' ? x + w : to, high = Math.max(h, size) * 1.6;
  return { x: left, y: y + h / 2 - high / 2, w: right - left, h: high, align };
}

const num = (value: number): string => String(Math.round(value * 100) / 100);
const colour = (hex: string): string => `Color(${[1, 3, 5].map(i => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(', ')}, 1)`;
/** What begins this near to a side of the picture hangs on that side of the window. */
const AT_SIDE = 0.1, side = (from: number, to: number, all: number): number => (from < all * AT_SIDE) === (all - to < all * AT_SIDE) ? 0.5 : from < all * AT_SIDE ? 0 : 1;
/** Plates painted next to each other stay together: each with the box of all that touch it. */
function together(boxes: readonly Box[], apart: number): Box[] {
  const groups = boxes.map(box => ({ ...box })), of = boxes.map((_box, i) => i), near = (a: Box, b: Box) => a.x - apart < b.x + b.w && b.x - apart < a.x + a.w && a.y - apart < b.y + b.h && b.y - apart < a.y + a.h;
  for (let again = true; again;) { again = false; for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
    const i = of[a]!, j = of[b]!, one = groups[i]!, two = groups[j]!;
    if (i === j || !near(one, two)) continue;
    const x = Math.min(one.x, two.x), y = Math.min(one.y, two.y);
    groups[i] = { x, y, w: Math.max(one.x + one.w, two.x + two.w) - x, h: Math.max(one.y + one.h, two.y + two.h) - y };
    of.forEach((id, c) => { if (id === j) of[c] = i; }); again = true;
  } }
  return of.map(i => groups[i]!);
}
/** The file of a cut, of its walking pictures (`hero#1`) and of its broken pieces (`crate.0`). */
export const godotPartFile = (sprite: string): string => `${sprite.replace('#', '.walk').replace(/\.(\d+)$/u, '.piece$1')}.png`;
/** Words higher than this share of the picture's short side are no words. */
const HUGE = 0.25;

export interface GodotScreen {
  scene: GamePictureScene;
  /** The picture without its words. */
  empty: Rgb;
  /** The game's window. */
  window: Size;
  /** `res://art/cut`, where the script of the words lies too. */
  root: string;
}

export function godotScene({ scene, empty, window, root }: GodotScreen): string {
  const { name, parts, width, height } = scene, k = Math.min(window.w / width, window.h / height), left = (window.w - width * k) / 2, top = (window.h - height * k) / 2, folder = `${root}/${name}`;
  const files: string[] = [], nodes: string[] = [], add = (kind: string, path: string): string => { let i = files.indexOf(`${kind} ${path}`); if (i < 0) i = files.push(`${kind} ${path}`) - 1; return `ExtResource("${i + 1}")`; };
  const texture = (file: string) => add('Texture2D', `${folder}/${file}`), node = (title: string, type: string, parent: string | null, lines: string[]) => { nodes.push([`[node name="${title}" type="${type}"${parent === null ? '' : ` parent="${parent}"`}]`, ...lines].join('\n')); };
  // Somebody walks around in a place. Anything else is a page, which lies over the window as a whole.
  const place = parts.some(part => part.does === 'player'), page = place ? 'Interface/Page' : '.', title = name.replace(/(?:^|[-_])([a-z])/giu, (_all, letter: string) => letter.toUpperCase());
  const placed = (box: Box) => ({ x: left + box.x * k, y: top + box.y * k, w: box.w * k, h: box.h * k });
  // A page is one composition, so all of it stays around the middle of the window. In a place, plates hang on the sides they were painted at.
  const above = parts.filter(part => place && isInterface(part) && part.with && parts.some(on => on.id === part.with && !isInterface(on)));
  const loose = [...parts.filter(part => isInterface(part) && !above.includes(part) && !holderOf(parts, part, part.z)), ...scene.writing.filter(words => !holderOf(parts, words))], groups = together(loose, Math.min(width, height) * 0.02);
  const hangs = (box: Box): readonly [number, number] => { const group = groups[loose.indexOf(box as typeof loose[number])] ?? box; return place ? [side(group.x, group.x + group.w, width), side(group.y, group.y + group.h, height)] : [0.5, 0.5]; };
  /** A control in its painted place, held by the side of the window or by the plate it lies on. */
  const held = (box: Box, plate?: Box, sides: readonly [number, number] = plate ? [0, 0] : hangs(box)): string[] => {
    const at = placed(box), on = plate ? placed(plate) : { x: 0, y: 0, w: window.w, h: window.h }, x = at.x - on.x - sides[0] * on.w, y = at.y - on.y - sides[1] * on.h;
    return ['layout_mode = 1', 'anchors_preset = -1', ...sides[0] ? [`anchor_left = ${sides[0]}`, `anchor_right = ${sides[0]}`] : [], ...sides[1] ? [`anchor_top = ${sides[1]}`, `anchor_bottom = ${sides[1]}`] : [],
      `offset_left = ${num(x)}`, `offset_top = ${num(y)}`, `offset_right = ${num(x + at.w)}`, `offset_bottom = ${num(y + at.h)}`];
  };
  const FULL = ['layout_mode = 3', 'anchors_preset = 15', 'anchor_right = 1.0', 'anchor_bottom = 1.0', 'mouse_filter = 2'], stretched = ['expand_mode = 1', 'mouse_filter = 2'], unique = 'unique_name_in_owner = true', added = 'material = SubResource("added")';
  const whole: Box = { x: 0, y: 0, w: width, h: height };
  const flat = (id: string, file: string, box: Box, extra: string[] = []) => place
    ? node(id, 'Sprite2D', '.', [...extra, `position = Vector2(${num(placed(box).x)}, ${num(placed(box).y)})`, `scale = Vector2(${num4(k)}, ${num4(k)})`, `texture = ${texture(file)}`, 'centered = false'])
    : node(id, 'TextureRect', '.', [...extra, ...held(box, undefined, [0.5, 0.5]), `texture = ${texture(file)}`, ...stretched]);

  node(title, place ? 'Node2D' : 'Control', null, place ? [] : FULL);
  // A window of another shape shows more around the picture.
  if (place) node('Camera', 'Camera2D', '.', [`position = Vector2(${num(window.w / 2)}, ${num(window.h / 2)})`]);
  else node('Around', 'TextureRect', '.', ['modulate = Color(0.55, 0.55, 0.55, 1)', 'layout_mode = 1', ...FULL.slice(1), `texture = ${texture('backdrop.png')}`, 'expand_mode = 1', 'stretch_mode = 6']);
  if (scene.beyond) flat('Beyond', 'beyond.png', scene.beyond);
  flat('Backdrop', 'backdrop.png', whole);
  const lights = (behind: boolean) => { for (const light of scene.lights) if (light.behind === behind) flat(`light-${light.id}`, `light-${light.id}.png`, light, light.blend === 'add' ? [added] : []); };

  const ordered = [...parts].sort((a, b) => a.z - b.z), things = ordered.filter(part => !isInterface(part) && !holderOf(parts, part, part.z));
  const paths = new Map<string, string>();
  /** In the interface: a plate, a button, or what lies on one. */
  const control = (part: GamePictureScenePart) => {
    const plate = holderOf(parts, part, part.z), parent = plate ? paths.get(plate.id)! : page, button = part.does === 'button';
    paths.set(part.id, parent === '.' ? part.id : `${parent}/${part.id}`);
    node(part.id, button ? 'TextureButton' : 'TextureRect', parent, [unique, ...held(part, plate), ...button ? [`texture_normal = ${texture(godotPartFile(part.id))}`, 'ignore_texture_size = true', 'stretch_mode = 0'] : [`texture = ${texture(godotPartFile(part.id))}`, ...stretched]]);
  };
  lights(true);
  if (place) {
    // Whoever stands lower is nearer. Only where that shows the picture as it was painted.
    const feet = (part: Box) => part.y + part.h, over = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const sorted = things.every((a, i) => things.slice(i + 1).every(b => !over(a, b) || feet(a) <= feet(b)));
    node('Things', 'Node2D', '.', sorted ? ['y_sort_enabled = true'] : []);
    for (const part of things) { const at = placed(part); node(part.id, 'Sprite2D', 'Things', [unique, `position = Vector2(${num(at.x + at.w / 2)}, ${num(at.y + at.h)})`, `scale = Vector2(${num4(k)}, ${num4(k)})`, `texture = ${texture(godotPartFile(part.id))}`, `offset = Vector2(0, ${num(-part.h / 2)})`]); }
    lights(false);
    // A bar over a head moves with whoever it belongs to.
    if (above.length) node('Above', 'Node2D', '.', []);
    for (const part of above) { const at = placed(part); paths.set(part.id, `Above/${part.id}`); node(part.id, 'TextureRect', 'Above', [unique, `offset_left = ${num(at.x)}`, `offset_top = ${num(at.y)}`, `offset_right = ${num(at.x + at.w)}`, `offset_bottom = ${num(at.y + at.h)}`, `texture = ${texture(godotPartFile(part.id))}`, ...stretched]); }
    node('Interface', 'CanvasLayer', '.', []);
    node('Page', 'Control', 'Interface', FULL);
  } else {
    const thing = (part: GamePictureScenePart) => { paths.set(part.id, part.id); node(part.id, 'TextureRect', '.', [unique, ...held(part, undefined, [0.5, 0.5]), `texture = ${texture(godotPartFile(part.id))}`, ...stretched]); };
    for (const part of things) if (!inFront(part)) thing(part);
    lights(false);
    for (const part of things) if (inFront(part)) thing(part);
  }
  for (const part of ordered) if (!things.includes(part) && !above.includes(part)) control(part);

  const count = new Map<string, number>();
  // As one reads them: from top to bottom, and what stands side by side from left to right.
  const reading = [...scene.writing].sort((a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) / 2 ? a.x - b.x : a.y - b.y);
  for (const words of reading) {
    if (words.size > Math.min(width, height) * HUGE) continue;
    const plate = holderOf(parts, words), on = plate?.id ?? 'page', n = (count.get(on) ?? 0) + 1, room = wordRoom(empty, words, plate);
    count.set(on, n);
    node(`${on}-words${n}`, 'Label', plate ? paths.get(plate.id)! : page, [unique, ...held(room, plate, plate ? undefined : hangs(words)), `theme_override_colors/font_color = ${colour(words.color)}`,
      ...words.edge ? [`theme_override_colors/font_outline_color = ${colour(words.edge)}`, `theme_override_constants/outline_size = ${Math.max(1, Math.round(words.size * k * 0.24))}`] : [],
      `theme_override_font_sizes/font_size = ${Math.max(1, Math.round(words.size * k / 0.8))}`, ...room.align === 'left' ? [] : [`horizontal_alignment = ${room.align === 'center' ? 1 : 2}`], 'vertical_alignment = 1', 'clip_text = true',
      `script = ${add('Script', `${root}/words.gd`)}`, `letters = ${num(words.size * k)}`]);
  }
  const material = scene.lights.some(light => light.blend === 'add') ? ['[sub_resource type="CanvasItemMaterial" id="added"]\nblend_mode = 1'] : [];
  return [`[gd_scene load_steps=${files.length + material.length + 1} format=3]`, files.map((file, i) => { const [kind, path] = file.split(/ (.*)/su); return `[ext_resource type="${kind}" path="${path}" id="${i + 1}"]`; }).join('\n'), ...material, ...nodes].join('\n\n') + '\n';
}
const num4 = (value: number): string => String(Math.round(value * 10_000) / 10_000);
