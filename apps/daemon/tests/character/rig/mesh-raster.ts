/** Test helper: which pixels of a box a triangle mesh covers (pixel centres inside a triangle). */
export function rasterizeMesh(verts: ArrayLike<number>, tris: ArrayLike<number>, box: [number, number, number, number]): Uint8Array {
  const [bx, by, bw, bh] = box;
  const out = new Uint8Array(bw * bh);
  for (let t = 0; t < tris.length; t += 3) {
    const ia = tris[t]!;
    const ib = tris[t + 1]!;
    const ic = tris[t + 2]!;
    const ax = verts[2 * ia]! - bx;
    const ay = verts[2 * ia + 1]! - by;
    const bxv = verts[2 * ib]! - bx;
    const byv = verts[2 * ib + 1]! - by;
    const cx = verts[2 * ic]! - bx;
    const cy = verts[2 * ic + 1]! - by;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bxv, cx)));
    const x1 = Math.min(bw - 1, Math.ceil(Math.max(ax, bxv, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, byv, cy)));
    const y1 = Math.min(bh - 1, Math.ceil(Math.max(ay, byv, cy)));
    const area = (bxv - ax) * (cy - ay) - (byv - ay) * (cx - ax);
    if (area === 0) continue;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const w0 = ((bxv - x) * (cy - y) - (byv - y) * (cx - x)) / area;
        const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) out[y * bw + x] = 1;
      }
    }
  }
  return out;
}

export function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    inter += a[i]! & b[i]!;
    union += a[i]! | b[i]!;
  }
  return union ? inter / union : 1;
}
