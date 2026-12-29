import { partsOf, shrink, type Window } from './raster.js';

/**
 * What of a painting is paint and what is the flat background it was painted on.
 *
 * On a strongly coloured background (#ff00ff, #00ff00) the colour alone tells: whatever has it is background,
 * also inside a piece, and an edge pixel that has some of it is a mix, which is taken apart here. On a dull one
 * (the default #212e3b) dark paint looks the same as the background, so only the difference is told and the
 * cutter keeps everything inside a piece's outline.
 */
export interface Backdrop {
  strong: boolean;
  /** 1 where there is paint, a mixed edge included. */
  painted: Uint8Array;
  /** How solid the paint is, 0 to 255: below 255 only where a strong background is mixed into it. */
  alpha: Uint8Array;
  /** The painting (RGBA), without the background in its edges. */
  rgba: Buffer;
  /** 1 where a larger patch of paint has a strong background's colour: a shadow painted on it, a gem. */
  left: Uint8Array;
  /** 1 where a dull background shows as it was painted. Dark paint comes near its colour, but seldom this near. */
  plain: Uint8Array;
}

/** On a dull background a pixel is painting where its colour differs by more than this (sum over RGB). */
const DIFFERS = 30;
const PLAIN = 10;
/** A background is strong when its bright channels lie this far above its dark ones (#ff00ff: 255). */
const STRONG = 120;
/** From this share of background on, a pixel is background; up to the smaller one it has none worth taking out. */
const BACKGROUND = 0.88;
const CLEAN = 0.05;
/** How far a painting's soft edge reaches into it, in its own pixels. */
const EDGE = 3;
/** Paint left with the background's hue: this much of it, and this far from grey. */
const LEFT_SHARE = 0.2;
const LEFT_HUE = 0.5;
/** A patch of the background's hue no wider than twice this, in the painting's own pixels, is a gap too narrow to show it purely. */
const NARROW = 2;

/** `scale` is how much the painting was enlarged to the layout's size, which widens its edges. */
export function readBackdrop(paint: Buffer, width: number, height: number, background: readonly [number, number, number], scale = 1): Backdrop {
  const n = width * height, painted = new Uint8Array(n), alpha = new Uint8Array(n), left = new Uint8Array(n), plain = new Uint8Array(n);
  const order = [0, 1, 2].sort((a, b) => background[b]! - background[a]!);
  const upper = background[order[0]!]! - background[order[1]!]!, lower = background[order[1]!]! - background[order[2]!]!;
  const strong = Math.max(upper, lower) >= STRONG;
  if (!strong) {
    for (let i = 0; i < n; i++) {
      const away = Math.abs(paint[i * 4]! - background[0]) + Math.abs(paint[i * 4 + 1]! - background[1]) + Math.abs(paint[i * 4 + 2]! - background[2]);
      if (paint[i * 4 + 3]! >= 128 && away > DIFFERS) { painted[i] = 1; alpha[i] = 255; }
      if (away <= PLAIN) plain[i] = 1;
    }
    return { strong, painted, alpha, rgba: paint, left, plain };
  }

  // The bright and the dark channels of the background. How far the first lie above the second says how much of it is in a pixel.
  const bright = order.slice(0, upper >= lower ? 1 : 2), dark = order.slice(bright.length);
  const least = (i: number) => bright.reduce((v, c) => Math.min(v, paint[i * 4 + c]!), 255);
  const above = (i: number) => least(i) - dark.reduce((v, c) => Math.max(v, paint[i * 4 + c]!), 0);
  const back = measured(paint, n, background, i => above(i) >= 0.8 * Math.max(upper, lower));
  const full = Math.min(...bright.map(c => back[c]!)) - Math.max(...dark.map(c => back[c]!));
  const share = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    share[i] = above(i) / full;
    if (paint[i * 4 + 3]! >= 128 && share[i]! < BACKGROUND) { painted[i] = 1; alpha[i] = 255; }
  }

  // Edges: from the background into the paint, while the share of background falls.
  const around = (i: number, visit: (j: number) => void) => {
    const x = i % width, y = (i - x) / width;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) if (yy !== y || xx !== x) visit(yy * width + xx);
  };
  const reach = Math.ceil(EDGE * Math.max(1, scale)), mixed = new Uint8Array(n);
  const edge: number[] = [];
  const take = (i: number, next: number[]) => { if (painted[i] && !mixed[i] && share[i]! > CLEAN) { mixed[i] = 1; next.push(i); edge.push(i); } };
  const spread = (ring: number[]) => {
    for (let step = 1; step < reach && ring.length; step++) {
      const next: number[] = [];
      for (const i of ring) around(i, j => { if (share[j]! <= share[i]! + 0.02) take(j, next); });
      ring = next;
    }
  };
  const beside: number[] = [], narrow: number[] = [];
  for (let i = 0; i < n; i++) if (!painted[i]) around(i, j => take(j, beside));
  spread(beside);
  for (let i = 0; i < n; i++) if (painted[i] && !mixed[i] && share[i]! >= LEFT_SHARE && above(i) >= LEFT_HUE * least(i)) left[i] = 1;
  const wide = shrink(left, width, height, Math.ceil(NARROW * Math.max(1, scale)));
  for (const part of partsOf(left, width)) if (!part.some(i => wide[i])) for (const i of part) { left[i] = 0; take(i, narrow); }
  spread(narrow);

  const rgba = Buffer.from(paint);
  for (const i of edge) {
    // The paint's own share, from the clean paint beside it: violet paint has some of #ff00ff itself, and a leaf less
    // than none. Where some of that paint has none, such as a black outline, the edge is taken to have none either.
    const x = i % width, y = (i - x) / width, far = reach + 1;
    let lowest = Infinity, sum = 0, clean = 0;
    for (let yy = Math.max(0, y - far); yy <= Math.min(height - 1, y + far); yy++) for (let xx = Math.max(0, x - far); xx <= Math.min(width - 1, x + far); xx++) {
      const j = yy * width + xx;
      if (painted[j] && !mixed[j]) { lowest = Math.min(lowest, share[j]!); sum += share[j]!; clean++; }
    }
    const own = clean ? Math.min(Math.max(0, lowest), sum / clean) : 0;
    const mix = Math.min(BACKGROUND, Math.max(0, (share[i]! - own) / (1 - own)));
    alpha[i] = Math.round(255 * (1 - mix));
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.min(255, Math.max(0, Math.round((paint[i * 4 + c]! - mix * back[c]!) / (1 - mix))));
  }
  return { strong, painted, alpha, rgba, left, plain };
}

/** The background as it was really painted: the middle value of each channel over the pixels that have its colour. */
function measured(paint: Buffer, n: number, background: readonly [number, number, number], is: (i: number) => boolean): [number, number, number] {
  const counts = [0, 1, 2].map(() => new Uint32Array(256));
  let found = 0;
  for (let i = 0; i < n; i++) if (is(i)) { found++; for (let c = 0; c < 3; c++) counts[c]![paint[i * 4 + c]!]!++; }
  if (found < n / 100) return [...background];
  return counts.map(count => { let seen = 0, v = 0; while ((seen += count[v]!) * 2 < found) v++; return v; }) as [number, number, number];
}

/** Below this a pixel shows too little of the paint to know its colour. */
const FAINT = 90;
/** How far the paint's colour is carried past its edge, for games that scale or filter the picture. */
const BLEED = 4;

/**
 * The pixels of a sprite: the paint with its alpha, and the paint's own colour carried on into the see-through
 * pixels around it, where the background was. Further out they are empty.
 */
export function spritePixels(rgba: Buffer, canvasWidth: number, w: Window, box: Window, alpha: Uint8Array, paint: Uint8Array): Buffer {
  const { width, height } = box, out = Buffer.alloc(width * height * 4), known = new Uint8Array(width * height);
  const at = (i: number) => (box.top + Math.floor(i / width)) * w.width + box.left + i % width;
  for (let i = 0; i < known.length; i++) {
    const j = at(i), from = ((w.top + box.top + Math.floor(i / width)) * canvasWidth + w.left + box.left + i % width) * 4;
    out[i * 4 + 3] = alpha[j]!;
    if (!paint[j]) continue;
    rgba.copy(out, i * 4, from, from + 3);
    if (alpha[j]! >= FAINT) known[i] = 1;
  }
  for (let step = 0; step < BLEED; step++) {
    const next: number[] = [];
    for (let i = 0; i < known.length; i++) {
      if (known[i]) continue;
      const x = i % width, y = (i - x) / width, sum = [0, 0, 0];
      let beside = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) {
        const j = yy * width + xx;
        if (known[j] === 1) { beside++; for (let c = 0; c < 3; c++) sum[c]! += out[j * 4 + c]!; }
      }
      if (beside) { for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(sum[c]! / beside); next.push(i); }
    }
    for (const i of next) known[i] = 1;
  }
  return out;
}
