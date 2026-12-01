import * as THREE from 'three';
import { tuning } from './tuning';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#182230');
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
camera.position.set(3, 2.4, 4.2);
camera.lookAt(0, 0.5, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const grid = new THREE.GridHelper(12, 12, 0x334155, 0x1e293b);
scene.add(grid);

const cube = new THREE.Mesh(
  new THREE.BoxGeometry(),
  new THREE.MeshStandardMaterial({ color: '#6ee7b7', roughness: 0.35 }),
);
cube.position.y = 0.5;
scene.add(cube);
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const light = new THREE.DirectionalLight(0xffffff, 3);
light.position.set(3, 5, 4);
scene.add(light);

function resize(): void {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

let lastTime = 0;
renderer.setAnimationLoop((time: number) => {
  const dt = lastTime > 0 ? Math.min((time - lastTime) / 1000, 0.05) : 0;
  lastTime = time;
  cube.rotation.x += dt * tuning.rotationSpeed * 0.5;
  cube.rotation.y += dt * tuning.rotationSpeed;
  renderer.render(scene, camera);
});
