// SPDX-License-Identifier: Apache-2.0
/** The backdrop in a window of any shape: fitted, continued past the picture's edges, and shaken. */
import type Phaser from 'phaser';
import type { Picture } from './picture.js';
import { clamp } from './geometry.js';
import { frameOf, WHOLE, type Image, type Part } from './types.js';

const { sin, abs, min, max, ceil, round, log } = Math;
type Context = CanvasRenderingContext2D;

function blank(width: number, height: number): Context {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}
function ramp(ctx: Context, from: number, to: number, first: string, last: string): CanvasGradient {
  const gradient = ctx.createLinearGradient(0, from, 0, to);
  gradient.addColorStop(0, first);
  gradient.addColorStop(1, last);
  return gradient;
}

export class Stage {
  readonly backdrop: Image;
  private readonly picture: Picture;
  private shakeStart = -1;
  private shakeDuration = 0;
  private shakeSize = 0;

  constructor(picture: Picture) {
    this.picture = picture;
    this.backdrop = picture.scene.add.image(0, 0, picture.key + ':back', WHOLE).setOrigin(0).setDepth(-2);
  }

  /** Fit the whole picture into the window. One padded backing avoids cracks at fractional zoom. */
  resize(): void {
    const { scene, key, data } = this.picture, { width: w, height: h } = data;
    const { width, height } = scene.scale.gameSize, tex = scene.textures;
    if (!width || !height) return;
    const zoom = min(width / w, height / h);
    scene.cameras.main.setSize(width, height).setZoom(zoom);
    const padX = ceil((width / zoom * 1.12 - w) / 2), padY = ceil((height / zoom * 1.12 - h) / 2);
    const fullW = w + padX * 2, fullH = h + padY * 2, shrink = min(1, 4096 / max(fullW, fullH));
    const canvasW = ceil(fullW * shrink), canvasH = ceil(fullH * shrink), name = key + ':margins';
    const canvas = tex.exists(name) ? tex.get(name) as Phaser.Textures.CanvasTexture : tex.createCanvas(name, canvasW, canvasH)!;
    canvas.setSize(canvasW, canvasH);
    const ctx = canvas.context;
    ctx.save();
    ctx.scale(canvasW / fullW, canvasH / fullH);
    ctx.translate(padX, padY);
    const [top, bottom] = this.row(ctx, padX);
    ctx.restore();
    const line = (y: number) => clamp(round((y + padY) * canvasH / fullH), 0, canvasH), from = line(top), to = line(bottom);
    if (from > 0) this.soften(ctx, from, to, -1);
    if (to < canvasH) this.soften(ctx, from, to, 1);
    canvas.refresh();
    this.backdrop.setTexture(name, WHOLE).setPosition(-padX, -padY).setDisplaySize(fullW, fullH);
    // A dock across the whole picture is a dock across the whole window.
    for (const p of data.parts) {
      if (p.does === 'panel' && p.w > w * 0.97) this.picture.image(p.id).setScale(max(1, (width / zoom + 4) / p.w), 1);
    }
  }

  private source(name: string): CanvasImageSource {
    return this.picture.scene.textures.get(this.picture.key + name).getSourceImage() as CanvasImageSource;
  }

  // The stage with whatever is painted around it, mirrored to both sides. Returns where it ends above and below.
  private row(ctx: Context, padX: number): [top: number, bottom: number] {
    const { width: w, height: h, parts, beyond } = this.picture.data;
    // The wide picture already holds the stage, blended into what lies around it.
    const image = this.source(beyond ? ':beyond' : ':back'), own = beyond ?? { x: 0, y: 0, w, h };
    for (let col = -ceil(max(0, padX + own.x) / own.w); col <= ceil(max(0, padX + w - own.x - own.w) / own.w); col++) {
      ctx.save();
      ctx.translate(own.x + (col + abs(col % 2)) * own.w, own.y);
      ctx.scale(col % 2 ? -1 : 1, 1);
      ctx.drawImage(image, 0, 0, own.w, own.h);
      ctx.restore();
    }
    // A part the cutter has drawn on past the edge needs nothing more. Of the others only clipped scenery goes on: HUD, characters and light never get duplicated.
    const clipped = parts.filter(p => ['scenery', 'light'].includes(p.does ?? '') && (abs(p.x) <= 1 || abs(p.x + p.w - w) <= 1)).sort((a, b) => a.z - b.z);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side < 0 ? 0 : 2 * w, 0);
      ctx.scale(-1, 1);
      for (const p of clipped) this.fade(ctx, p, side);
      ctx.restore();
    }
    return [own.y, own.y + own.h];
  }

  /**
   * Above or below the rows that are there: what lies at the edge goes on, ever slower and ever softer. A plain
   * reflection turns arches into rings and cliffs into upside-down islands, a stretched edge into streaks.
   */
  private soften(ctx: Context, from: number, to: number, way: number): void {
    const { canvas } = ctx, { width } = canvas, held = to - from, room = way < 0 ? from : canvas.height - to, sheet = blank(width, room);
    // Row 0 lies at the edge. Further out the rows turn back into the picture, but never far.
    const slow = 0.05 * held, inward = (y: number) => min(held, slow * log(1 + y / slow)), step = max(1, slow / 12);
    for (let y = 0; y < room; y += step) {
      const a = inward(y), deep = max(0.01, inward(y + step) - a);
      sheet.save();
      sheet.translate(0, way < 0 ? y : y + step);
      sheet.scale(1, way < 0 ? 1 : -1);
      sheet.drawImage(canvas, 0, way < 0 ? from + a : to - a - deep, width, deep, 0, 0, width, step);
      sheet.restore();
    }
    const whole = held / 900, soft = blank(width, room), layers = [6, 20, 45, 85, 150, 260, 420, 640].map(at => at * whole);
    let less = sheet;
    for (let k = 0; k < layers.length - 1 && layers[k]! < room; k++) {
      const half = blank(max(1, ceil(less.canvas.width / 2)), max(1, ceil(less.canvas.height / 2)));
      half.drawImage(less.canvas, 0, 0, half.canvas.width, half.canvas.height);
      less = half;
      soft.globalCompositeOperation = 'copy';
      soft.drawImage(less.canvas, 0, 0, width, room);
      soft.globalCompositeOperation = 'destination-in';
      soft.fillStyle = ramp(soft, layers[k]!, layers[k + 1]!, 'rgba(0,0,0,0)', '#000');
      soft.fillRect(0, 0, width, room);
      sheet.drawImage(soft.canvas, 0, 0);
    }
    sheet.fillStyle = ramp(sheet, 0, room, 'rgba(0,8,20,0)', 'rgba(0,8,20,0.28)');
    sheet.fillRect(0, 0, width, room);
    ctx.save();
    ctx.translate(0, way < 0 ? from : to);
    ctx.scale(1, way < 0 ? -1 : 1);
    ctx.drawImage(sheet.canvas, 0, 0);
    ctx.restore();
  }

  // Ease just the cut edge into the plate, never duplicate the prop.
  private fade(ctx: Context, p: Part, side: number): void {
    const { scene, key, data, unit } = this.picture;
    if (abs(side < 0 ? p.x : p.x + p.w - data.width) > 1) return;
    const frame = scene.textures.getFrame(key + ':parts', frameOf(p)), strips = min(frame.width, ceil(34 * unit));
    for (let j = 0; j < strips; j++) {
      const u = side < 0 ? j : frame.width - j - 1;
      ctx.globalAlpha = 1 - j / strips;
      ctx.drawImage(frame.source.image as CanvasImageSource, frame.cutX + u, frame.cutY, 1, frame.height, p.x + u, p.y, 1, p.h);
    }
  }

  shake(ms: number, fraction: number): void {
    this.shakeStart = this.picture.seconds;
    this.shakeDuration = ms / 1000;
    this.shakeSize = clamp(fraction, 0, 0.04);
  }

  /** Point the camera. Returns how far the window reaches past the picture and how far the shake has moved it. */
  aim(): { roomX: number; roomY: number; shakeX: number; shakeY: number } {
    const { data: { width: w, height: h }, scene, seconds, paused, reduced } = this.picture, cam = scene.cameras.main;
    const t = seconds - this.shakeStart;
    const strength = !paused && !reduced && t < this.shakeDuration ? this.shakeSize * (1 - t / this.shakeDuration) : 0;
    const shakeX = w * strength * sin(t * 142), shakeY = h * strength * sin(t * 187);
    cam.centerOn(w / 2 + shakeX, h / 2 + shakeY);
    return { roomX: cam.width / cam.zoom - w, roomY: cam.height / cam.zoom - h, shakeX, shakeY };
  }
}
