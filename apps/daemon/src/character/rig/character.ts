/**
 * Build a character from its source folder: rig spec from the mannequin map and template rules, the own weapon taken
 * from the grip picture (or, when the hand hid too much of it, the one painted alone) and held in the palm, every armour set and every extra weapon as a variant, each written as
 * `rig-data.json` + `atlas.png`.
 *
 * Source layout (the bone-rig prototype's, gathered in one place):
 *
 * ```
 * char.json        design choices (`RigSource`)
 * art/<stem>.png   the part pictures named in char.json, and ref.png (the design)
 * map.png          the mannequin map (one flat colour per body segment)
 * locks.json       { locks: [{ root, tip }] }: hair locks beside the face
 * gear/            optional
 *   layout.json, armour-sheet.png, armour-painted.png, face-mask.png   armour sets
 *   weapons-alone.png                       weapons painted alone, the own weapon first (scaled by weapon-painted.png
 *                                           when present); or
 *   weapon-sheet.png, weapon-painted.png    extra weapons painted into the character's fist, one per column
 * ```
 *
 * `prototypeSource` points the same roles at the prototype's own folders.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildRig } from './build.js';
import { applyArmour, type ArmourSet, type GearLayout } from './gear.js';
import { decodePicture, type Picture } from './image.js';
import { readJoints, type MapJoints } from './read.js';
import { makeRigSpec, type HairLock, type MakeRigSpecResult, type RigSource } from './spec.js';
import type { Point, RigData, RigSpec } from './types.js';
import {
  fistPalette,
  fistSheetScale,
  ownWeapon,
  ownWeaponUsable,
  placeWeapon,
  weaponsFromFists,
  weaponsFromSheet,
  type HandRemoval,
  type WeaponPicture,
} from './weapons.js';

/** Where each input of a character is. */
export interface CharacterSource {
  name: string;
  charJson: string;
  artDir: string;
  map: string;
  /** Joints read from the map before (json); read from `map` when absent. */
  mapJoints?: string;
  locks: string;
  gearDir?: string;
}

/** A source folder in the layout described above. */
export function folderSource(dir: string, name = path.basename(dir)): CharacterSource {
  const gear = path.join(dir, 'gear');
  return {
    name,
    charJson: path.join(dir, 'char.json'),
    artDir: path.join(dir, 'art'),
    map: path.join(dir, 'map.png'),
    locks: path.join(dir, 'locks.json'),
    ...(existsSync(gear) ? { gearDir: gear } : {}),
  };
}

/** A character of the bone-rig prototype (`chars/<c>`, `joint-test/<c>-*`, `gear-test/<c>-auto`). */
export function prototypeSource(dir: string, c: string): CharacterSource {
  const gear = path.join(dir, 'gear-test', `${c}-auto`);
  return {
    name: c,
    charJson: path.join(dir, 'chars', c, 'char.json'),
    artDir: path.join(dir, 'chars', c, 'art'),
    map: path.join(dir, 'joint-test', `${c}-map.png`),
    locks: path.join(dir, 'joint-test', `${c}-locks.json`),
    ...(existsSync(path.join(gear, 'layout.json')) ? { gearDir: gear } : {}),
  };
}

export interface BuiltVariant {
  /** Folder name under the output folder: `<name>`, `<name>-a<k>` (armour), `<name>-w<k>` (weapon). */
  id: string;
  label: string;
  kind: 'base' | 'armour' | 'weapon';
  rig: RigData;
  atlasPng: Buffer;
}

export interface BuildCharacterResult {
  spec: RigSpec;
  variants: BuiltVariant[];
  /** How the own weapon was taken out of the grip picture, and whether that was fit to use. */
  own: HandRemoval;
  ownUsable: ReturnType<typeof ownWeaponUsable>;
  /** Where the own weapon came from: the grip picture, or the weapons-alone sheet. */
  ownFrom: 'grip' | 'sheet';
  /** Scale of the extra weapons sheet, when weapons were painted alone. */
  weaponScale?: number;
  /** What the build read and made on the way, for the picture checks (`buildCharacter(src, out, { facts: true })`). */
  facts?: BuildFacts;
}

/** What a build read and made on the way: the inputs of the picture checks. Nothing here changes what is built. */
export interface BuildFacts {
  source: RigSource;
  /** The part pictures by stem and `ref` (the design), as read. */
  pictures: Record<string, Picture>;
  map: Picture;
  /** The map's joints as read, when they were read from the map (not from a joints file). */
  mapRead?: MapJoints;
  /** The spec's handle trim of the grip picture (`makeRigSpec`). */
  trim: Pick<MakeRigSpecResult, 'trimmed' | 'gripArea' | 'trimBox' | 'handleOver'>;
  /** The own weapon as taken from the grip picture, and the one used (the same, or the sheet's first). */
  ownTaken: WeaponPicture;
  ownUsed: WeaponPicture;
  /** Whether a weapons-alone sheet was there. */
  weaponsAlone: boolean;
  /** The extra weapons and how they were taken: from the weapons-alone sheet, or out of the fists painted. */
  extra: WeaponPicture[];
  extraFrom?: 'sheet' | 'fists';
  /** Fists only: how each weapon was taken out of its fist. */
  extraRemovals?: HandRemoval[];
  /** Armour: the gear layout, the painted sheet and the sheet as sent, and every set laid over the character. */
  gear?: { layout: GearLayout; painted?: Picture; sheet?: Picture; faceMask?: Picture };
  armour: ArmourSet[];
  /** Every variant's spec and pictures as built (weapon placed in the palm). */
  builds: { id: string; kind: BuiltVariant['kind']; spec: RigSpec; pictures: Record<string, Picture> }[];
}

export interface BuildCharacterOptions {
  /** Keep what the build read and made (`BuildCharacterResult.facts`), for the picture checks. Holds every picture. */
  facts?: boolean;
}

const ARMOUR_NAMES = ['iron', 'fur', 'bronze'];
const WEAPON_NAMES = ['sword', 'hammer', 'spear', 'club'];

const readJson = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, 'utf8')) as T;
const readPicture = async (file: string): Promise<Picture> => decodePicture(await readFile(file));

/**
 * Build every variant of a character. With `outDir`, writes `<outDir>/<id>/rig-data.json` and `atlas.png` per
 * variant and `<outDir>/variants.json`.
 */
export async function buildCharacter(src: CharacterSource, outDir?: string, opts: BuildCharacterOptions = {}): Promise<BuildCharacterResult> {
  const source = await readJson<RigSource>(src.charJson);
  // every weapon is held in the palm of the arm's own fist
  source.hold = 'palm';
  const pictures: Record<string, Picture> = {};
  for (const stem of [...Object.keys(source.images), 'ref']) pictures[stem] = await readPicture(path.join(src.artDir, `${stem}.png`));
  const map = await readPicture(src.map);
  let mapJoints: Record<string, Point>;
  let mapRead: MapJoints | undefined;
  if (src.mapJoints) mapJoints = await readJson<Record<string, Point>>(src.mapJoints);
  else {
    const read = readJoints(map);
    mapRead = read;
    if (read.missing.length) throw new Error(`${src.name}: the map does not show ${read.missing.join(', ')}`);
    mapJoints = read.joints;
  }
  const locks = (await readJson<{ locks: HairLock[] }>(src.locks)).locks;
  const made = makeRigSpec({ name: src.name, source, mapJoints, locks, pictures, map });
  const { spec, grip: trimmedGrip } = made;
  const { ref: _ref, ...parts } = pictures;
  const plain = spec.label.replace(' (auto)', '');
  const g = src.gearDir;
  const has = (f: string): boolean => !!g && existsSync(path.join(g, f));
  const layout = has('layout.json') ? await readJson<GearLayout>(path.join(g!, 'layout.json')) : null;
  // The own weapon from the grip picture: the hand taken out of the picture as painted, the handle cut to what the
  // design shows (the spec's handle trim). When the hand hid too much of it (`ownWeaponUsable`), the weapon painted
  // alone is used instead: the first one on the weapons-alone sheet.
  const taken = ownWeapon(spec, parts, pictures.grip!, map, trimmedGrip);
  const usable = ownWeaponUsable(taken.removal);
  let ownWeaponPicture = taken.weapon;
  let extra: WeaponPicture[] = [];
  let weaponScale: number | undefined;
  let ownFrom: BuildCharacterResult['ownFrom'] = 'grip';
  let extraFrom: BuildFacts['extraFrom'];
  let extraRemovals: HandRemoval[] | undefined;
  if (has('weapons-alone.png')) {
    const sheet = await readPicture(path.join(g!, 'weapons-alone.png'));
    // the sheet's scale: from the same weapons painted into the fist when there are some (the prototype's
    // palm_weapons.py), else from the own weapon taken from the grip picture
    const fists = layout?.weapon?.length && has('weapon-painted.png') ? layout.weapon : null;
    const r = weaponsFromSheet(
      sheet,
      fists ? { scale: fistSheetScale(await readPicture(path.join(g!, 'weapon-painted.png')), fists, sheet) } : { own: taken.weapon },
      WEAPON_NAMES,
    );
    extra = r.weapons;
    extraFrom = 'sheet';
    weaponScale = r.scale;
    if (!usable.ok) {
      ownWeaponPicture = r.own;
      ownFrom = 'sheet';
    }
  } else if (layout?.weapon?.length && has('weapon-painted.png') && has('weapon-sheet.png')) {
    const r = weaponsFromFists(
      await readPicture(path.join(g!, 'weapon-painted.png')),
      await readPicture(path.join(g!, 'weapon-sheet.png')),
      layout.weapon.map((e) => ({ col: e.col, at: e.at, size: e.size })),
      WEAPON_NAMES,
      fistPalette(spec, parts, map),
    );
    extra = r.weapons;
    extraFrom = 'fists';
    extraRemovals = r.removals;
  }
  if (!usable.ok && ownFrom === 'grip') {
    throw new Error(
      `${src.name}: the weapon cannot be taken out of the grip picture (${usable.reason}). Paint the weapon alone: one ` +
        'upright picture of it on flat green (gear/weapons-alone.png, the own weapon first).',
    );
  }

  const builds: { id: string; kind: BuiltVariant['kind']; spec: RigSpec; pictures: Record<string, Picture> }[] = [];
  const base = placeWeapon(spec, parts, ownWeaponPicture);
  builds.push({ id: src.name, kind: 'base', ...base });
  let gear: BuildFacts['gear'];
  let armour: ArmourSet[] = [];
  if (g && layout && has('armour-painted.png')) {
    gear = {
      layout,
      painted: await readPicture(path.join(g, 'armour-painted.png')),
      ...(has('armour-sheet.png') ? { sheet: await readPicture(path.join(g, 'armour-sheet.png')) } : {}),
      ...(has('face-mask.png') ? { faceMask: await readPicture(path.join(g, 'face-mask.png')) } : {}),
    };
    const sets = applyArmour(spec, parts, { ...gear, painted: gear.painted!, names: ARMOUR_NAMES });
    armour = sets;
    for (const s of sets) {
      const placed = placeWeapon(s.spec, { ...parts, ...s.parts }, ownWeaponPicture);
      builds.push({ id: `${src.name}-a${s.set + 1}`, kind: 'armour', ...placed });
    }
  }
  extra.forEach((w, k) => {
    const placed = placeWeapon(spec, parts, w, `${plain} · ${w.name}`);
    builds.push({ id: `${src.name}-w${k + 1}`, kind: 'weapon', ...placed });
  });

  const variants: BuiltVariant[] = [];
  for (const b of builds) {
    const { data, atlasPng } = await buildRig(b.spec, b.pictures, b.id);
    variants.push({ id: b.id, label: b.spec.label, kind: b.kind, rig: data, atlasPng });
  }
  if (outDir) {
    for (const v of variants) {
      const d = path.join(outDir, v.id);
      await mkdir(d, { recursive: true });
      await writeFile(path.join(d, 'rig-data.json'), JSON.stringify(v.rig));
      await writeFile(path.join(d, 'atlas.png'), v.atlasPng);
    }
    await writeFile(
      path.join(outDir, 'variants.json'),
      JSON.stringify(variants.map((v) => ({ id: v.id, label: v.label, kind: v.kind })), null, 1),
    );
  }
  const result: BuildCharacterResult = { spec, variants, own: taken.removal, ownUsable: usable, ownFrom, ...(weaponScale !== undefined ? { weaponScale } : {}) };
  if (opts.facts) {
    result.facts = {
      source,
      pictures,
      map,
      ...(mapRead ? { mapRead } : {}),
      trim: {
        trimmed: made.trimmed,
        gripArea: made.gripArea,
        ...(made.trimBox ? { trimBox: made.trimBox } : {}),
        ...(made.handleOver !== undefined ? { handleOver: made.handleOver } : {}),
      },
      ownTaken: taken.weapon,
      ownUsed: ownWeaponPicture,
      weaponsAlone: has('weapons-alone.png'),
      extra,
      ...(extraFrom ? { extraFrom } : {}),
      ...(extraRemovals ? { extraRemovals } : {}),
      ...(gear ? { gear } : {}),
      armour,
      builds,
    };
  }
  return result;
}
