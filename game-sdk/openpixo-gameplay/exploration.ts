/** XZ ground, +Y up. Heading zero faces -Z, positive heading turns right. */
export interface PointXZ { x: number; z: number }
export interface Obstacle extends PointXZ { width: number; depth: number }
export interface ExplorationMap {
  spawn: PointXZ;
  walls: readonly Obstacle[];
  key: PointXZ;
  door: Obstacle;
  exit: PointXZ;
  speed: number;
  reach: number;
}

/** Replace the layout independently of art, controls and camera mode. */
export const defaultMap: ExplorationMap = {
  spawn: { x: 0, z: 6 },
  walls: [
    { x: -6, z: 1, width: 0.5, depth: 19 },
    { x: 6, z: 1, width: 0.5, depth: 19 },
    { x: 0, z: -8.5, width: 12, depth: 0.5 },
    { x: 0, z: 10.5, width: 12, depth: 0.5 },
    { x: -3.5, z: -2, width: 5, depth: 0.6 },
    { x: 3.5, z: -2, width: 5, depth: 0.6 },
    { x: -3, z: 3, width: 1.3, depth: 1.3 },
    { x: 3, z: 3, width: 1.3, depth: 1.3 },
  ],
  key: { x: 0, z: 2 },
  door: { x: 0, z: -2, width: 2, depth: 0.6 },
  exit: { x: 0, z: -6.5 },
  speed: 4, reach: 1.75,
};

/** Sweep a segment against expanded wall footprints. The result is a fraction of its length. */
function clearance(from: PointXZ, to: PointXZ, blocks: readonly Obstacle[], margin: number): number {
  let nearest = 1;
  for (const wall of blocks) {
    let entry = 0, leave = nearest;
    for (const axis of ['x', 'z'] as const) {
      const extent = (axis === 'x' ? wall.width : wall.depth) / 2 + margin;
      const d = to[axis] - from[axis];
      const center = wall[axis] - from[axis];
      if (Math.abs(d) < 1e-9) {
        if (Math.abs(center) > extent) { leave = -1; break; }
      } else {
        const a = (center - extent) / d, b = (center + extent) / d;
        entry = Math.max(entry, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      }
    }
    if (leave >= entry) nearest = entry;
  }
  return nearest;
}

export interface ExplorationInput { forward: number; strafe: number; turn: number }
export type ExplorationEvent = 'key' | 'locked' | 'opened' | 'escaped';

export function createExploration(map: ExplorationMap = defaultMap) {
  if (!Number.isFinite(map.speed) || map.speed <= 0 || !Number.isFinite(map.reach) || map.reach <= 0) {
    throw new RangeError('Exploration speed and interaction reach must be positive');
  }
  const player = { ...map.spawn };
  const closed = [...map.walls, map.door];
  let heading = 0, distance = 0, interactions = 0;
  let hasKey = false, opened = false, escaped = false;
  const blocks = () => opened ? map.walls : closed;

  function step(seconds: number, input: ExplorationInput): void {
    if (escaped || !(seconds > 0) || ![seconds, input.forward, input.strafe, input.turn].every(Number.isFinite)) return;
    heading += input.turn * seconds;
    const dx = input.forward * Math.sin(heading) + input.strafe * Math.cos(heading);
    const dz = -input.forward * Math.cos(heading) + input.strafe * Math.sin(heading);
    const scale = seconds * map.speed / Math.max(1, Math.hypot(dx, dz));
    const start = { ...player };
    // Sweep each axis so diagonal input slides along obstacles even after a slow frame.
    for (const axis of ['x', 'z'] as const) {
      const delta = (axis === 'x' ? dx : dz) * scale;
      const to = { ...player, [axis]: player[axis] + delta };
      const fraction = clearance(player, to, blocks(), 0.32);
      player[axis] += delta * (fraction === 1 ? 1 : Math.max(0, fraction - 1e-6));
    }
    distance += Math.hypot(player.x - start.x, player.z - start.z);
  }

  function target(): 'key' | 'door' | 'exit' | null {
    if (escaped) return null;
    const near = (item: PointXZ, obstacles = blocks()) =>
      Math.hypot(player.x - item.x, player.z - item.z) <= map.reach && clearance(player, item, obstacles, 0) === 1;
    if (!hasKey && !opened && near(map.key)) return 'key';
    if (!opened && near(map.door, map.walls)) return 'door';
    if (opened && near(map.exit)) return 'exit';
    return null;
  }

  function interact(): ExplorationEvent | null {
    const item = target();
    if (!item) return null;
    if (item === 'door' && !hasKey) return 'locked';
    interactions++;
    if (item === 'key') { hasKey = true; return 'key'; }
    if (item === 'door') { hasKey = false; opened = true; return 'opened'; }
    escaped = true;
    return 'escaped';
  }

  function camera(behind: number): PointXZ {
    const d = Math.max(0, behind);
    const goal = { x: player.x - d * Math.sin(heading), z: player.z + d * Math.cos(heading) };
    const fraction = clearance(player, goal, blocks(), 0.2);
    return { x: player.x + (goal.x - player.x) * fraction, z: player.z + (goal.z - player.z) * fraction };
  }

  return { map, step, interact, camera, state: () => ({
    ...player, heading, distance, interactions, inventory: hasKey ? ['key'] : [],
    opened, escaped, target: target(),
  }) };
}
