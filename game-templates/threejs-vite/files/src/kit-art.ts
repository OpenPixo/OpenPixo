import * as THREE from 'three';

// Keep the origin on the ground and local forward along -Z when replacing meshes.
export function box(parent: THREE.Object3D, color: number, x: number, y: number, z: number,
  width: number, height: number, depth: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function shadow(parent: THREE.Object3D, width: number, length: number) {
  const blob = new THREE.Mesh(new THREE.CircleGeometry(1, 24),
    new THREE.MeshBasicMaterial({ color: 0x15152a, opacity: 0.4, transparent: true, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.02;
  blob.scale.set(width, length, 1);
  parent.add(blob);
}

export function walker() {
  const body = new THREE.Group();
  shadow(body, 0.43, 0.36);
  const jacket = box(body, 0xff7640, 0, 0.97, 0, 0.58, 0.69, 0.42);
  box(body, 0xf3e2bd, 0, 1.49, 0, 0.48, 0.44, 0.43);
  box(body, 0x152441, 0, 1.49, -0.19, 0.49, 0.21, 0.1);
  box(jacket, 0x233658, 0, 0, 0.24, 0.37, 0.47, 0.17);
  const legs = [-1, 1].map(sign => {
    const leg = new THREE.Group();
    leg.position.set(0.16 * sign, 0.65, 0);
    box(leg, 0x13243b, 0, -0.31, 0, 0.2, 0.6, 0.25);
    const arm = new THREE.Group();
    arm.position.set(0.36 * sign, 1.22, 0);
    box(arm, 0xe25c3d, 0, -0.26, 0, 0.17, 0.53, 0.26);
    body.add(leg, arm);
    return { leg, arm, sign };
  });
  return { body, walk(phase: number) {
    for (const { leg, arm, sign } of legs) {
      leg.rotation.x = sign * phase * 0.54;
      arm.rotation.x = -sign * phase * 0.42;
    }
  } };
}

export function car(ghost: boolean) {
  const chassis = new THREE.Group();
  if (!ghost) shadow(chassis, 1, 1.8);
  box(chassis, 0xf25637, 0, 0.5, 0, 1.55, 0.54, 3.15);
  box(chassis, 0x244669, 0, 0.92, 0.14, 1.29, 0.46, 1.45);
  box(chassis, 0xffc04d, 0, 1.17, 0.14, 1.35, 0.08, 1.38);
  box(chassis, 0x152441, 0, 0.34, 1.56, 1.46, 0.14, 0.12);
  box(chassis, 0x19223a, 0, 0.9, 1.32, 1.66, 0.07, 0.25);
  for (const x of [-0.69, 0.69]) {
    box(chassis, 0x19223a, x * 0.72, 0.82, 1.32, 0.06, 0.2, 0.14);
    for (const z of [-0.94, 0.94]) box(chassis, 0x19223a, x, 0.33, z, 0.3, 0.65, 0.7);
    box(chassis, 0xffd887, x * 0.7, 0.62, 1.59, 0.4, 0.14, 0.06);
  }
  if (ghost) chassis.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    part.material.color.setHex(0x5cecff);
    part.material.transparent = true;
    part.material.opacity = 0.32;
    part.material.depthWrite = false;
  });
  return chassis;
}

export function circuit(scene: THREE.Scene, radius: number, halfWidth: number, gates: number) {
  scene.background = new THREE.Color(0x92cee1);
  scene.fog = new THREE.Fog(0xc4e3e9, 35, 86);
  box(scene, 0x6da67c, 0, -0.14, 0, 140, 0.24, 140);
  function ring(inner: number, outer: number, color: number) {
    const road = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 160), new THREE.MeshStandardMaterial({ color }));
    road.rotation.x = -Math.PI / 2;
    scene.add(road);
  }
  ring(radius - halfWidth, radius + halfWidth, 0x425063);
  for (const edge of [radius - halfWidth - 0.24, radius + halfWidth]) ring(edge, edge + 0.24, 0xffdf98);
  for (let i = 0; i < 48; i++) {
    const a = i * Math.PI / 24;
    const marker = box(scene, 0xe6f4f6, radius * Math.cos(a), 0.005, -radius * Math.sin(a), 0.12, 0.01, 1.28);
    marker.rotation.y = a;
    const r = radius + halfWidth + 5 + 3 * Math.sin(i * 7);
    const hill = new THREE.Mesh(new THREE.ConeGeometry(1.6, 3 + i % 4, 6), new THREE.MeshStandardMaterial({ color: 0x237465 }));
    hill.position.set(r * Math.cos(a), 1.5, -r * Math.sin(a));
    scene.add(hill);
  }
  for (let i = 0; i < gates; i++) {
    const group = new THREE.Group();
    group.rotation.y = i * Math.PI * 2 / gates;
    const color = i === 0 ? 0xff5639 : 0xffb73f;
    for (const side of [-1, 1]) box(group, 0x24324b, radius + side * (halfWidth + 0.2), 2, 0, 0.32, 4, 0.32);
    box(group, color, radius, 4, 0, halfWidth * 2 + 1, 0.5, 0.46);
    if (i === 0) {
      for (let k = -5; k < 5; k++) {
        for (let row = 0; row < 2; row++) {
          box(group, (k + row) % 2 === 0 ? 0xf5f2eb : 0x19223a,
            radius + (k + 0.5) * halfWidth / 5, 4 + row * 0.22 - 0.11, 0.238, halfWidth / 5, 0.22, 0.025);
        }
      }
    }
    scene.add(group);
  }
}
