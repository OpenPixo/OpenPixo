/**
 * Picture checks (plan section 8). The first block runs everywhere on drawn test pictures, so CI covers every check's
 * logic. The second takes the bone-rig prototype's four approved characters (every armour set and weapon) and the real
 * problems we had (the smith's lost braids, her hidden grip, her hammer handle through the body, the yellow strip under
 * her helmets, the old handle in the brute's fist, the gauntlet cut with the bare fist's outline), plus approved
 * pictures broken on purpose; skipped unless PIXO_RIG_PROTOTYPE_DIR points at the prototype folder.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCharacter, prototypeSource, type BuildCharacterResult } from '../../../src/character/rig/character.js';
import {
  checkHandleTrim,
  checkHeadSize,
  checkHeld,
  checkMap,
  checkMarkers,
  checkOwnWeapon,
  checkParts,
  checkPictures,
  FIST_SEAM,
  FIST_STRAY,
  HEAD_SHARE,
  MARKER_AREA,
  PART_MISSING,
} from '../../../src/character/rig/check/pictures.js';
import { describeFinding, type Finding } from '../../../src/character/rig/check/report.js';
import { FIST_PART, fillOutline, fistIn } from '../../../src/character/rig/fist.js';
import type { GearLayout } from '../../../src/character/rig/gear.js';
import { decodePicture, dilate, emptyMask, keyGreen, maskAnd, type Mask, type Picture } from '../../../src/character/rig/image.js';
import { pieces, readJoints } from '../../../src/character/rig/read.js';
import type { Point, RigSpec } from '../../../src/character/rig/types.js';
import { placeWeapon, weaponsFromFists, type HandRemoval } from '../../../src/character/rig/weapons.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;

// ---------------------------------------------------------------------------------------------- drawing helpers

type RGB = [number, number, number];
const GREEN: RGB = [0, 255, 0];

function canvas(w: number, h: number, bg: RGB = GREEN): Picture {
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) data.set(bg, i * 3);
  return { width: w, height: h, data };
}
const copy = (p: Picture): Picture => ({ width: p.width, height: p.height, data: p.data.slice() });
function disc(p: Picture, cx: number, cy: number, r: number, c: RGB): void {
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(p.height - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(p.width - 1, Math.ceil(cx + r)); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) p.data.set(c, (y * p.width + x) * 3);
  }
}
function rect(p: Picture, x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  for (let y = Math.max(0, y0); y < Math.min(p.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(p.width, x1); x++) p.data.set(c, (y * p.width + x) * 3);
}
/** A thick segment from a to b. */
function bar(p: Picture, a: Point, b: Point, r: number, c: RGB): void {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let k = 0; k <= n; k++) disc(p, a[0] + ((b[0] - a[0]) * k) / Math.max(1, n), a[1] + ((b[1] - a[1]) * k) / Math.max(1, n), r, c);
}
const maskOfPicture = (p: Picture, test: (r: number, g: number, b: number) => boolean): Mask => {
  const m = emptyMask(p.width, p.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = test(p.data[i * 3]!, p.data[i * 3 + 1]!, p.data[i * 3 + 2]!) ? 1 : 0;
  return m;
};
const codes = (fs: readonly Finding[]): string[] => fs.map((f) => `${f.level} ${f.code} @${f.at}`);
const fails = (fs: readonly Finding[]): Finding[] => fs.filter((f) => f.level === 'fail');

// a chibi: brown hair round a skin face, a brown braid hanging over a blue body, legs
const HAIR: RGB = [120, 60, 20];
const SKIN: RGB = [250, 200, 160];
const BODY: RGB = [40, 60, 200];
const LEG: RGB = [90, 90, 90];
function chibi(): { design: Picture; head: Picture; torso: Picture; legs: Picture; braid: Picture } {
  const W = 300;
  const H = 420;
  const design = canvas(W, H);
  const head = canvas(W, H);
  const torso = canvas(W, H);
  const legs = canvas(W, H);
  const braid = canvas(W, H);
  for (const p of [design, head]) {
    disc(p, 150, 90, 75, HAIR);
    disc(p, 160, 105, 50, SKIN);
  }
  for (const p of [design, torso]) rect(p, 100, 165, 200, 300, BODY);
  for (const p of [design, legs]) {
    rect(p, 110, 300, 140, 400, LEG);
    rect(p, 160, 300, 190, 400, LEG);
  }
  for (const p of [design, braid]) rect(p, 105, 140, 130, 260, HAIR);
  return { design, head, torso, legs, braid };
}

// ---------------------------------------------------------------------------------------------- always-on

describe('picture checks on drawn pictures', () => {
  it('parts: nothing missing when every piece of the design is in a part picture', () => {
    const c = chibi();
    const r = checkParts({ design: c.design, pictures: { head: c.head, torso: c.torso, legs: c.legs, braid: c.braid }, images: { head: ['head'], torso: ['torso'], legs: ['legNear', 'legFar'], braid: ['braid'] } });
    expect(codes(r.findings)).toEqual([]);
    expect(r.checked).toEqual(['part-missing', 'part-extra']);
  });

  it('parts: a braid left off every picture is missing, blamed on the picture with its colours (the head)', () => {
    const c = chibi();
    const r = checkParts({ design: c.design, pictures: { head: c.head, torso: c.torso, legs: c.legs }, images: { head: ['head'], torso: ['torso'], legs: ['legNear', 'legFar'] } });
    const f = fails(r.findings);
    expect(f.map((x) => [x.code, x.at, x.fix.redraw])).toEqual([['part-missing', 'head', 'head']]);
    expect(f[0]!.measured!).toBeGreaterThan(PART_MISSING);
    // marked where the braid hangs, below the reach of the head's own hair
    expect(f[0]!.box![1]).toBeGreaterThan(150);
    expect(f[0]!.point![0]).toBeGreaterThan(100);
    expect(f[0]!.point![0]).toBeLessThan(135);
  });

  it('parts: a part picture painting far outside the design is extra', () => {
    const c = chibi();
    const torso = copy(c.torso);
    rect(torso, 230, 330, 290, 410, BODY);
    const r = checkParts({ design: c.design, pictures: { head: c.head, torso, legs: c.legs, braid: c.braid }, images: { head: ['head'], torso: ['torso'], legs: ['legNear', 'legFar'], braid: ['braid'] } });
    expect(codes(fails(r.findings))).toEqual(['fail part-extra @torso']);
  });

  it('handle trim: a cut over 2% of the grip piece is reported as a warning', () => {
    expect(checkHandleTrim({ trimmed: 10, gripArea: 1000 }).findings).toEqual([]);
    const r = checkHandleTrim({ trimmed: 400, gripArea: 1000, trimBox: [10, 20, 30, 40] });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: 'handle-through-body', level: 'warn', at: 'grip', box: [10, 20, 30, 40], point: [25, 40], measured: 0.4, limit: 0.02 });
  });

  it('own weapon: a hidden grip fails and asks for the weapon painted alone, unless that sheet is there', () => {
    const removal = { hand: [50, 60], handRadius: 20 } as unknown as HandRemoval;
    const usable = { ok: false, shown: 0.05, handleWidth: 30, headJoined: false, reason: 'only 0.05 handle widths of handle show past the hand' };
    const no = checkOwnWeapon({ removal, usable, weaponsAlone: false });
    expect(no.findings).toHaveLength(1);
    expect(no.findings[0]).toMatchObject({ code: 'grip-hides-handle', level: 'fail', at: 'grip', point: [50, 60], fix: { kind: 'redraw', redraw: 'weapons-alone' } });
    expect(checkOwnWeapon({ removal, usable, weaponsAlone: true }).findings[0]!.level).toBe('warn');
    expect(checkOwnWeapon({ removal, usable: { ...usable, ok: true }, weaponsAlone: false }).findings).toEqual([]);
  });

  /** A mannequin map: flat segment colours joined at the joints. */
  function mannequin(skip: string[] = []): Picture {
    const p = canvas(400, 640);
    const C: Record<string, RGB> = {
      head: [255, 255, 255], body: [128, 128, 128], u1: [255, 0, 0], l1: [255, 128, 0], p1: [255, 255, 0], u2: [255, 0, 255], l2: [128, 0, 255], p2: [255, 159, 207],
      u3: [0, 0, 255], l3: [0, 255, 255], p3: [0, 128, 128], u4: [128, 64, 0], l4: [210, 160, 96], p4: [96, 96, 0],
    };
    const put = (k: string, f: () => void): void => {
      if (!skip.includes(k)) f();
    };
    const seg = (k: string, a: Point, b: Point, r: number): void => put(k, () => bar(p, a, b, r, C[k]!));
    seg('u2', [250, 230], [290, 320], 16);
    seg('l2', [290, 320], [310, 400], 14);
    put('p2', () => disc(p, 315, 420, 20, C.p2!));
    seg('u4', [225, 400], [235, 490], 20);
    seg('l4', [235, 490], [240, 580], 18);
    put('p4', () => bar(p, [240, 590], [270, 600], 14, C.p4!));
    put('body', () => rect(p, 150, 190, 260, 410, C.body!));
    put('head', () => disc(p, 205, 110, 85, C.head!));
    seg('u3', [175, 400], [165, 490], 20);
    seg('l3', [165, 490], [160, 580], 18);
    put('p3', () => bar(p, [160, 590], [130, 600], 14, C.p3!));
    seg('u1', [150, 230], [110, 320], 16);
    seg('l1', [110, 320], [90, 400], 14);
    put('p1', () => disc(p, 85, 420, 20, C.p1!));
    return p;
  }

  it('map: reads every joint of a clean mannequin, bones in range', () => {
    const r = checkMap(mannequin());
    expect(codes(r.findings)).toEqual([]);
    expect(Object.keys(r.measure.bones)).toHaveLength(10);
  });

  it('map: a missing segment colour fails, naming the joints it carries', () => {
    const r = checkMap(mannequin(['l1']));
    const parts = fails(r.findings).filter((f) => f.code === 'map-joints').map((f) => f.part);
    expect(parts).toEqual(expect.arrayContaining(['elN', 'wrN']));
    expect(r.findings.every((f) => f.fix.redraw === 'map')).toBe(true);
  });

  it('map: an implausible bone length and an uneven pair fail', () => {
    const map = mannequin();
    const read = readJoints(map);
    read.joints.anN = [read.joints.knN![0], read.joints.knN![1] + 260];
    const r = checkMap(map, read);
    const f = fails(r.findings).filter((x) => x.code === 'bone-length');
    expect(f.map((x) => x.part)).toEqual(expect.arrayContaining(['shinN', 'shin']));
  });

  it('head size: about 40% passes; a tall body and an erased head fail', () => {
    // head 160 px over a figure of 400: 0.4
    const make = (bodyTo: number, eraseHead = false): { design: Picture; head: Picture } => {
      const design = canvas(300, 700);
      const head = canvas(300, 700);
      for (const p of eraseHead ? [head] : [design, head]) disc(p, 150, 100, 80, HAIR);
      rect(design, 110, 180, 190, bodyTo, BODY);
      return { design, head };
    };
    const joints = { headTop: [150, 20] as Point, neck: [150, 180] as Point };
    const ok = checkHeadSize({ ...make(420), joints });
    expect(ok.findings).toEqual([]);
    expect(ok.measure).toBeCloseTo(0.4, 1);
    const tall = checkHeadSize({ ...make(680), joints });
    expect(tall.findings.map((f) => [f.code, f.at, f.fix.redraw])).toEqual([['head-size', 'ref', 'ref']]);
    expect(tall.measure).toBeLessThan(HEAD_SHARE[0]);
    const erased = checkHeadSize({ ...make(420, true), joints });
    expect(erased.findings.map((f) => f.code)).toEqual(['head-size']);
    expect(erased.measure).toBeGreaterThan(HEAD_SHARE[1]);
  });

  /** One armour cell at scale 1: a grey helmet over a magenta mannequin, a cyan face and yellow hair beside it. */
  function armourSheet(): { layout: GearLayout; sheet: Picture; painted: Picture } {
    const sheet = canvas(200, 200);
    disc(sheet, 100, 100, 70, [255, 0, 255]);
    disc(sheet, 110, 125, 30, [0, 255, 255]);
    rect(sheet, 25, 90, 45, 170, [255, 255, 0]);
    const painted = canvas(200, 200);
    disc(painted, 100, 100, 72, [130, 130, 140]);
    disc(painted, 110, 125, 30, [0, 255, 255]);
    rect(painted, 25, 90, 45, 170, [255, 255, 0]);
    const layout: GearLayout = { scale: 1, armour: [{ set: 0, part: 'head', stem: 'head', org: [0, 0], size: [200, 200], at: [0, 0], ssize: [200, 200], scale: 1 }] };
    return { layout, sheet, painted };
  }

  it('markers: clean armour passes; a shaded hair mark under the brim is taken as hair (left by the prototype key); a pale magenta patch fails', () => {
    const { layout, sheet, painted } = armourSheet();
    const shifts = { 0: { head: [0, 0] as Point } };
    expect(checkMarkers({ layout, sheet, painted, shifts }).findings).toEqual([]);
    // the hair mark shaded on under the brim, above the face (a deeper yellow than the mark): the fit takes it as the
    // character's own hair; keyed as the prototype did, it stays on the helmet and fails
    const strip = copy(painted);
    rect(strip, 85, 80, 140, 95, [217, 172, 30]);
    expect(checkMarkers({ layout, sheet, painted: strip, shifts }).findings).toEqual([]);
    const s = checkMarkers({ layout, sheet, painted: strip, shifts, prototypeKey: true });
    expect(s.findings.map((f) => [f.code, f.at, f.part, f.fix.redraw])).toEqual([['marker-left', 'armour-painted', 'iron/head', 'armour-painted']]);
    expect(s.findings[0]!.measured!).toBeGreaterThan(MARKER_AREA);
    // gold armour away from the hair and face is not a marker
    const gold = copy(painted);
    rect(gold, 70, 40, 130, 60, [217, 172, 30]);
    expect(checkMarkers({ layout, sheet, painted: gold, shifts }).findings).toEqual([]);
    // the mannequin left showing, a shade too pale for the fit to take as magenta
    const pink = copy(painted);
    rect(pink, 60, 140, 100, 160, [200, 120, 190]);
    expect(checkMarkers({ layout, sheet, painted: pink, shifts }).findings.map((f) => f.code)).toEqual(['marker-left']);
  });

  /**
   * A palm hold: an arm (forearm in one colour, fist in another) and an upright handle through the palm; at rest the
   * weapon hangs 60 degrees.
   */
  function held(o: { glove?: boolean } = {}): { spec: RigSpec; pictures: Record<string, Picture>; fist: Mask } {
    const W = 400;
    const H = 500;
    const limbs = canvas(W, H);
    const FOREARM: RGB = o.glove ? [110, 70, 40] : [40, 90, 200];
    const GLOVE: RGB = [110, 70, 40];
    bar(limbs, [300, 120], [200, 250], 26, FOREARM);
    disc(limbs, 190, 260, 34, GLOVE);
    const fist = maskOfPicture(limbs, (r, g, b) => r === GLOVE[0] && g === GLOVE[1] && b === GLOVE[2]);
    const grip = canvas(W, H);
    rect(grip, 182, 40, 198, 420, [150, 100, 50]);
    rect(grip, 160, 40, 220, 100, [120, 120, 130]);
    const palm: Point = [190, 260];
    const spec = {
      images: { limbs: ['armNear'], grip: ['grip'] },
      joints: { palm, elN: [300, 120] as Point },
      parts: [{ name: FIST_PART, bones: [], cut: { from: 'armNear', outline: [] } }],
      weapon: { kind: 'blade', guard: palm, tip: [190, 40] as Point, holdTip: [190 - 110, 260 + 190] as Point },
    } as unknown as RigSpec;
    return { spec, pictures: { limbs, grip }, fist };
  }

  it('weapon in the fist: a clean hold passes', () => {
    const h = held();
    const r = checkHeld({ id: 'w', spec: h.spec, pictures: h.pictures, redraw: 'weapons-alone', fist: h.fist });
    expect(codes(r.findings)).toEqual([]);
    expect(r.measure.cover).toBeGreaterThan(0.95);
    expect(r.measure.line).toBeLessThan(0.2);
  });

  it('weapon in the fist: a fist that misses the handle, a kinked handle, an old handle stub, a glove cut through all fail', () => {
    const h = held();
    // the fist cut somewhere else
    const away = emptyMask(h.fist.width, h.fist.height);
    for (let i = 0; i < away.data.length; i++) if (h.fist.data[i]) away.data[i + 70] = 1;
    expect(codes(checkHeld({ id: 'w', spec: h.spec, pictures: h.pictures, redraw: 'r', fist: away }).findings)).toContain('fail fist-cover @w');
    // a handle that jumps sideways inside the fist
    const kinked = copy(h.pictures.grip!);
    rect(kinked, 150, 262, 240, 420, GREEN);
    rect(kinked, 205, 262, 221, 420, [150, 100, 50]);
    expect(codes(checkHeld({ id: 'w', spec: h.spec, pictures: { ...h.pictures, grip: kinked }, redraw: 'r', fist: h.fist }).findings)).toContain('fail handle-line @w');
    // an old handle left across the fist, sticking out on the butt side
    const stub = copy(h.pictures.grip!);
    bar(stub, [190, 260], [300, 300], 9, [150, 100, 50]);
    const st = checkHeld({ id: 'w', spec: h.spec, pictures: { ...h.pictures, grip: stub }, redraw: 'r', fist: h.fist });
    expect(codes(st.findings)).toContain('fail fist-stray @w');
    expect(st.measure.stray).toBeGreaterThan(FIST_STRAY);
    // the glove runs on up the forearm in the same colour, and the fist was cut through it
    const g = held({ glove: true });
    const cut = emptyMask(g.fist.width, g.fist.height);
    const disk = maskOfPicture(g.pictures.limbs!, (r, gg, b) => r === 110 && gg === 70 && b === 40);
    for (let y = 0; y < cut.height; y++) for (let x = 0; x < cut.width; x++) if (disk.data[y * cut.width + x] && Math.hypot(x - 190, y - 260) <= 34) cut.data[y * cut.width + x] = 1;
    const c = checkHeld({ id: 'w', spec: g.spec, pictures: g.pictures, redraw: 'r', fist: cut });
    expect(codes(c.findings)).toContain('fail fist-cut @w');
    expect(c.measure.seam).toBeGreaterThan(FIST_SEAM);
  });
});

// ---------------------------------------------------------------------------------------------- the prototype

describe.skipIf(!DIR)('picture checks on the prototype characters (PIXO_RIG_PROTOTYPE_DIR)', () => {
  let smith: BuildCharacterResult | undefined;
  const smithBuilt = async (): Promise<BuildCharacterResult> => (smith ??= await buildCharacter(prototypeSource(DIR!, 'smith'), undefined, { facts: true }));

  it('no fail on the four approved characters, every variant', async () => {
    const lines: string[] = [];
    for (const c of ['girl', 'mage', 'brute', 'smith']) {
      const r = c === 'smith' ? await smithBuilt() : await buildCharacter(prototypeSource(DIR!, c), undefined, { facts: true });
      const res = checkPictures(r.facts!, r);
      const { lost: _l, extraMask: _e, figure: _f, ...parts } = res.measures.parts;
      lines.push(`[${c}] ${JSON.stringify({ ...res.measures, parts, markers: res.measures.markers?.worst })}`, ...res.findings.map((f) => `  ${describeFinding(f)}`));
      expect(res.checked).toEqual(expect.arrayContaining(['part-missing', 'part-extra', 'handle-through-body', 'grip-hides-handle', 'map-joints', 'bone-length', 'head-size', 'handle-line', 'fist-cover', 'fist-stray', 'fist-cut']));
      const failed = [...new Set(fails(res.findings).map((f) => `${f.code} ${f.part}`))];
      expect(failed, c).toEqual([]);
      for (const f of res.findings) {
        expect(f.text.length).toBeGreaterThan(10);
        if (f.fix.kind === 'redraw') expect(f.fix.redraw).toBeTruthy();
        expect(f.point ?? f.box).toBeTruthy();
      }
      if (c === 'smith') {
        // her hammer handle ran on through her body: cut, and reported
        expect(res.findings.find((f) => f.code === 'handle-through-body')).toMatchObject({ level: 'warn', at: 'grip' });
        // her choke grip hides the handle: the hammer painted alone is used
        expect(res.findings.find((f) => f.code === 'grip-hides-handle')).toMatchObject({ level: 'warn', fix: { redraw: 'weapons-alone' } });
        // the hair mark shaded on under her helmets is taken as her own hair: no strip left
        for (const set of ['iron', 'fur', 'bronze']) expect(res.measures.markers!.worst[`${set}/head`]!).toBeLessThanOrEqual(MARKER_AREA);
      } else expect(res.findings.filter((f) => f.code === 'handle-through-body' || f.code === 'grip-hides-handle')).toEqual([]);
    }
    console.log(lines.join('\n'));
  }, 900_000);

  it('the smith without her braids picture: the braids are missing, at the headthighs picture', async () => {
    const F = (await smithBuilt()).facts!;
    const { braids: _b, ...images } = F.source.images;
    const r = checkParts({ design: F.pictures.ref!, pictures: F.pictures, images });
    const f = fails(r.findings);
    expect(f.length).toBeGreaterThan(0);
    expect(new Set(f.map((x) => `${x.code} @${x.at} redraw ${x.fix.redraw}`))).toEqual(new Set(['part-missing @headthighs redraw headthighs']));
    // on her chest, below the head
    expect(f[0]!.point![1]).toBeGreaterThan(550);
    console.log(`[braids] ${f.map((x) => `${x.measured} at ${x.box}`).join('; ')}`);
  }, 300_000);

  it('the smith without a weapons-alone sheet: the grip fails and asks for the weapon painted alone', async () => {
    const r = await smithBuilt();
    const f = checkOwnWeapon({ removal: r.own, usable: r.ownUsable, weaponsAlone: false }).findings;
    expect(f.map((x) => [x.code, x.level, x.at, x.fix.redraw])).toEqual([['grip-hides-handle', 'fail', 'grip', 'weapons-alone']]);
  }, 300_000);

  it('a map with a colour dropped fails; a design drawn tall (small head) fails the head size', async () => {
    const F = (await smithBuilt()).facts!;
    // the near forearm's orange painted over with green
    const map = copy(F.map);
    for (let i = 0; i < map.width * map.height; i++) {
      const r = map.data[i * 3]!;
      const g = map.data[i * 3 + 1]!;
      const b = map.data[i * 3 + 2]!;
      if (Math.hypot(r - 255, g - 128, b) < 60) map.data.set(GREEN, i * 3);
    }
    const m = checkMap(map);
    expect(fails(m.findings).filter((x) => x.code === 'map-joints').map((x) => x.part)).toEqual(expect.arrayContaining(['elN', 'wrN']));
    expect(checkMap(F.map, F.mapRead).findings.filter((x) => x.code === 'map-joints')).toEqual([]);
    // drawn tall: the head shrunk to 55% on the same body, in the design and in the head picture alike (what an image
    // model does when it draws a person instead of a chibi)
    const head = F.pictures.headthighs!;
    const joints = F.mapRead!.joints;
    const want = [(joints.neck![0] + joints.headTop![0]) / 2, (joints.neck![1] + joints.headTop![1]) / 2];
    const piece = pieces(keyGreen(head)).reduce((b, p) => (Math.hypot(p.c[0] - want[0]!, p.c[1] - want[1]!) < Math.hypot(b.c[0] - want[0]!, b.c[1] - want[1]!) ? p : b)).mask;
    const shrink = (pic: Picture): Picture => {
      const out = copy(pic);
      const area = dilate(piece, 41);
      let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
      for (let i = 0; i < area.data.length; i++) {
        if (!area.data[i]) continue;
        out.data.set(GREEN, i * 3);
        const x = i % pic.width;
        const y = (i - x) / pic.width;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      // anchored at the bottom middle of the head
      const ax = (x0 + x1) / 2;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const sx = Math.round(ax + (x - ax) / 0.55);
          const sy = Math.round(y1 + (y - y1) / 0.55);
          if (sx < 0 || sy < 0 || sx >= pic.width || sy >= pic.height) continue;
          const si = sy * pic.width + sx;
          if (!area.data[si]) continue;
          const c = pic.data.subarray(si * 3, si * 3 + 3);
          if (c[1]! - Math.max(c[0]!, c[2]!) > 60) continue;
          out.data.set(c, (y * pic.width + x) * 3);
        }
      }
      return out;
    };
    const ok = checkHeadSize({ design: F.pictures.ref!, head, joints, grip: F.pictures.grip! });
    expect(ok.findings).toEqual([]);
    const bad = checkHeadSize({ design: shrink(F.pictures.ref!), head: shrink(head), joints, grip: F.pictures.grip! });
    expect(bad.findings.map((x) => [x.code, x.at, x.fix.redraw])).toEqual([['head-size', 'ref', 'ref']]);
    console.log(`[head] approved ${ok.measure.toFixed(3)}, drawn tall ${bad.measure.toFixed(3)}`);
  }, 300_000);

  it('armour: keyed as the prototype did, the smith keeps a yellow strip under her helmets; a pale magenta patch on the mage fails too', async () => {
    const F = (await smithBuilt()).facts!;
    const shifts = Object.fromEntries(F.armour.map((s) => [s.set, s.shifts]));
    expect(fails(checkMarkers({ ...F.gear!, painted: F.gear!.painted!, shifts }).findings)).toEqual([]);
    // the fix turned off: the shaded hair mark stays on the helmet, under the brim
    const r = checkMarkers({ ...F.gear!, painted: F.gear!.painted!, shifts, prototypeKey: true });
    const heads = fails(r.findings).filter((f) => f.part?.endsWith('/head'));
    expect(new Set(heads.map((f) => f.part))).toEqual(new Set(['iron/head', 'fur/head', 'bronze/head']));
    // above the face, under the brim
    for (const f of heads) expect(f.point![1]).toBeLessThan(F.mapRead!.joints.neck![1]);
    // a clean mage piece, then a pale magenta patch painted on it (the mannequin left showing)
    const g = path.join(DIR!, 'gear-test', 'mage-auto');
    const layout = JSON.parse(readFileSync(path.join(g, 'layout.json'), 'utf8')) as GearLayout;
    const painted = await decodePicture(readFileSync(path.join(g, 'armour-painted.png')));
    const sheet = await decodePicture(readFileSync(path.join(g, 'armour-sheet.png')));
    const cell = layout.armour.find((e) => e.set === 1 && e.part === 'torso')!;
    const zero = Object.fromEntries([0, 1, 2].map((s) => [s, Object.fromEntries(layout.armour.map((e) => [e.part, [0, 0] as Point]))]));
    const clean = checkMarkers({ layout, painted, sheet, shifts: zero });
    expect(clean.measure.worst['fur/torso']).toBe(0);
    const bad = copy(painted);
    const [cx, cy] = [cell.at[0] + Math.round(cell.ssize[0] / 2), cell.at[1] + Math.round(cell.ssize[1] / 2)];
    rect(bad, cx - 20, cy - 20, cx + 20, cy + 20, [200, 120, 190]);
    const m = checkMarkers({ layout, painted: bad, sheet, shifts: zero });
    expect(fails(m.findings).map((f) => f.part)).toContain('fur/torso');
  }, 300_000);

  it('weapon in the fist: an old handle left in the brute fist, a gauntlet cut with the bare fist outline, half a fist', async () => {
    // the brute's fist-sheet weapons taken out without the fist's own colours keep bits of the old handle
    const rb = await buildCharacter(prototypeSource(DIR!, 'brute'), undefined, { facts: true });
    const g = path.join(DIR!, 'gear-test', 'brute-auto');
    const layout = JSON.parse(readFileSync(path.join(g, 'layout.json'), 'utf8')) as GearLayout;
    const { weapons } = weaponsFromFists(
      await decodePicture(readFileSync(path.join(g, 'weapon-painted.png'))),
      await decodePicture(readFileSync(path.join(g, 'weapon-sheet.png'))),
      layout.weapon!,
      ['sword'],
    );
    const parts = Object.fromEntries(Object.entries(rb.facts!.pictures).filter(([k]) => k !== 'ref'));
    const placed = placeWeapon(rb.spec, parts, weapons[0]!);
    const stray = checkHeld({ id: 'brute-w1', spec: placed.spec, pictures: placed.pictures, redraw: 'weapon-painted' });
    expect(codes(fails(stray.findings))).toEqual(['fail fist-stray @brute-w1']);
    expect(stray.findings[0]!.fix.redraw).toBe('weapon-painted');
    // the smith's iron/fur gauntlets: the fist cut with the bare fist's outline, not found again on the gauntlet
    const F = (await smithBuilt()).facts!;
    const a2 = F.builds.find((b) => b.id === 'smith-a2')!;
    const armK = keyGreen(a2.pictures['part-armNear']!);
    const elN = a2.spec.joints.elN!;
    const arm = pieces(armK).reduce((b, p) => (Math.hypot(p.c[0] - elN[0], p.c[1] - elN[1]) < Math.hypot(b.c[0] - elN[0], b.c[1] - elN[1]) ? p : b)).mask;
    const outline = a2.spec.parts.find((p) => p.name === FIST_PART)!.cut!.outline;
    const old = maskAnd(fillOutline(outline, armK.width, armK.height), arm);
    const cut = checkHeld({ id: 'smith-a2', spec: a2.spec, pictures: a2.pictures, redraw: 'armour-painted', fist: old });
    expect(codes(fails(cut.findings))).toEqual(['fail fist-cut @smith-a2']);
    // half the fist: the handle shows where the hand should close round it
    const palm = a2.spec.joints.palm!;
    const real = fistIn(armK, arm, outline, palm, elN);
    const half = { ...real, data: real.data.slice() };
    for (let i = 0; i < half.data.length; i++) {
      const x = i % half.width;
      const y = (i - x) / half.width;
      if ((x - palm[0]) * (palm[0] - elN[0]) + (y - palm[1]) * (palm[1] - elN[1]) < 0) half.data[i] = 0;
    }
    const cover = checkHeld({ id: 'smith-a2', spec: a2.spec, pictures: a2.pictures, redraw: 'armour-painted', fist: half });
    expect(codes(fails(cover.findings))).toContain('fail fist-cover @smith-a2');
    console.log(`[held] stray ${stray.measure.stray}, old-outline seam ${cut.measure.seam}, half-fist cover ${cover.measure.cover}`);
  }, 600_000);
});
