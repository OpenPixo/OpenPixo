/**
 * Write a character's build description from its pictures and template rules, with no hand-placed numbers
 * (the prototype's `joint-test/gen_char.py`).
 *
 * Inputs are the design choices (the source description), the joints read from the mannequin map, the hair
 * locks seen beside the face, and the pictures themselves. Everything else follows template rules: skirt,
 * hair locks, back chain, braids, weapon tip, near arm over or under the head, and the palm hold.
 */
import {
  components,
  dilate,
  keyGreen,
  labelMask,
  maskAnd,
  maskCount,
  maskPoints,
  meanPoint,
  overGreen,
  percentile,
  principalAxis,
  roundHalfEven,
  roundTo,
  type Mask,
  type Picture,
  type RgbaImage,
  type Vec,
} from './image.js';
import { FIST_PART, findFist, fistOutline } from './fist.js';
import { pieces, toPoint, type Piece } from './read.js';
import type { Box, DesignSpec, FinishSpec, JointRef, PartSpec, Point, RigSpec, WeaponSpec } from './types.js';

/** The design choices of a character (the prototype's `chars/<c>/char.json`; only these fields are read). */
export interface RigSource {
  label?: string;
  design: DesignSpec;
  images: Record<string, string[]>;
  anim?: Record<string, unknown>;
  finish?: FinishSpec;
  hold?: 'palm';
  weapon: { kind: string } & Partial<WeaponSpec>;
}

/** A hair lock beside the face, root and tip in drawing pixels (from a vision model looking at the design). */
export interface HairLock {
  root: Point;
  tip: Point;
}

export interface MakeRigSpecInput {
  /** Character name, the label's fallback. */
  name: string;
  source: RigSource;
  /** Joints read from the mannequin map (`readJoints`). */
  mapJoints: Record<string, Point>;
  locks: HairLock[];
  /** The part pictures by stem (every stem in `source.images`) plus `ref`, the design. */
  pictures: Record<string, Picture>;
  /** The mannequin map; needed for the palm hold (it finds the near fist there). */
  map?: Picture;
}

export interface MakeRigSpecResult {
  spec: RigSpec;
  /** The grip picture with the run-through handle cut away, when the cut is worth keeping (over 2% of it). */
  grip?: Picture;
  /** Handle pixels cut from the grip piece. */
  trimmed: number;
  /** Pixels of the grip piece before the cut (for checks: how much of it was cut). */
  gripArea: number;
  /** Where the cut handle was, drawing pixels (x, y, width, height), when anything was cut. */
  trimBox?: Box;
  /**
   * Palm hold: pixels where the design shows the weapon over the near forearm, less those where it shows the forearm
   * over the weapon (below -400 the weapon goes under the whole arm and there is no fist overlay).
   */
  handleOver?: number;
}

type V = Vec;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1];
const norm = (a: V): number => Math.hypot(a[0], a[1]);
const unit = (a: V): V => mul(a, 1 / (norm(a) || 1));
const at = (pts: Float64Array, i: number): V => [pts[2 * i]!, pts[2 * i + 1]!];

export function makeRigSpec(input: MakeRigSpecInput): MakeRigSpecResult {
  const { source: src, pictures } = input;
  const picture = (stem: string): Picture => {
    const p = pictures[stem];
    if (!p) throw new Error(`picture "${stem}" is missing`);
    return p;
  };
  const J = new Map<string, V>(Object.entries(input.mapJoints).map(([k, v]) => [k, [v[0], v[1]] as V]));
  const j = (k: string): V => {
    const v = J.get(k);
    if (!v) throw new Error(`joint "${k}" is missing from the map`);
    return v;
  };
  const neck = j('neck');
  const hip = j('hip');
  J.set('chest', add(neck, mul(sub(hip, neck), 0.3)));
  J.set('waist', add(neck, mul(sub(hip, neck), 0.62)));
  J.set('root', [(j('anN')[0] + j('anF')[0]) / 2, Math.max(j('toN')[1], j('toF')[1])]);
  const H = j('root')[1] - j('headTop')[1];

  const keyed = new Map<string, RgbaImage>();
  const key = (stem: string): RgbaImage => {
    let k = keyed.get(stem);
    if (!k) {
      k = keyGreen(picture(stem));
      keyed.set(stem, k);
    }
    return k;
  };
  const img = new Map<string, Piece[]>();
  for (const stem of Object.keys(src.images)) img.set(stem, pieces(key(stem)));
  const piecesOf = (stem: string): Piece[] => {
    const ps = img.get(stem);
    if (!ps?.length) throw new Error(`no pieces in "${stem}"`);
    return ps;
  };
  const biggest = (stem: string): Piece => piecesOf(stem).reduce((best, p) => (p.area > best.area ? p : best));
  const nearest = (ps: Piece[], near: V): Piece =>
    ps.reduce((best, p) => (norm(sub(p.c, near)) < norm(sub(best.c, near)) ? p : best));

  const extra: [string, string, JointRef, JointRef][] = [];
  const chains: Record<string, string[]> = {};

  // --- weapon: the grip piece; the tip is the long and heavy end (blade, axe head, staff head), not the pommel
  const grip = biggest('grip');
  const q = maskPoints(grip.mask);
  const nq = q.length / 2;
  const ha = j('haN');
  const ax = principalAxis(q).axis;
  const t = new Float64Array(nq);
  for (let i = 0; i < nq; i++) t[i] = (q[2 * i]! - ha[0]) * ax[0] + (q[2 * i + 1]! - ha[1]) * ax[1];
  const ends: { score: number; p: V | null }[] = [];
  for (const sgn of [1, -1]) {
    let L = -Infinity;
    for (let i = 0; i < nq; i++) L = Math.max(L, t[i]! * sgn);
    if (L <= 0) {
      ends.push({ score: -1, p: null });
      continue;
    }
    let pmin = Infinity;
    let pmax = -Infinity;
    let bi = -1;
    let bs = -Infinity;
    for (let i = 0; i < nq; i++) {
      const s = t[i]! * sgn;
      if (!(s > 0.75 * L)) continue;
      const pp = (q[2 * i]! - ha[0]) * -ax[1] + (q[2 * i + 1]! - ha[1]) * ax[0];
      pmin = Math.min(pmin, pp);
      pmax = Math.max(pmax, pp);
      if (s > bs) {
        bs = s;
        bi = i;
      }
    }
    const width = pmax - pmin + 1;
    // the heavy end wins: a long bare handle is not a tip
    ends.push({ score: L * width * width, p: at(q, bi) });
  }
  const tip = (ends[1]!.score > ends[0]!.score ? ends[1]! : ends[0]!).p;
  if (!tip) throw new Error('grip piece has no tip');

  // The handle past the hand, on the side away from the tip, keeps only what the design shows: an image model
  // asked to "complete" a weapon may run a handle through the body. Kept: the hand and a short butt.
  const refRgb = key('ref').data;
  const graw = key('grip');
  const u_tip = unit(sub(tip, ha));
  const handR = 0.06 * H;
  const W = graw.width;
  const seen = new Uint8Array(nq);
  const rel: V[] = new Array(nq);
  let backN = 0;
  let backSum: V = [0, 0];
  for (let i = 0; i < nq; i++) {
    const x = q[2 * i]!;
    const y = q[2 * i + 1]!;
    const o = (y * W + x) * 4;
    let d = 0;
    for (let ch = 0; ch < 3; ch++) d += Math.abs(refRgb[o + ch]! - graw.data[o + ch]!);
    seen[i] = d < 0.35 ? 1 : 0;
    const r = sub([x, y], ha);
    rel[i] = r;
    if (dot(r, u_tip) < 0 && norm(r) > 2 * handR) {
      backN++;
      backSum = add(backSum, r);
    }
  }
  // Only the handle itself: a thin band along the handle's own line, measured from the handle pixels past the
  // hand on the side away from the tip (the tip of a wide head can be off that line). The glove and its cuff
  // stick out sideways from the band and are never cut.
  const u_back = unit(backN > 50 ? mul(backSum, 1 / backN) : mul(u_tip, -1));
  const along = new Float64Array(nq);
  const perp = new Float64Array(nq);
  const farHandle: number[] = [];
  for (let i = 0; i < nq; i++) {
    along[i] = dot(rel[i]!, u_back);
    perp[i] = dot(rel[i]!, [-u_back[1], u_back[0]]);
    if (along[i]! > 2 * handR && along[i]! < 5 * handR) farHandle.push(Math.abs(perp[i]!));
  }
  const band = farHandle.length > 50 ? percentile(farHandle, 90) + 4 : 0.03 * H;
  // the handle is kept out to where the design stops showing it, then cut straight across
  const inb = new Uint8Array(nq);
  let maxAlong = -Infinity;
  for (let i = 0; i < nq; i++) {
    if (Math.abs(perp[i]!) <= band && along[i]! > handR) {
      inb[i] = 1;
      maxAlong = Math.max(maxAlong, along[i]!);
    }
  }
  const anyInb = maxAlong > -Infinity;
  let stop = anyInb ? maxAlong + 1 : 0;
  const scanEnd = anyInb ? maxAlong + 1 : handR;
  const steps = Math.max(0, Math.ceil((scanEnd - handR) / 6));
  for (let s = 0; s < steps; s++) {
    const a0 = handR + s * 6;
    let cnt = 0;
    let seenCnt = 0;
    for (let i = 0; i < nq; i++) {
      if (inb[i] && along[i]! >= a0 && along[i]! < a0 + 6) {
        cnt++;
        seenCnt += seen[i]!;
      }
    }
    if (cnt > 20 && seenCnt / cnt < 0.5) {
      stop = a0;
      break;
    }
  }
  const gm2: Mask = { width: grip.mask.width, height: grip.mask.height, data: grip.mask.data.slice() };
  for (let i = 0; i < nq; i++) if (inb[i] && along[i]! >= stop) gm2.data[q[2 * i + 1]! * W + q[2 * i]!] = 0;
  const cc = components(gm2);
  const hl = cc.labels[Math.trunc(ha[1]) * W + Math.trunc(ha[0])]!;
  let keepLabel = hl;
  if (!hl) {
    keepLabel = 1;
    for (let l = 2; l < cc.count; l++) if (cc.area[l]! > cc.area[keepLabel]!) keepLabel = l;
  }
  const keep = labelMask(cc, keepLabel, gm2.width, gm2.height);
  const trimmed = maskCount(grip.mask) - maskCount(keep);
  let trimBox: Box | undefined;
  if (trimmed > 0) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < keep.data.length; i++) {
      if (!grip.mask.data[i] || keep.data[i]) continue;
      const x = i % W;
      const y = (i - x) / W;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    trimBox = [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  }
  const weapon: WeaponSpec = {
    ...src.weapon,
    guard: toPoint(ha),
    tip: toPoint(tip),
    handle: [roundTo(-u_back[0], 4), roundTo(-u_back[1], 4)], // the line the fist is drawn around
  };

  // --- skirt / coat tails: the torso picture hanging below the hips
  const torso = biggest('torso');
  const tq = maskPoints(torso.mask);
  let tmaxY = -Infinity;
  for (let i = 0; i < tq.length / 2; i++) tmaxY = Math.max(tmaxY, tq[2 * i + 1]!);
  const below = tmaxY - hip[1];
  const skirt: string[] = [];
  if (below > 0.015 * H) {
    for (const [side, sgn] of [
      ['N', -1],
      ['F', 1],
    ] as const) {
      const hpS = j('hp' + side);
      const s0: V = [hpS[0], hip[1] - 0.05 * H];
      const dir = unit([0.6 * sgn, 1]);
      let best: V | null = null;
      let bv = -Infinity;
      for (let i = 0; i < tq.length / 2; i++) {
        const x = tq[2 * i]!;
        const y = tq[2 * i + 1]!;
        if (!((x - hip[0]) * sgn > 0 && Math.abs(x - hpS[0]) < 0.1 * H && y <= hip[1] + Math.min(below, 0.1 * H))) continue;
        const v = x * dir[0] + y * dir[1];
        if (v > bv) {
          bv = v;
          best = [x, y];
        }
      }
      if (!best) throw new Error(`no skirt below the ${side === 'N' ? 'near' : 'far'} hip`);
      extra.push(['skirt' + side, 'hip', toPoint(s0), toPoint(best)]);
      skirt.push('skirt' + side);
    }
    chains.skirt = skirt;
  }

  // --- hair locks: a swinging lock needs only rough ends, so the listed ends are used as they are
  const locks: string[] = [];
  const reach: Record<string, number> = {};
  input.locks.forEach((lk, i) => {
    const start: V = [lk.root[0], lk.root[1]];
    const end: V = [lk.tip[0], lk.tip[1]];
    const len = norm(sub(end, start));
    if (len < 0.05 * H) return;
    let name = 'hair' + (end[0] < neck[0] ? 'L' : 'R');
    if (locks.includes(name)) name += String(i);
    extra.push([name, 'head', toPoint(start), toPoint(end)]);
    locks.push(name);
    reach[name] = roundHalfEven(0.3 * len);
  });
  if (locks.length) chains.hair = locks;

  // --- things hanging behind the body (back hair, cape): one chain from the chest to the lowest point
  const backBones: string[] = [];
  if (img.has('back')) {
    const start = j('chest');
    const xs: number[] = [];
    const ys: number[] = [];
    for (const p of piecesOf('back')) {
      const bq = maskPoints(p.mask);
      for (let i = 0; i < bq.length / 2; i++) {
        if (bq[2 * i + 1]! > start[1]) {
          xs.push(bq[2 * i]!);
          ys.push(bq[2 * i + 1]!);
        }
      }
    }
    const low: V = [percentile(xs, 50), percentile(ys, 95)];
    const mid = mul(add(start, low), 0.5);
    extra.push(['back1', 'chest', toPoint(start), toPoint(mid)], ['back2', 'back1', toPoint(mid), toPoint(low)]);
    backBones.push('back1', 'back2');
    chains.back = backBones;
  }

  const topBottom = (m: Mask): [V, V] => {
    const bq = maskPoints(m);
    let ti = 0;
    let bi = 0;
    for (let i = 1; i < bq.length / 2; i++) {
      if (bq[2 * i + 1]! < bq[2 * ti + 1]!) ti = i;
      if (bq[2 * i + 1]! > bq[2 * bi + 1]!) bi = i;
    }
    return [at(bq, ti), at(bq, bi)];
  };

  // --- a braid in its own picture: the piece that is not the loose weapon, as three bones from top to bottom
  const ignore: Record<string, Point> = {};
  for (const [stem, names] of Object.entries(src.images)) {
    if (!names.includes('braid')) continue;
    const gm = dilate(grip.mask, 25);
    const ps = piecesOf(stem)
      .map((p) => ({ p, r: maskCount(maskAnd(p.mask, gm)) / p.area }))
      .sort((a, b) => a.r - b.r)
      .map((e) => e.p);
    const [braid, ...rest] = ps;
    for (const n of names) if (n.startsWith('-') && rest.length) ignore[n] = toPoint(rest[0]!.c);
    const [top, bot] = topBottom(braid!.mask);
    for (let i = 0; i < 4; i++) J.set(`br${i}`, add(top, mul(sub(bot, top), i / 3)));
    extra.push(['braid1', 'head', 'br0', 'br1'], ['braid2', 'braid1', 'br1', 'br2'], ['braid3', 'braid2', 'br2', 'br3']);
    chains.braid = ['braid1', 'braid2', 'braid3'];
  }

  // --- two braids in their own picture (left and right piece), each three bones from top to bottom
  for (const [stem, names] of Object.entries(src.images)) {
    if (!names.includes('braidL')) continue;
    const ps = piecesOf(stem)
      .slice()
      .sort((a, b) => b.area - a.area)
      .slice(0, 2)
      .sort((a, b) => a.c[0] - b.c[0]);
    (['L', 'R'] as const).forEach((side, k) => {
      const p = ps[k];
      if (!p) return;
      const [top, bot] = topBottom(p.mask);
      for (let i = 0; i < 4; i++) J.set(`b${side}${i}`, add(top, mul(sub(bot, top), i / 3)));
      extra.push(
        [`braid${side}1`, 'head', `b${side}0`, `b${side}1`],
        [`braid${side}2`, `braid${side}1`, `b${side}1`, `b${side}2`],
        [`braid${side}3`, `braid${side}2`, `b${side}2`, `b${side}3`],
      );
      chains['braid' + side] = [`braid${side}1`, `braid${side}2`, `braid${side}3`];
    });
  }

  // --- parts, by template rules
  const names = new Set(Object.values(src.images).flat());
  const wholeLegs = names.has('legNear');
  const parts: PartSpec[] = [];
  if (backBones.length) parts.push({ name: 'back', bones: ['head', ...backBones], step: 40 });
  parts.push({ name: 'armFar', bones: ['armF1', 'armF2', 'handF'], chain: [26, 12], step: 22 });
  for (const [side, s] of [
    ['Far', 'F'],
    ['Near', 'N'],
  ] as const) {
    if (wholeLegs) parts.push({ name: 'leg' + side, bones: [`leg${s}1`, `leg${s}2`, `foot${s}`], chain: [24, 10], step: 22 });
    else {
      parts.push({ name: 'thigh' + side, bones: [`leg${s}1`] });
      parts.push({ name: 'shin' + side, bones: [`leg${s}2`, `foot${s}`], chain: [18], step: 22 });
    }
  }
  parts.push({ name: 'torso', bones: ['hip', 'spine', 'chest', ...skirt] });
  const arm: PartSpec = { name: 'armNear', bones: ['armN1', 'armN2', 'handN'], chain: [26, 12], step: 22, near: true };
  const headp: PartSpec = { name: 'head', bones: ['head', ...locks.map((n) => ({ b: n, reach: reach[n]! }))] };
  // near arm over the head only if the design draws it so: where the two pieces overlap, the design shows one
  const pieceOf = (name: string): { mask: Mask; rgb: Float32Array; img: RgbaImage } => {
    for (const [stem, ns] of Object.entries(src.images)) {
      if (!ns.includes(name)) continue;
      const want = name === 'armNear' ? j('elN') : mul(add(j('headTop'), neck), 0.5);
      return { mask: nearest(piecesOf(stem), want).mask, rgb: key(stem).data, img: key(stem) };
    }
    throw new Error(`no picture holds "${name}"`);
  };
  const am = pieceOf('armNear');
  const hm = pieceOf('head');
  const ov = maskAnd(am.mask, hm.mask);
  let over = 0;
  if (maskCount(ov) > 400) {
    for (let i = 0; i < ov.data.length; i++) {
      if (!ov.data[i]) continue;
      let da = 0;
      let dh = 0;
      for (let ch = 0; ch < 3; ch++) {
        da += Math.abs(refRgb[i * 4 + ch]! - am.rgb[i * 4 + ch]!);
        dh += Math.abs(refRgb[i * 4 + ch]! - hm.rgb[i * 4 + ch]!);
      }
      // pixels where the design shows the arm, minus where it shows the head
      if (da < dh) over++;
      else if (dh < da) over--;
    }
  }
  const order: PartSpec[] = over > 400 ? [headp, arm] : [arm, headp];
  if (names.has('braid')) order.splice(order.indexOf(headp), 0, { name: 'braid', bones: chains.braid!, chain: [40, 40] });
  for (const side of ['L', 'R']) {
    if (names.has('braid' + side)) order.splice(order.indexOf(headp), 0, { name: 'braid' + side, bones: chains['braid' + side]!, chain: [40, 40] });
  }
  parts.push(...order);

  let handleOver: number | undefined;
  if (src.hold === 'palm') {
    handleOver = 0;
    // The weapon is its own picture held in the palm of the arm's own fist. The fist is drawn over it and keeps
    // its drawing while the weapon turns in the hand on its own bone.
    if (!input.map) throw new Error('the palm hold needs the mannequin map');
    const mp = input.map;
    const yel: Mask = { width: mp.width, height: mp.height, data: new Uint8Array(mp.width * mp.height) };
    for (let i = 0; i < yel.data.length; i++) {
      yel.data[i] = mp.data[i * 3]! > 200 && mp.data[i * 3 + 1]! > 200 && mp.data[i * 3 + 2]! < 80 ? 1 : 0;
    }
    const yc = components(yel);
    let handLabel = 0;
    let hd = Infinity;
    for (let l = 1; l < yc.count; l++) {
      const d = norm(sub(yc.centroid[l]!, ha));
      if (d < hd) {
        hd = d;
        handLabel = l;
      }
    }
    if (!handLabel) throw new Error('the map shows no near hand');
    const handBlob = labelMask(yc, handLabel, mp.width, mp.height);
    const zone = dilate(handBlob, 31);
    const palm = meanPoint(maskPoints(maskAnd(am.mask, zone)));
    if (!palm) throw new Error('the near arm picture does not reach the hand on the map');
    J.set('palm', palm);
    weapon.guard = toPoint(palm);
    const hold = unit(sub(tip, ha));
    weapon.holdDir = [roundTo(hold[0], 4), roundTo(hold[1], 4)]; // where the head points in the design
    weapon.tip = toPoint(sub(palm, mul(u_back, 0.3 * H)));
    extra.push(['weapon', 'handN', 'palm', weapon.tip]);
    const gripPart: PartSpec = { name: 'grip', bones: ['weapon'], at: 'palm', near: true };
    // The fist in the arm picture, and whether the design draws the handle over the forearm: where the weapon (as the
    // design shows it, `keep`) lies on the arm away from the fist, the design shows one of the two.
    const fist = findFist({ img: am.img, arm: am.mask, hand: handBlob, palm, elbow: j('elN') });
    const clear = dilate(fist, 19);
    for (let i = 0; i < clear.data.length; i++) {
      if (!keep.data[i] || !am.mask.data[i] || clear.data[i]) continue;
      let dw = 0;
      let da = 0;
      for (let ch = 0; ch < 3; ch++) {
        dw += Math.abs(refRgb[i * 4 + ch]! - graw.data[i * 4 + ch]!);
        da += Math.abs(refRgb[i * 4 + ch]! - am.rgb[i * 4 + ch]!);
      }
      if (dw < da) handleOver++;
      else if (da < dw) handleOver--;
    }
    if (handleOver < -400) {
      // the forearm in front of the handle: the weapon goes under the whole arm, whose fist covers it as drawn
      parts.splice(parts.indexOf(arm), 0, gripPart);
    } else {
      // the handle in front of the wrist and forearm, under the fist: the weapon over the arm, the arm's own fist
      // cut out once more and drawn over the weapon, moving as the arm does
      const fistPart: PartSpec = {
        name: FIST_PART,
        bones: ['armN1', 'armN2', 'handN'],
        chain: [26, 12],
        step: 14,
        near: true,
        cut: { from: arm.name, outline: fistOutline(fist) },
      };
      parts.splice(parts.indexOf(arm) + 1, 0, gripPart, fistPart);
    }
  } else {
    parts.push({ name: 'grip', bones: ['handN'], at: 'haN', near: true });
  }

  const spec: RigSpec = {
    label: (src.label ?? input.name) + ' (auto)',
    design: src.design,
    images: src.images,
    ...(src.anim ? { anim: src.anim } : {}),
    ...(src.finish ? { finish: src.finish } : {}),
    ...(src.hold ? { hold: src.hold } : {}),
    joints: Object.fromEntries([...J.entries()].map(([k, v]) => [k, toPoint(v)])),
    extraBones: extra,
    chains,
    parts,
    weapon,
    ...(Object.keys(ignore).length ? { ignore } : {}),
  };
  const result: MakeRigSpecResult = {
    spec,
    trimmed,
    gripArea: grip.area,
    ...(trimBox ? { trimBox } : {}),
    ...(handleOver !== undefined ? { handleOver } : {}),
  };
  if (trimmed > 0.02 * grip.area) {
    const g2: RgbaImage = { width: graw.width, height: graw.height, data: graw.data.slice() };
    for (let i = 0; i < keep.data.length; i++) if (!keep.data[i]) g2.data[i * 4 + 3] = 0;
    result.grip = overGreen(g2);
  }
  return result;
}
