/**
 * The standard chibi skeleton (the prototype's `template/skeleton.json`). Every character fills the same
 * joint names; extra bones (hair, braid, back chain, skirt, weapon) are added per character.
 */

/** name, parent, from-joint, to-joint (null: a point bone), and for IK targets the foot bone whose angle it copies. */
export type SkeletonRow =
  | readonly [name: string, parent: string | null, from: string, to: string | null]
  | readonly [name: string, parent: string | null, from: string, to: string | null, copies: string];

export const CORE_BONES: readonly SkeletonRow[] = [
  ['root', null, 'root', null],
  ['hip', 'root', 'hip', 'waist'],
  ['spine', 'hip', 'waist', 'chest'],
  ['chest', 'spine', 'chest', 'neck'],
  ['head', 'chest', 'neck', 'headTop'],
  ['armF1', 'chest', 'shF', 'elF'],
  ['armF2', 'armF1', 'elF', 'wrF'],
  ['handF', 'armF2', 'wrF', 'haF'],
  ['armN1', 'chest', 'shN', 'elN'],
  ['armN2', 'armN1', 'elN', 'wrN'],
  ['handN', 'armN2', 'wrN', 'haN'],
  ['legF1', 'hip', 'hpF', 'knF'],
  ['legF2', 'legF1', 'knF', 'anF'],
  ['footF', 'legF2', 'anF', 'toF'],
  ['legN1', 'hip', 'hpN', 'knN'],
  ['legN2', 'legN1', 'knN', 'anN'],
  ['footN', 'legN2', 'anN', 'toN'],
  // IK targets stay last, after any extra bones
  ['tgtF', 'root', 'anF', null, 'footF'],
  ['tgtN', 'root', 'anN', null, 'footN'],
];

/** How many rows at the end of `CORE_BONES` are IK targets (extra bones go before them). */
export const TARGET_ROWS = 2;

export const JOINT_NOTES: Readonly<Record<string, string>> = {
  root: 'ground point between the feet',
  hip: 'pelvis centre',
  waist: 'waist centre',
  chest: 'chest centre',
  neck: 'base of the neck under the chin',
  headTop: 'top of the skull',
  'shN/elN/wrN/haN': 'near arm (screen left): shoulder, elbow, wrist, middle of the gripping fist',
  'shF/elF/wrF/haF': 'far arm (screen right): shoulder, elbow, wrist, middle of the hand',
  'hpN/knN/anN/toN': 'near leg: hip socket, knee (a little in front of the hip-ankle line), ankle, toe',
  'hpF/knF/anF/toF': 'far leg: same',
};

/** How far (px) the mesh edge sits outside the part's soft outline. Kept here, free of image code, so the pose runtime can read it. */
export const MESH_GROW = 9;
