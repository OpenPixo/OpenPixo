import Phaser from 'phaser';
import { asset, characterColor, characterName, motionPlayers, type MotionInstance } from './story/files.ts';
import type { OnStage } from './story/runner.ts';
import { text } from './ui.ts';

/**
 * The background and the characters on stage. A picture comes from assets/ by
 * name (src/story/files.ts), or a moving `.pxmo` portrait from Pixo Motion when
 * installed; until one exists, a background is a soft gradient and a character
 * a coloured silhouette, so a story plays before any art is made.
 */

/** Horizontal centre of each stage position, as a share of the width. */
const POSITIONS: Record<string, number> = { left: 0.24, center: 0.5, right: 0.76 };
/** A character picture's height as a share of the screen height. */
const PORTRAIT_HEIGHT = 0.92;
/** How a character who is not speaking is tinted. */
const DIMMED = 0x8c91a6;
const MOTION_WIDTH = 512;
const MOTION_HEIGHT = 640;
const PXMO_MAGIC = 0x50584d4f;

interface MotionActor {
  motion: MotionInstance;
  image: Phaser.GameObjects.Image;
  texture: Phaser.Textures.Texture;
  texKey: string;
}

let nextMotionKey = 0;

function motionMood(expression: string): string {
  return !expression || expression === 'neutral' ? 'calm' : expression;
}

export class Stage {
  private scene: Phaser.Scene;
  private layer: Phaser.GameObjects.Container;
  private backdrop: Phaser.GameObjects.Container;
  private staticCast: Phaser.GameObjects.Container;
  private motionCast: Phaser.GameObjects.Container;
  private motions = new Map<string, MotionActor>();
  private loadingMotions = new Set<string>();
  private missingMotions = new Set<string>();
  private lastBackground = '';
  private lastCast: Record<string, OnStage> = {};
  private lastLanguage = '';
  private lastSpeaker = '';
  private destroyed = false;
  private readonly onUpdate = (_time: number, delta: number): void => {
    const dt = Math.min(delta, 50) / 1000;
    for (const actor of this.motions.values()) {
      if (!actor.image.visible) continue;
      actor.motion.update(dt);
      actor.texture.source[0]?.update();
    }
  };

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.backdrop = scene.add.container(0, 0);
    this.staticCast = scene.add.container(0, 0);
    this.motionCast = scene.add.container(0, 0);
    this.layer = scene.add.container(0, 0, [this.backdrop, this.staticCast, this.motionCast]);
    this.scene.events.on('update', this.onUpdate);
  }

  /** `speaker` is the character talking now; the others are drawn dimmer. '' lights everyone. */
  show(background: string, cast: Record<string, OnStage>, language: string, speaker = ''): void {
    this.lastBackground = background;
    this.lastCast = { ...cast };
    this.lastLanguage = language;
    this.lastSpeaker = speaker;
    this.backdrop.removeAll(true);
    this.staticCast.removeAll(true);
    for (const [id, actor] of this.motions) {
      if (!(id in cast)) actor.image.setVisible(false);
    }
    const { width, height } = this.scene.scale;
    const lit = (id: string) => !speaker || !(speaker in cast) || speaker === id;
    const picture = background ? asset.background(background) : '';
    if (picture && this.scene.textures.exists(picture)) {
      const image = this.scene.add.image(width / 2, height / 2, picture);
      image.setScale(Math.max(width / image.width, height / image.height));
      this.backdrop.add(image);
    } else {
      this.backdrop.add(this.gradient(background, width, height));
      if (import.meta.env.DEV && background) this.backdrop.add(text(this.scene, 24, 24, `bg: ${background}`, 16, 'rgba(255,255,255,0.4)'));
    }
    for (const [id, onStage] of Object.entries(cast)) {
      const x = width * (POSITIONS[onStage.position] ?? 0.5);
      const actor = this.motions.get(id);
      if (actor) {
        actor.image.setPosition(x, height).setOrigin(0.5, 1).setScale((height * PORTRAIT_HEIGHT) / MOTION_HEIGHT);
        actor.motion.mood(motionMood(onStage.expression));
        if (lit(id)) actor.image.clearTint();
        else actor.image.setTint(DIMMED);
        actor.image.setVisible(true);
        continue;
      }
      const motionUrl = asset.motion(id);
      if (motionUrl && !this.missingMotions.has(id) && !this.loadingMotions.has(id)) {
        void this.loadMotion(id, motionUrl);
      }
      const portrait = asset.portrait(id, onStage.expression);
      if (portrait && this.scene.textures.exists(portrait)) {
        const image = this.scene.add.image(x, height, portrait).setOrigin(0.5, 1);
        image.setScale(height * PORTRAIT_HEIGHT / image.height);
        if (!lit(id)) image.setTint(DIMMED);
        this.staticCast.add(image);
        continue;
      }
      this.staticCast.add(this.silhouette(id, x, height, lit(id)));
      if (import.meta.env.DEV) {
        const label = `${characterName(id, language)} · ${onStage.expression || 'neutral'}`;
        this.staticCast.add(text(this.scene, x, height * 0.42 - height * 0.075 - 26, label, 16, lit(id) ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.3)').setOrigin(0.5, 0));
      }
    }
  }

  /** Drives lip-sync on a moving `.pxmo` portrait while their line is typing. */
  talk(speaker: string, seconds: number): void {
    for (const [id, actor] of this.motions) {
      if (id === speaker && seconds > 0) actor.motion.talk(seconds);
      else actor.motion.talk(0);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.events.off('update', this.onUpdate);
    for (const actor of this.motions.values()) {
      actor.image.destroy();
      this.scene.textures.remove(actor.texKey);
      actor.motion.destroy();
    }
    this.motions.clear();
  }

  private async loadMotion(id: string, url: string): Promise<void> {
    const loader = Object.values(motionPlayers)[0];
    if (!loader) {
      this.missingMotions.add(id);
      return;
    }
    this.loadingMotions.add(id);
    try {
      const [mod, response] = await Promise.all([loader(), fetch(url)]);
      if (!response.ok) {
        this.missingMotions.add(id);
        return;
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength < 16 || new DataView(bytes).getUint32(0, false) !== PXMO_MAGIC) {
        this.missingMotions.add(id);
        return;
      }
      const motion = await mod.createPixoMotion(bytes, { width: MOTION_WIDTH, height: MOTION_HEIGHT });
      if (this.destroyed || !this.scene.sys.isActive()) {
        motion.destroy();
        return;
      }
      const texKey = `pxmo:${id}:${++nextMotionKey}`;
      const texture = this.scene.textures.addImage(texKey, motion.canvas as unknown as HTMLImageElement);
      if (!texture) {
        motion.destroy();
        this.missingMotions.add(id);
        return;
      }
      const image = this.scene.add.image(0, 0, texKey).setVisible(false);
      this.motionCast.add(image);
      this.motions.set(id, { motion, image, texture, texKey });
      if (id in this.lastCast) {
        this.show(this.lastBackground, this.lastCast, this.lastLanguage, this.lastSpeaker);
      }
    } catch {
      this.missingMotions.add(id);
    } finally {
      this.loadingMotions.delete(id);
    }
  }

  private gradient(name: string, width: number, height: number): Phaser.GameObjects.Graphics {
    let seed = 0;
    for (const char of name) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
    const hue = (seed % 1000) / 1000;
    const top = Phaser.Display.Color.HSVToRGB(hue, 0.35, name ? 0.34 : 0.08) as Phaser.Types.Display.ColorObject;
    const bottom = Phaser.Display.Color.HSVToRGB((hue + 0.08) % 1, 0.45, name ? 0.14 : 0.04) as Phaser.Types.Display.ColorObject;
    const topColor = Phaser.Display.Color.GetColor(top.r, top.g, top.b);
    const bottomColor = Phaser.Display.Color.GetColor(bottom.r, bottom.g, bottom.b);
    return this.scene.add.graphics().fillGradientStyle(topColor, topColor, bottomColor, bottomColor, 1).fillRect(0, 0, width, height);
  }

  /** Head and shoulders in the character's colour, lit from above. */
  private silhouette(id: string, x: number, height: number, lit: boolean): Phaser.GameObjects.Graphics {
    const base = Phaser.Display.Color.IntegerToColor(characterColor(id));
    if (!lit) base.darken(35);
    const radius = height * 0.075;
    const headY = height * 0.42;
    const shoulders = headY + radius * 0.95;
    const half = radius * 2.1;
    const light = base.clone().lighten(8).color;
    const dark = base.clone().darken(45).color;
    const graphics = this.scene.add.graphics();
    // Rounded shoulders in the light colour, then shading that fades to the bottom of the screen.
    const corner = radius * 1.3;
    graphics.fillStyle(light, 1).fillRoundedRect(x - half, shoulders, half * 2, height - shoulders + corner, { tl: corner, tr: corner, bl: 0, br: 0 });
    graphics.fillGradientStyle(light, light, dark, dark, 1).fillRect(x - half, shoulders + corner, half * 2, height - shoulders - corner);
    graphics.fillStyle(base.clone().darken(40).color, 1).fillCircle(x, headY, radius + 3);
    graphics.fillStyle(base.clone().lighten(5).color, 1).fillCircle(x, headY, radius);
    return graphics;
  }
}
