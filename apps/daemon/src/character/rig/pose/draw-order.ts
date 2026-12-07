/**
 * Per-frame draw order. Ported from the prototype's `bladeOverFace` and `drawList`: the weapon goes behind the
 * head only while its blade crosses the face; motions can also bring near parts to the front or keep the head
 * on top for a window. Added: while the near hand is ahead of the chest, the near arm and what it holds are drawn
 * over everything but the head (hair chains such as braids hang in front of the shoulders as drawn, but an arm
 * swung across the chest is in front of them). With the palm hold the near parts are the arm, the weapon over it and the
 * arm's own fist over the weapon (`fistN`); every window moves them together and keeps that order.
 */

import type { CharacterData } from './build.js';
import { meshWorld, type MeshData, type Skeleton } from './skeleton.js';
import type { AnimationState } from './state.js';

const FACE = new Float32Array(16384);

/** Worn gear: meshes of another build of the same body replacing slots; `fist` is drawn over the grip. */
export type Wear = Partial<Record<string, MeshData>>;

/** Whether the posed weapon picture crosses the face (the middle of the head picture, its lower 60%). */
export function bladeOverFace(sk: Skeleton, list: readonly MeshData[], useRigid = false): boolean {
  const head = list.find((m) => m.slot === 'head');
  const grip = list.find((m) => m.slot === 'grip');
  if (!head || !grip) return false;
  const nh = meshWorld(sk, head, FACE, useRigid);
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (let i = 0; i < nh; i++) {
    const x = FACE[i * 2]!;
    const y = FACE[i * 2 + 1]!;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  // the face: the middle of the head picture across, its lower 60% (world y is up)
  const fx0 = x0 + 0.15 * (x1 - x0);
  const fx1 = x1 - 0.15 * (x1 - x0);
  const fy0 = y0;
  const fy1 = y0 + 0.6 * (y1 - y0);
  const h = sk.need('handN');
  const e = sk.need('armN2');
  const fist = 0.45 * Math.hypot(h.worldX - e.worldX, h.worldY - e.worldY);
  const ng = meshWorld(sk, grip, FACE, useRigid);
  let n = 0;
  for (let i = 0; i < ng; i++) {
    const x = FACE[i * 2]!;
    const y = FACE[i * 2 + 1]!;
    if (x > fx0 && x < fx1 && y > fy0 && y < fy1 && Math.hypot(x - h.worldX, y - h.worldY) > fist && ++n > 2) return true;
  }
  return false;
}

/** A near part: the arm, its grip, the fist drawn over the grip (the arm's own or a worn one). They move together. */
const isNear = (m: MeshData, wear?: Wear | null): boolean => m.near || (!!wear && m === wear.fist);

/**
 * While the near hand is ahead of the chest (toward the foe), bring the near parts (the arm, its grip and the fist
 * over it, in their own order, so the fist stays over the handle) up to just below the head.
 */
export function armAhead(sk: Skeleton, list: MeshData[], wear?: Wear | null): MeshData[] {
  const h = sk.bone('handN');
  const c = sk.bone('chest');
  if (!h || !c || (h.worldX - c.worldX) * Math.sign(sk.scaleX || 1) <= 0) return list;
  const near = list.filter((m) => isNear(m, wear));
  const rest = list.filter((m) => !isNear(m, wear));
  if (!near.length) return list;
  let at = rest.findIndex((m) => m.slot === 'head');
  if (at < 0) at = rest.length;
  return [...rest.slice(0, at), ...near, ...rest.slice(at)];
}

/**
 * Worn gear over the body's own meshes. A worn fist is drawn right over the grip and replaces the arm's own fist
 * overlay; an overlay whose part is worn but which is not worn itself is left out (the bare fist over a gauntlet).
 */
export function wearOn(base: MeshData[], wear: Wear): MeshData[] {
  let list = base.map((m) => wear[m.slot] || m).filter((m) => !(m.of && wear[m.of] && !wear[m.slot]));
  const fist = wear.fist;
  if (fist) {
    list = list.filter((m) => !m.of);
    const i = list.findIndex((m) => m.slot === 'grip');
    if (i >= 0) list.splice(i + 1, 0, fist);
  }
  return list;
}

/** The meshes to draw, back to front, for the current motion and pose. */
export function drawList(data: CharacterData, state: AnimationState, sk: Skeleton, wear?: Wear | null, useRigid = false): MeshData[] {
  // the leading motion owns the windows: an attack on the upper layer over a walk swings in front as it would alone
  const cur = state.lead();
  const an = cur?.anim;
  const face = an && state.within(an.face) ? 'attack' : null;
  const base: MeshData[] = [];
  for (const slot of data.slotOrder) {
    const alt = face ? data.meshes.find((m) => m.slot === slot && m.name !== slot && m.name.toLowerCase().includes('attack')) : undefined;
    const m = alt || data.meshes.find((mm) => mm.name === slot);
    if (m) base.push(m);
  }
  // worn armour replaces the body meshes; a gauntlet fist is drawn over whatever the hand grips
  let list = wear ? wearOn(base, wear) : base;
  list = armAhead(sk, list, wear);
  if (!an) return list;
  // During a swing the weapon goes behind the head only while its blade would cross the face; over the hair or clear
  // of the head it stays in front, as drawn. Checked on the meshes as posed, so the lunge and lean count.
  if (state.within(an.swing) && bladeOverFace(sk, list, useRigid)) {
    const head = list.filter((m) => m.slot === 'head');
    return list.filter((m) => m.slot !== 'head').concat(head);
  }
  if (state.within(an.front)) {
    const near = list.filter((m) => isNear(m, wear));
    return list.filter((m) => !isNear(m, wear)).concat(near);
  }
  if (state.within(an.behind)) {
    const head = list.filter((m) => m.slot === 'head');
    return list.filter((m) => m.slot !== 'head').concat(head);
  }
  return list;
}
