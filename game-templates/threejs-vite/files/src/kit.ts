/// <reference types="vite/client" />
import * as THREE from 'three';
import { box, car, circuit, walker } from './kit-art';

type Point = { x: number; z: number };
type Wall = Point & { width: number; depth: number };
type Pose = Point & { heading: number };
type Camera = THREE.PerspectiveCamera | THREE.OrthographicCamera;
interface Exploration {
  map: { walls: readonly Wall[]; door: Wall; key: Point; exit: Point };
  step(dt: number, input: { forward: number; strafe: number; turn: number }): void;
  camera(behind: number): Point;
  interact(): 'key' | 'locked' | 'opened' | 'escaped' | null;
  state(): Pose & { distance: number; interactions: number; inventory: string[]; opened: boolean; escaped: boolean; target: string | null };
}
interface Race {
  track: { radius: number; halfWidth: number; gateCount: number; laps: number };
  step(dt: number, input: { throttle: number; steer: number }): void;
  state(): Pose & { ghost: Pose | null; lap: number; speed: number; time: number; best: number | null; checkpoints: number; finished: boolean };
}
interface Module { createRace?: () => Race; createExploration?: () => Exploration }
declare global { interface Window { openpixoState?: () => Record<string, unknown> } }

// Only the selected SDK files are installed. The unconfigured starter has none.
const kits = import.meta.glob<Module>('./openpixo/{exploration,racing}.ts', { eager: true });

function controls(canvas: HTMLCanvasElement, interact: () => void, restart: () => void) {
  const keys = new Set<string>();
  let drag = 0, sound: AudioContext | undefined;
  const unlock = () => {
    if (typeof AudioContext === 'undefined') return;
    sound ??= new AudioContext();
    if (sound.state === 'suspended') void sound.resume();
  };
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    unlock();
    keys.add(e.code);
    if (e.code === 'KeyE') interact();
    if (e.code === 'KeyR') restart();
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); drag = 0; });
  canvas.addEventListener('pointerdown', e => { unlock(); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (canvas.hasPointerCapture(e.pointerId)) drag += e.movementX * 0.005; });
  function chime(frequency: number, listener: Pose, source: Point) {
    if (!sound) return;
    const dx = source.x - listener.x, dz = source.z - listener.z, d = Math.hypot(dx, dz);
    const oscillator = sound.createOscillator(), gain = sound.createGain(), pan = sound.createStereoPanner();
    oscillator.frequency.value = frequency;
    pan.pan.value = (dx * Math.cos(listener.heading) + dz * Math.sin(listener.heading)) / Math.max(1, d);
    gain.gain.value = 0.18 / (1 + d * 0.5);
    gain.gain.exponentialRampToValueAtTime(0.0001, sound.currentTime + 0.6);
    oscillator.connect(gain).connect(pan).connect(sound.destination);
    oscillator.start();
    oscillator.stop(sound.currentTime + 0.65);
  }
  return { chime, read() {
    const held = (...codes: string[]) => Number(codes.some(code => keys.has(code)));
    const turn = drag;
    drag = 0;
    return { forward: held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'), strafe: held('KeyD') - held('KeyA'),
      arrows: held('ArrowRight') - held('ArrowLeft'), turn };
  } };
}

function hud() {
  const layer = document.createElement('canvas');
  layer.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
  document.body.appendChild(layer);
  const ctx = layer.getContext('2d')!;
  let previous = '';
  return (status: string, hint: string) => {
    const stamp = [status, hint, innerWidth, innerHeight].join('|');
    if (stamp === previous) return;
    previous = stamp;
    const dpr = Math.min(2, devicePixelRatio);
    if (layer.width !== Math.round(innerWidth * dpr) || layer.height !== Math.round(innerHeight * dpr)) {
      layer.width = Math.round(innerWidth * dpr);
      layer.height = Math.round(innerHeight * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.font = '600 20px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const [message, top] of [[status, 18], [hint, innerHeight - 66]] as const) {
      const width = Math.min(innerWidth - 36, ctx.measureText(message).width + 40);
      ctx.fillStyle = 'rgba(10,23,40,0.9)';
      ctx.beginPath();
      ctx.roundRect(18, top, width, 48, 10);
      ctx.fill();
      ctx.fillStyle = top === 18 ? '#ffd983' : '#f2f4fc';
      ctx.fillText(message, 38, top + 24, Math.max(1, width - 40));
    }
  };
}

function follow(camera: Camera, pose: Pose, first: boolean, eye: Point, height: number, targetHeight: number) {
  const { x, z, heading } = pose;
  if (camera instanceof THREE.OrthographicCamera) {
    const overhead = camera.up.y === 0;
    camera.position.set(x + (overhead ? 0 : 12), 12, z + (overhead ? 0 : 12));
    camera.lookAt(x, 0, z);
  } else {
    camera.position.set(eye.x, height, eye.z);
    const ahead = first ? 4 : 1;
    camera.lookAt(x + Math.sin(heading) * ahead, targetHeight, z - Math.cos(heading) * ahead);
  }
}

function exploration(scene: THREE.Scene, camera: Camera, canvas: HTMLCanvasElement, first: boolean, create: () => Exploration) {
  let game = create();
  const { map } = game;
  scene.background = new THREE.Color(0x152034);
  scene.fog = new THREE.FogExp2(0x152034, 0.08);
  box(scene, 0x385568, 0, -0.1, 0, 42, 0.2, 42);
  const seams = new THREE.GridHelper(40, 40, 0x49647e, 0x49647e);
  seams.position.y = 0.003;
  scene.add(seams);
  for (const wall of map.walls) {
    box(scene, 0x28394e, wall.x, 1.75, wall.z, wall.width, 3.5, wall.depth);
    box(scene, 0x55728d, wall.x, 0.16, wall.z, wall.width + 0.06, 0.32, wall.depth + 0.06);
  }
  const door = box(scene, 0xbb603b, map.door.x, 1.55, map.door.z, map.door.width, 3.1, map.door.depth);
  for (const sign of [-1, 1]) {
    const strip = box(scene, 0x81999a, map.door.x + sign * (map.door.width / 2 + 0.14), 1.55, map.door.z,
      0.08, 3.1, map.door.depth + 0.08);
    strip.material.emissive.setHex(0x407176);
  }
  const key = new THREE.Group();
  const brass = new THREE.MeshBasicMaterial({ color: 0xffca45 });
  const head = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.055, 6, 10), brass);
  head.position.y = 0.2;
  key.add(head);
  for (const [x, y, width, height] of [[0, -0.2, 0.09, 0.42], [0.07, -0.36, 0.18, 0.08], [0.07, -0.2, 0.18, 0.06]] as const) {
    const part = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.09), brass);
    part.position.set(x, y, 0);
    key.add(part);
  }
  key.rotation.z = -0.55;
  key.position.set(map.key.x, 1, map.key.z);
  const exit = box(scene, 0x29ceb8, map.exit.x, 1.4, map.exit.z, 1.8, 2.8, 0.22);
  const glow = new THREE.PointLight(0xffbf42, 8, 5);
  glow.position.set(map.key.x, 1.45, map.key.z);
  const actor = walker();
  scene.add(actor.body, key, glow);
  const draw = hud();
  let clock = 0, warning = 0;
  const input = controls(canvas, () => {
    const event = game.interact();
    if (event === 'locked') warning = 1.3;
    if (event) input.chime({ key: 784, opened: 440, locked: 90, escaped: 1046 }[event],
      game.state(), event === 'key' ? map.key : event === 'escaped' ? map.exit : map.door);
  }, () => { game = create(); warning = clock = 0; });
  window.openpixoState = () => game.state();
  return (dt: number) => {
    const { forward, strafe, arrows, turn } = input.read();
    const before = game.state();
    game.step(dt, { forward, strafe, turn: arrows * 2.3 + (dt ? turn / dt : 0) });
    const state = game.state();
    clock += dt;
    warning -= dt;
    const swing = state.distance > before.distance ? Math.sin(state.distance * 3.25) : 0;
    actor.body.position.set(state.x, 0, state.z);
    actor.body.rotation.y = -state.heading;
    actor.walk(swing);
    const eye = game.camera(first ? 0 : 4);
    const close = Math.hypot(eye.x - state.x, eye.z - state.z) < 1.3;
    actor.body.visible = !close;
    follow(camera, state, close, eye, close ? 1.6 + swing * 0.025 : 2.55, close ? 1.2 : 1.05);
    key.visible = glow.visible = !state.inventory.length && !state.opened;
    key.rotation.y = Math.sin(clock * 1.8) * 0.62;
    key.position.y = 1 + Math.sin(clock * 2.6) * 0.09;
    door.visible = !state.opened;
    exit.material.emissive.setHex(state.opened ? 0x34bea4 : 0x072325);
    const objective = state.escaped ? 'Exit reached' : state.opened ? 'Reach the teal exit' :
      state.inventory.length ? 'Key acquired  /  Unlock the door' : 'Find the amber key';
    const action = warning > 0 ? 'Door locked' : state.target ? 'E  ·  ' + ({
      key: 'Take key', door: 'Open door', exit: 'Leave',
    } as Record<string, string>)[state.target] : null;
    draw(objective, state.escaped ? 'R  ·  Restart' : action ?? 'WASD  Move    ← →  Turn    E  Use    R  Reset');
  };
}

function racing(scene: THREE.Scene, camera: Camera, canvas: HTMLCanvasElement, first: boolean, create: () => Race) {
  let race = create();
  const { radius, halfWidth, gateCount, laps } = race.track;
  circuit(scene, radius, halfWidth, gateCount);
  const player = car(false), ghost = car(true);
  scene.add(player, ghost);
  if (camera instanceof THREE.OrthographicCamera) { camera.zoom = 0.35; camera.updateProjectionMatrix(); }
  const draw = hud();
  const controlsForRace = controls(canvas, () => {}, () => { race = create(); });
  window.openpixoState = () => race.state();
  const place = (vehicle: THREE.Group, pose: Pose) => {
    vehicle.position.set(pose.x, 0, pose.z);
    vehicle.rotation.y = -pose.heading;
  };
  return (dt: number) => {
    const { forward, strafe, arrows } = controlsForRace.read();
    race.step(dt, { throttle: forward, steer: strafe + arrows });
    const state = race.state();
    player.visible = !first;
    place(player, state);
    ghost.visible = !!state.ghost;
    if (state.ghost) place(ghost, state.ghost);
    const eye = first ? state : { x: state.x - Math.sin(state.heading) * 6.5, z: state.z + Math.cos(state.heading) * 6.5 };
    follow(camera, state, first, eye, first ? 1.3 : 3.6, first ? 1.05 : 0.8);
    const lap = Math.min(state.lap + 1, laps);
    const timer = state.time.toFixed(1) + 's';
    draw(state.finished ? 'Finish  ·  ' + timer + '  /  Best lap  ' + state.best?.toFixed(2) + 's'
      : 'Lap ' + lap + '/' + laps + '   ·   ' + Math.round(state.speed * 3.6) + ' km/h   ·   ' + timer,
      state.finished ? 'R  ·  Race again' : 'W  Accelerate    S  Brake    A D  Steer    R  Reset');
  };
}

export function mountKit(scene: THREE.Scene, camera: Camera, canvas: HTMLCanvasElement, modules: string[], first: boolean) {
  if (modules.includes('racing')) {
    const create = kits['./openpixo/racing.ts']?.createRace;
    if (!create) throw new Error('Missing src/openpixo/racing.ts');
    return racing(scene, camera, canvas, first, create);
  }
  if (modules.includes('exploration')) {
    const create = kits['./openpixo/exploration.ts']?.createExploration;
    if (!create) throw new Error('Missing src/openpixo/exploration.ts');
    return exploration(scene, camera, canvas, first, create);
  }
  return null;
}
