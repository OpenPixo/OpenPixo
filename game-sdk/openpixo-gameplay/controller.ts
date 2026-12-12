/** Input and collision checks both use world coordinates. Project the returned position for drawing. */
export interface ActorPoint { x: number; y: number }
type Blocked = (point: ActorPoint) => boolean;

function sweep(position: ActorPoint, input: ActorPoint, distance: number, blocked: Blocked,
  maxStep: number, fullSpeed: boolean): ActorPoint {
  const magnitude = Math.hypot(input.x, input.y);
  if (![position.x, position.y, magnitude, distance, maxStep].every(Number.isFinite) || distance < 0 || maxStep <= 0) {
    throw new RangeError('Invalid movement coordinates, distance or step');
  }
  let { x, y } = position;
  if (!magnitude || !distance) return { x, y };
  const length = fullSpeed ? magnitude : Math.max(1, magnitude);
  const dx = input.x / length * distance, dy = input.y / length * distance;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / maxStep));
  // Never silently stretch a collision sample across a wall on an invalid frame.
  if (steps > 16_384 || !Number.isFinite(x + dx) || !Number.isFinite(y + dy)) {
    throw new RangeError('Movement exceeds one simulation step');
  }
  // Resolve one axis at a time so held diagonal input slides along an edge.
  for (let i = 0; i < steps; i++) {
    if (dx && !blocked({ x: x + dx / steps, y })) x += dx / steps;
    if (dy && !blocked({ x, y: y + dy / steps })) y += dy / steps;
  }
  return { x, y };
}

/**
 * Speed is in world units per second. A partial stick tilt reduces speed.
 * Pass a footprint test as blocked and choose maxStep smaller than the narrowest wall.
 */
export function moveActor(position: ActorPoint, input: ActorPoint, speed: number, dt: number,
  blocked: Blocked, maxStep = 0.25): ActorPoint {
  if (speed < 0 || dt < 0) throw new RangeError('Speed and seconds must be non-negative');
  return sweep(position, input, speed * dt, blocked, maxStep, false);
}

/** Move a fixed distance in the chosen direction. The caller owns cooldowns. */
export function dodgeActor(position: ActorPoint, direction: ActorPoint, distance: number,
  blocked: Blocked, maxStep = 0.25): ActorPoint {
  return sweep(position, direction, distance, blocked, maxStep, true);
}

/** Height above the floor, positive up. Supply a jump press only on the input edge. */
export function stepJump(state: { height: number; velocity: number }, pressed: boolean,
  dt: number, jumpSpeed = 7, gravity = 20) {
  if (![state.height, state.velocity, dt, jumpSpeed, gravity].every(Number.isFinite)
    || state.height < 0 || dt < 0 || jumpSpeed <= 0 || gravity <= 0) throw new RangeError('Invalid jump parameters');
  if (!dt) return { ...state };
  const initial = pressed && !state.height && !state.velocity ? jumpSpeed : state.velocity;
  const height = state.height + (initial - gravity * dt / 2) * dt;
  if (!Number.isFinite(height)) throw new RangeError('Jump exceeds one simulation step');
  return height <= 0 ? { height: 0, velocity: 0 } : { height, velocity: initial - gravity * dt };
}
