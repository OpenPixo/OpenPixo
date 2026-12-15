import type { createView, Point } from './view.js';

export interface ActionState extends Record<string, unknown> {
  rows: string[];
  player: Point;
  enemy: Point;
  exit: Point;
  enemyHp: number;
  enemyMaxHp: number;
  enemyPhase: string;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  cooldown: number;
  casts: number;
  power: number;
  room: number;
  level: number;
  meta: number;
  legacyPower: number;
  event: 'forge' | 'spring' | 'treasury' | null;
  canInvest: boolean;
  dodging: boolean;
  enraged: boolean;
  setActive: boolean;
  roguelike: boolean;
  phase: 'playing' | 'upgrade' | 'won' | 'defeated';
  next: string;
  drop: string | null;
  bag: string | null;
  gear: string | null;
}

// The simulation works in cells. Fit its rectangular grid into the existing view's basis.
export function roomView(view: ReturnType<typeof createView>, rows: string[]) {
  const center = { x: rows[0].length / 2, y: rows.length / 2 };
  const origin = view.project({ x: 0, y: 0 });
  const step = view.project({ x: 1, y: 0 }).x - origin.x;
  const iso = view.mode === 'isometric-2d';
  const span = rows.length + rows[0].length;
  const size = iso ? 960 / span : Math.min(1120 / rows[0].length, 480 / rows.length);
  const scale = size / step;
  const offset = view.project({ x: center.x * scale, y: center.y * scale });
  const left = 640 - offset.x, top = 340 - offset.y;
  return {
    size, iso,
    project({ x, y }: Point) {
      const pixel = view.project({ x: x * scale, y: y * scale });
      return { x: pixel.x + left, y: pixel.y + top };
    },
    unproject({ x, y }: Point) {
      const cell = view.unproject({ x: x - left, y: y - top });
      return { x: cell.x / scale, y: cell.y / scale };
    },
    direction(input: Point) {
      const vector = view.worldVector(input);
      const length = Math.hypot(vector.x, vector.y) || 1;
      return { x: vector.x / length, y: vector.y / length };
    },
  };
}

type Context = CanvasRenderingContext2D;
type View = ReturnType<typeof roomView>;
type Art = (key: string) => CanvasImageSource | undefined;

function polygon(ctx: Context, fill: string, points: number[]) {
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function oval(ctx: Context, x: number, y: number, w: number, h: number, color: string) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Cache the space and the tile faces. Dynamic sprites draw in foot order. */
export function paintRoom(view: View, rows: string[]) {
  const layer = document.createElement('canvas');
  layer.width = 1280;
  layer.height = 720;
  const ctx = layer.getContext('2d')!;
  const sky = ctx.createRadialGradient(630, 390, 50, 630, 390, 690);
  sky.addColorStop(0, '#253c4c');
  sky.addColorStop(1, '#0a111d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1280, 720);
  // Stable decoration independent of the simulation seed and frame rate.
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = i % 5 ? '#93d7ea40' : '#ffc78580';
    ctx.fillRect(i * 167 % 1280, (i * i * 13 + i * 73) % 720, 2, 2);
  }
  const { size, iso, project } = view;
  for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
    const { x, y } = project({ x: i + 0.5, y: j + 0.5 });
    const wall = rows[j][i] === '#';
    const height = wall ? 15 : 0;
    const tint = (i * 17 + j * 23 + i * j) % 4;
    const color = wall ? ['#54617c', '#4b5e78', '#495976', '#4c5b73'][tint] : ['#2e4357', '#34495b', '#354d61', '#304859'][tint];
    const a = size * (iso ? 1 : 0.5), b = size / 2;
    ctx.save();
    ctx.translate(x, y - height);
    const depth = height + 14;
    if (iso) {
      polygon(ctx, '#1d2a3f', [-a, 0, 0, b, 0, b + depth, -a, depth]);
      polygon(ctx, '#131e32', [0, b, a, 0, a, depth, 0, b + depth]);
      polygon(ctx, '#1d3046', [0, -b, a, 0, 0, b, -a, 0]);
      polygon(ctx, color, [0, -b + 1, a - 1, 0, 0, b - 1, -a + 1, 0]);
      if (wall) polygon(ctx, '#8493a9', [-a + 3, 0, 0, -b + 1, 0, -b + 3, -a + 6, 1]);
    } else {
      ctx.fillStyle = '#1b2a40';
      ctx.fillRect(-a, -b, 2 * a, 2 * b + depth);
      ctx.fillStyle = color;
      ctx.fillRect(-a + 1, -b + 1, 2 * a - 2, 2 * b - 2);
      if (wall) {
        ctx.fillStyle = '#8795ae';
        ctx.fillRect(-a + 2, -b + 2, 2 * a - 4, 2);
      }
    }
    if (wall && tint === 1) {
      polygon(ctx, '#88b4ce', [0, -4, 6, 0, 0, 4, -6, 0]);
    }
    ctx.restore();
  }
  return layer;
}

function sprite(ctx: Context, art: Art, key: 'hero' | 'enemy' | 'loot' | 'portal', point: Point, time: number) {
  ctx.save();
  ctx.translate(point.x, point.y);
  oval(ctx, 0, 0, 19, 7, '#11182a99');
  const image = art(key);
  const bob = Math.sin(time / 260) * 2;
  if (image) {
    ctx.drawImage(image, -27, -50, 54, 54);
  } else if (key === 'hero') {
    oval(ctx, 0, 0, 17, 5, '#44f2d9a0');
    ctx.translate(0, bob * 0.4);
    polygon(ctx, '#156471', [-8, -26, 9, -26, 18, -5, -17, 0]);
    polygon(ctx, '#31c7b6', [-8, -26, 9, -26, 6, -5, -14, -2]);
    polygon(ctx, '#b9ffe4', [-15, -26, 0, -48, 14, -31, 15, -22, 0, -17]);
    polygon(ctx, '#5be5c9', [-15, -26, 0, -48, -3, -26, 0, -17]);
    oval(ctx, 3, -28, 10, 7, '#122435');
    oval(ctx, 1, -28, 1.7, 2.5, '#f3fff2');
    oval(ctx, 8, -28, 1.7, 2.5, '#f3fff2');
    polygon(ctx, '#f9cd78', [-14, -23, 12, -22, 8, -17, -10, -18]);
  } else if (key === 'enemy') {
    ctx.translate(0, bob);
    polygon(ctx, '#6a2d58', [-20, -44, -1, -31, 20, -44, 15, -16, 0, -5, -15, -16]);
    polygon(ctx, '#f47488', [-18, -42, 0, -32, 16, -39, 9, -18, 0, -11, -11, -20]);
    polygon(ctx, '#ad415e', [0, -32, 16, -39, 9, -18, 0, -11]);
    oval(ctx, 0, -24, 8, 5, '#361530');
    oval(ctx, -1, -24, 3, 4, '#ffda8a');
  } else if (key === 'portal') {
    oval(ctx, 0, -18, 20, 30, '#c6a8ff');
    oval(ctx, 0, -18, 16, 26, '#342d59');
    oval(ctx, 0, -18, 12 + bob, 21, '#765ac1');
    polygon(ctx, '#f7ddff', [0, -29, 6, -19, 0, -9, -6, -19]);
  } else {
    ctx.translate(0, bob);
    polygon(ctx, '#fff4c7', [0, -35, 11, -19, 0, -5, -11, -19]);
    polygon(ctx, '#fba642', [0, -35, 11, -19, 0, -5]);
  }
  ctx.restore();
}

export function paintActors(ctx: Context, view: View, state: ActionState, art: Art, time: number, burst: number) {
  const hero = view.project(state.player), enemy = view.project(state.enemy);
  const actors: [Parameters<typeof sprite>[2], Point][] = [['portal', view.project(state.exit)], ['hero', hero]];
  if (state.enemyHp > 0) actors.push(['enemy', enemy]);
  else if (state.drop) actors.push(['loot', enemy]);
  if (state.enemyHp > 0 && state.enemyPhase === 'windup') {
    const radius = view.size * 1.25;
    oval(ctx, enemy.x, enemy.y, view.iso ? radius * Math.SQRT2 : radius, view.iso ? radius / Math.SQRT2 : radius, '#fa6f7455');
  }
  if (state.dodging) oval(ctx, hero.x, hero.y - 22, 31, 36, '#7cfde794');
  if (state.enraged) oval(ctx, enemy.x, enemy.y - 24, 31, 35, '#ff8f4d88');
  for (const [key, point] of actors.sort((a, b) => a[1].y - b[1].y)) sprite(ctx, art, key, point, time);
  if (state.enemyHp > 0) {
    ctx.fillStyle = '#351b36';
    ctx.fillRect(enemy.x - 20, enemy.y - 59, 40, 5);
    ctx.fillStyle = '#ff8893';
    ctx.fillRect(enemy.x - 20, enemy.y - 59, 40 * state.enemyHp / state.enemyMaxHp, 5);
  }
  if (burst > 0) {
    ctx.save();
    ctx.globalAlpha = burst;
    ctx.strokeStyle = '#afffec';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hero.x, hero.y - 21);
    ctx.lineTo(enemy.x, enemy.y - 21);
    ctx.stroke();
    ctx.restore();
  }
}
