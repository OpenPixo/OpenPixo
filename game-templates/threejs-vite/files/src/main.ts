import * as THREE from 'three';
import { tuning } from './tuning';
import rawView from './openpixo-view.json?raw';
import { createCamera, groundAt, parsePerspective, resizeCamera } from './view';
import { mountKit } from './kit';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#182230');
const view = parsePerspective(rawView);
const camera = createCamera(view);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const modules: string[] = JSON.parse(rawView.replace(/^\uFEFF/u, '')).modules ?? [];
const kit = mountKit(scene, camera, renderer.domElement, modules, view === 'first-person-3d' || (!view && modules.includes('exploration')));

function basicScene() {
  const grid = new THREE.GridHelper(12, 12, 0x334155, 0x1e293b);
  scene.add(grid);

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({ color: '#6ee7b7', roughness: 0.35 }),
  );
  cube.position.y = 0.5;
  if (view === 'first-person-3d') cube.position.z = -4;
  scene.add(cube);
  return (dt: number) => {
    cube.rotation.x += dt * tuning.rotationSpeed * 0.5;
    cube.rotation.y += dt * tuning.rotationSpeed;
  };
}
const update = kit ?? basicScene();
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const light = new THREE.DirectionalLight(0xffffff, 3);
light.position.set(3, 5, 4);
scene.add(light);

function resize(): void {
  resizeCamera(camera, window.innerWidth, window.innerHeight);
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

// A small debug marker demonstrates picking. Game code can consume the same world hit.
if (!kit && view && view !== 'hd-2d') {
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(0.13, 0.18, 32),
    new THREE.MeshBasicMaterial({ color: '#ffcd72' }),
  );
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  scene.add(marker);
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', event => {
    const hit = groundAt(camera, canvas.getBoundingClientRect(), event.clientX, event.clientY);
    marker.visible = !!hit;
    if (hit) marker.position.set(hit.x, 0.01, hit.z);
  });
}

let lastTime = 0;
renderer.setAnimationLoop((time: number) => {
  const dt = lastTime > 0 ? Math.min((time - lastTime) / 1000, 0.05) : 0;
  lastTime = time;
  update(dt);
  renderer.render(scene, camera);
});
