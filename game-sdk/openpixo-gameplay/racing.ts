/** Lane-assisted circuit. Distances are metres, times are seconds and speeds are m/s. */
export const defaultTrack = {
  radius: 24, halfWidth: 4, gateCount: 8, laps: 3,
  maxSpeed: 24, acceleration: 10, braking: 18, lateralSpeed: 6,
};

export type RaceTrack = typeof defaultTrack;
export type RaceInput = { throttle: number; steer: number };
type Pose = { x: number; z: number; heading: number };
type Replay = { frames: Pose[]; stride: number };
const HZ = 60;
const TURN = 2 * Math.PI;
const axis = (value: number) => Math.max(-1, Math.min(1, value));

/**
 * The start line is at (+radius, 0), facing -Z. Gate i sits at angle 2πi/gateCount
 * with x = r cos(angle), z = -r sin(angle). Positive steering moves outwards.
 * Lap and checkpoint counts are cumulative, including the finish gate.
 */
export function createRace(options: Partial<RaceTrack> = {}) {
  const track = Object.freeze({ ...defaultTrack, ...options });
  const { radius, halfWidth, gateCount, laps, maxSpeed, acceleration, braking, lateralSpeed } = track;
  if (!Object.values(track).every(n => Number.isFinite(n) && n > 0)
    || !Number.isSafeInteger(laps) || !Number.isSafeInteger(gateCount) || gateCount < 2
    || !Number.isSafeInteger(laps * gateCount) || radius <= halfWidth
    || maxSpeed / HZ >= TURN * (radius - halfWidth) / gateCount) {
    throw new RangeError('Use positive dimensions and whole lap and gate counts with at least one tick between gates');
  }
  let angle = 0, lane = 0, speed = 0, drift = 0;
  let lap = 0, checkpoints = 0, ticks = 0, lapTicks = 0, fraction = 0;
  let best: number | null = null, fastest: Replay | null = null;

  function pose(): Pose {
    return {
      x: (radius + lane) * Math.cos(angle), z: -(radius + lane) * Math.sin(angle),
      heading: -angle + Math.atan2(drift, speed),
    };
  }
  let recording: Replay = { frames: [pose()], stride: 1 };

  function tick(throttle: number, steer: number) {
    if (!ticks && throttle <= 0) return;
    ticks++;
    lapTicks++;
    const thrust = throttle > 0 ? acceleration * throttle : throttle < 0 ? braking * throttle : -acceleration * 0.35;
    speed = Math.max(0, Math.min(maxSpeed, speed + thrust / HZ));
    const target = steer * Math.min(lateralSpeed, speed * 0.65);
    drift += (target - drift) * 0.15;
    if (!speed) drift = 0;
    lane += drift / HZ;
    if (Math.abs(lane) >= halfWidth) {
      lane = Math.sign(lane) * halfWidth;
      drift = 0;
    }
    // The shoulder occupies the outer fifth of each lane.
    if (Math.abs(lane) > halfWidth * 0.8) speed = Math.min(speed, maxSpeed * 0.4);
    angle += speed / (radius + lane) / HZ;
    // Halve sampling frequency for long or idle laps to bound replay memory.
    if (recording.frames.length >= 4096) {
      recording.frames = recording.frames.filter((_, index) => index % 2 === 0);
      recording.stride *= 2;
    }
    if (lapTicks % recording.stride === 0) recording.frames.push(pose());
    const gate = checkpoints % gateCount + 1;
    if (angle < TURN * gate / gateCount) return;
    checkpoints++;
    if (gate !== gateCount) return;
    if (best === null || lapTicks / HZ < best) {
      best = lapTicks / HZ;
      fastest = recording;
    }
    lap++;
    lapTicks = 0;
    angle -= TURN;
    recording = { frames: [pose()], stride: 1 };
  }

  function step(dt: number, input: RaceInput) {
    if (!Number.isFinite(dt) || dt < 0 || dt > 60 || !Number.isFinite(input.throttle) || !Number.isFinite(input.steer)) {
      throw new RangeError('Expected a step of 0–60 seconds and finite controls');
    }
    fraction += dt * HZ;
    const count = Math.floor(fraction + 1e-9);
    fraction -= count;
    for (let i = 0; i < count && lap < laps; i++) tick(axis(input.throttle), axis(input.steer));
  }

  function state() {
    const ghost = fastest && lap < laps ? fastest.frames[Math.floor(lapTicks / fastest.stride)] : null;
    return { ...pose(), lap, checkpoints, speed, time: ticks / HZ, best, finished: lap === laps,
      ghost: ghost ? { ...ghost } : null };
  }
  return { track, step, state };
}
