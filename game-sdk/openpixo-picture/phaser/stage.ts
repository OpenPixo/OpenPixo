// SPDX-License-Identifier: Apache-2.0
/** The backdrop in a window of any shape: fitted, continued past the picture's edges, and shaken. */
import type Phaser from 'phaser';
import type { Picture } from './picture.js';
import { clamp } from './geometry.js';
import { frameOf, type Image, type Part } from './types.js';

const { sin, abs, min, max, ceil } = Math;
type Context = CanvasRenderingContext2D;

export class Stage {
  readonly backdrop: Image;
  private readonly picture: Picture;
  private shakeStart = -1;
  private shakeDuration = 0;
  private shakeSize = 0;

  constructor(picture: Picture) {
    this.picture = picture;
    this.backdrop = picture.scene.add.image(0, 0, picture.key + ':back').setOrigin(0).setDepth(-2);
  }

  /** Fit the whole picture into the window. One padded backing avoids cracks at fractional zoom. */
  resize(): void {
    const { scene, key, data } = this.picture, { width: w, height: h, beyond } = data;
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
    this.margins(ctx, padX, padY);
    // The wide picture already holds the stage, blended into what lies around it.
    if (beyond) ctx.drawImage(this.source(':beyond'), beyond.x, beyond.y, beyond.w, beyond.h);
    else ctx.drawImage(this.source(':back'), 0, 0, w, h);
    ctx.restore();
    canvas.refresh();
    this.backdrop.setTexture(name).setPosition(-padX, -padY).setDisplaySize(fullW, fullH);
    // A dock across the whole picture is a dock across the whole window.
    for (const p of data.parts) {
      if (p.does === 'panel' && p.w > w * 0.97) this.picture.image(p.id).setScale(max(1, (width / zoom + 4) / p.w), 1);
    }
  }

  private source(name: string): CanvasImageSource {
    return this.picture.scene.textures.get(this.picture.key + name).getSourceImage() as CanvasImageSource;
  }

  // The picture mirrored all around itself. Only clipped scenery joins in: HUD, characters and light never get duplicated.
  private margins(ctx: Context, padX: number, padY: number): void {
    const { width: w, height: h, parts } = this.picture.data, columns = ceil(padX / w);
    const clipped = parts.filter(p => ['scenery', 'light'].includes(p.does ?? '') &&
      (p.x <= 1 || p.y <= 1 || p.x + p.w >= w - 1 || p.y + p.h >= h - 1)).sort((a, b) => a.z - b.z);
    for (const row of [-1, 0, 1]) {
      for (let col = -columns; col <= columns; col++) {
        if (!row && !col) continue;
        ctx.save();
        ctx.translate((col + abs(col % 2)) * w, row > 0 ? h + padY : 0);
        ctx.scale(col % 2 ? -1 : 1, row ? -1 : 1);
        if (row) this.band(ctx, row, padY);
        else {
          ctx.drawImage(this.source(':back'), 0, 0, w, h);
          if (abs(col) === 1) for (const p of clipped) this.fade(ctx, p, col);
        }
        ctx.restore();
      }
    }
  }

  // Sample a shallow band above and below the stage. Reflecting a full
  // screen here turns arches into rings and cliffs into upside-down islands.
  private band(ctx: Context, row: number, padY: number): void {
    const { width: w, height: h } = this.picture.data, lip = min(padY, ceil(h * 0.038));
    ctx.drawImage(this.source(':back'), 0, row < 0 ? 0 : h - lip, w, lip, 0, 0, w, padY);
    const shade = ctx.createLinearGradient(0, 0, 0, padY);
    shade.addColorStop(row < 0 ? 0 : 1, 'rgba(0,8,20,0)');
    shade.addColorStop(row < 0 ? 1 : 0, 'rgba(0,8,20,0.28)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, padY);
  }

  // Ease just the cut edge into the plate, never duplicate the prop.
  private fade(ctx: Context, p: Part, col: number): void {
    const { scene, key, data, unit } = this.picture;
    if (col < 0 ? p.x > 1 : p.x + p.w < data.width - 1) return;
    const frame = scene.textures.getFrame(key + ':parts', frameOf(p)), strips = min(frame.width, ceil(34 * unit));
    for (let j = 0; j < strips; j++) {
      const u = col < 0 ? j : frame.width - j - 1;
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
