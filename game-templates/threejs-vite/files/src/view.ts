import { OrthographicCamera, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';

type Camera = PerspectiveCamera | OrthographicCamera;
type View = 'first-person-3d' | 'third-person-3d' | 'top-down-3d' | 'isometric-3d' | 'hd-2d' | null;
type Viewport = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function parsePerspective(source: string): View {
  const view: unknown = JSON.parse(source.replace(/^\uFEFF/u, ''))?.perspective ?? null;
  switch (view) {
    case 'first-person-3d': case 'third-person-3d': case 'top-down-3d': case 'isometric-3d':
    case 'hd-2d': case null:
      return view;
    default: throw new Error('Unsupported perspective in openpixo-view.json');
  }
}

// World axes are Y up, X right and -Z forward. The default anchor is the origin.
export function createCamera(view: View): Camera {
  if (view === 'top-down-3d' || view === 'isometric-3d') {
    const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    if (view === 'top-down-3d') {
      camera.position.set(0, 12, 0);
      camera.up.set(0, 0, -1);
    } else {
      camera.position.set(8, 8, 8);
    }
    camera.lookAt(0, 0, 0);
    return camera;
  }
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  if (view === 'first-person-3d') {
    camera.position.set(0, 1.65, 0);
  } else if (view === 'third-person-3d') {
    camera.position.set(0, 3, 5);
    camera.lookAt(0, 1, 0);
  } else {
    camera.position.set(3, 2.4, 4.2);
    camera.lookAt(0, 0.5, 0);
  }
  return camera;
}

// Keep the vertical span constant on resize. Only the projection changes.
export function resizeCamera(camera: Camera, width: number, height: number): void {
  if (!(width > 0 && height > 0)) return;
  const aspect = width / height;
  if (camera instanceof PerspectiveCamera) camera.aspect = aspect;
  else {
    camera.right = camera.top * aspect;
    camera.left = -camera.right;
  }
  camera.updateProjectionMatrix();
}

/** Project a visible point to client pixels, including the canvas offset. */
export function projectToClient(camera: Camera, rect: Viewport, world: Vector3): Vector2 | null {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  camera.updateWorldMatrix(true, false);
  const p = world.clone().project(camera);
  if (!(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1)) return null;
  return new Vector2(rect.left + (p.x + 1) * rect.width / 2, rect.top + (1 - p.y) * rect.height / 2);
}

/** Pass clientX and clientY from the event, and the current canvas bounding rect in CSS pixels. */
export function pointerRay(camera: Camera, rect: Viewport, clientX: number, clientY: number): Raycaster | null {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const x = (clientX - rect.left) * 2 / rect.width - 1;
  const y = 1 - (clientY - rect.top) * 2 / rect.height;
  if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1)) return null;
  camera.updateWorldMatrix(true, false);
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2(x, y), camera);
  return raycaster;
}

const ground = new Plane(new Vector3(0, 1, 0), 0);

/** A ray aimed at the sky, horizon or beyond the clipping planes has no visible ground hit. */
export function groundAt(camera: Camera, rect: Viewport, clientX: number, clientY: number): Vector3 | null {
  const picker = pointerRay(camera, rect, clientX, clientY);
  const hit = picker?.ray.intersectPlane(ground, new Vector3());
  if (!hit) return null;
  const depth = -hit.clone().applyMatrix4(camera.matrixWorldInverse).z;
  return depth >= camera.near && depth <= camera.far ? hit : null;
}
