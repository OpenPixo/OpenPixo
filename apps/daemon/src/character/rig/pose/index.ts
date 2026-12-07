/**
 * Headless pose runtime of a rigged character: no DOM, no GPU. Build a character from its rig data, play a
 * motion and read bone transforms, posed mesh vertices and the draw order.
 */

export { HOLD, buildAnimations, headBox, retargetWeapon, MOTION_NAMES } from './animations.js';
export type { AnimEvent, Animation, MotionName, Timeline, TrackKey, WeaponTrack, Window } from './animations.js';
export { JOINT_BLEND, KNEE_SIDE_FROM_DRAWING, buildCharacterData, limbWeighting, soleY } from './build.js';
export type { CharacterData, JointBlend, LegIK, LimbWeighting, SpringChain, UVRect, WeaponPoints } from './build.js';
export { CharacterInstance, WEAPON_ATTACK_DIG, WEAPON_REST_CLEARANCE, createCharacter, fitWeaponToGround, sampleMotion, sampleMotionFrames } from './character.js';
export type { BonePose, InstanceOptions, MeshPose, PoseFrame, SampleOptions, StepOptions } from './character.js';
export { armAhead, bladeOverFace, drawList, wearOn } from './draw-order.js';
export type { Wear } from './draw-order.js';
export { LEG_SOFTNESS, MIN_KNEE_BEND, legReach, sampleTrack, softReach, solveIK, weaponIK } from './ik.js';
export { DEG, angUp, clamp, curve, findKey, lerp, lerpAngle, norm180, sampleKeys } from './math.js';
export type { Curve, Key } from './math.js';
export { Bone, Skeleton, chainWeights, meshWorld, segDist } from './skeleton.js';
export type { BoneData, Influence, MeshData, SkeletonData } from './skeleton.js';
export { AnimationState, applyAnim } from './state.js';
export type { SetOptions, TrackEntry } from './state.js';
export {
  FACE_CORE,
  FACE_OUTER,
  FACE_RAISE,
  FACE_RIM,
  JOINT_STRETCH_MAX,
  JOINT_STRETCH_MIN,
  LIMB_BONES,
  LIMB_BONES_AT_JOINT,
  faceWeighting,
  jointWeighting,
  raisedFace,
} from './build.js';
export type { FaceRig, JointHelper, LimbJoint } from './build.js';
export { FACE_DAMPING, FACE_INERTIA, FACE_SLIDE_MAX, FACE_SPRING_HZ, RigHelpers, faceSlide, poseJointHelpers } from './helpers.js';
export type { HelperStepOptions } from './helpers.js';
export { CAST, BREATH_RISE, HEAD_LAG, HURT_LEN, KNOCKBACK_TIME, SLASH, STANDBY_LOOP, WALK_BOUNCE, WALK_CYCLE } from './animations.js';
export type { Beats } from './animations.js';
export { FLASH, SHAKE } from './character.js';
export { FLASH_FADE, FLASH_HOLD, FRAME, Flash, GHOST_EVERY, GHOST_LIFE, GHOST_MAX, Ghosts, Shake, TRAIL_FADE, TRAIL_SPAN, Trail, hitInfo, hitStopFor, knockbackFor } from './effects.js';
export type { Ghost, HitInfo, TrailMesh } from './effects.js';
export { KICK_POWER } from './math.js';
export { PHYSICS_STEP, Physics, physicsSpecs } from './physics.js';
export type { PhysicsSpec } from './physics.js';
export { UPPER_WAIST, easeMix, mixAlpha, mixFor, upperMask } from './state.js';
export { JOINT_ALONG, JOINT_INNER_MAX, JOINT_MITER } from './build.js';
