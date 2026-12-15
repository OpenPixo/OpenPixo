/// <reference types="vite/client" />
import Phaser from 'phaser';
import { kitConfig } from './kit-data';
import { buttons, paintBackdrop, paintStage, type Runner } from './platform-art';

interface PlatformKit {
  state(): Runner;
  tick(dt: number, axis: number): void;
  act(command: string): boolean;
  save(): string;
  load(json: string): void;
}
interface PlatformRules {
  createPlatformer(modules: Record<string, unknown>, config: Record<string, unknown>): PlatformKit;
}

const sources = import.meta.glob('./openpixo/*.ts', { eager: true });
const data = import.meta.glob('./*.json', { eager: true, import: 'default' });
const art = import.meta.glob<string>('./kit-art/*.png', { eager: true, import: 'default' });
const bindings = new Map(Object.entries({
  ' ': 'jump', arrowup: 'jump', w: 'jump', j: 'strike', shift: 'roll',
  r: 'restart', k: 'save', l: 'load', p: 'pause', escape: 'pause',
}));

export function platformScene(installed: unknown) {
  if (!Array.isArray(installed) || !installed.includes('platformer')) return;
  const modules = Object.fromEntries(installed.map(id => [id, sources['./openpixo/' + id + '.ts']]));
  const rules = modules.platformer as PlatformRules;
  const saveKey = 'openpixo:' + location.pathname + ':platformer:v1';
  return class PlatformScene extends Phaser.Scene {
    private kit?: PlatformKit;
    private surface!: Phaser.Textures.CanvasTexture;
    private backdrop = paintBackdrop(1);
    private level = 1;
    private keys!: Record<string, Phaser.Input.Keyboard.Key>;
    private held = new Map<number, number>();
    private paused = false;
    private message = '';
    private until = 0;

    preload() {
      for (const [file, url] of Object.entries(art)) this.load.image('ridge-' + file.split('/').pop()!.slice(0, -4), url);
    }

    create() {
      try {
        this.kit = rules.createPlatformer(modules, kitConfig('platformer', data['./kit-data.json'] as Record<string, unknown>,
          data['./openpixo-content.json'] as Parameters<typeof kitConfig>[2]));
      } catch (error) {
        this.add.text(48, 60, error instanceof Error ? error.message : 'Check platformer settings', { fontSize: '24px' });
        return;
      }
      this.surface = this.textures.createCanvas('ridge', 1280, 720)!;
      this.add.image(0, 0, this.surface.key).setOrigin(0);
      window.openpixoState = () => ({ ...this.kit!.state(), paused: this.paused });
      this.keys = this.input.keyboard!.addKeys('A,D,LEFT,RIGHT,SPACE') as typeof this.keys;
      const keydown = (e: KeyboardEvent) => {
        if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
        const id = bindings.get(e.key.toLowerCase());
        if (id) this.command(id);
      };
      this.input.keyboard!.on('keydown', keydown);
      this.input.addPointer(1);
      const buttonAt = (p: Phaser.Input.Pointer) => buttons.find(b =>
        p.x >= b.x && p.x < b.x + b.w && p.y >= b.y && p.y < b.y + 48);
      this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
        const id = buttonAt(p)?.id;
        if (id === 'left' || id === 'right') this.held.set(p.id, id === 'left' ? -1 : 1);
        else if (id) this.command(id);
      });
      const release = (p: Phaser.Input.Pointer) => this.held.delete(p.id);
      this.input.on('pointerup', release);
      this.input.on('pointerupoutside', release);
      const blur = () => { this.held.clear(); };
      this.game.events.on(Phaser.Core.Events.BLUR, blur);
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        this.game.events.off(Phaser.Core.Events.BLUR, blur);
        this.input.keyboard?.off('keydown', keydown);
        this.textures.remove('ridge');
        delete window.openpixoState;
      });
    }

    private command(id: string) {
      const kit = this.kit!;
      try {
        if (id === 'save') {
          localStorage.setItem(saveKey, kit.save());
          this.notify('Progress saved');
        } else if (id === 'load') {
          const raw = localStorage.getItem(saveKey);
          if (!raw) return this.notify('Save a game first');
          kit.load(raw);
          this.paused = false;
          this.notify('Progress restored');
        } else if (id === 'pause') this.paused = !this.paused;
        else if (!this.paused || id === 'restart') {
          if (id === 'restart') { this.paused = false; this.until = 0; }
          kit.act(id);
        }
      } catch (err) {
        this.notify(err instanceof Error ? err.message : 'Check browser storage');
      }
    }

    private notify(message: string) {
      this.message = message;
      this.until = this.time.now + 1500;
    }

    update(_time: number, delta: number) {
      if (!this.kit) return;
      const left = this.keys.A.isDown || this.keys.LEFT.isDown;
      const right = this.keys.D.isDown || this.keys.RIGHT.isDown;
      const axis = [...this.held.values()].reduce((n, v) => n + v, Number(right) - Number(left));
      if (!this.paused) this.kit.tick(Math.min(delta / 1000, 0.1), Math.sign(axis));
      const image = (id: string) => this.textures.exists('ridge-' + id)
        ? this.textures.get('ridge-' + id).getSourceImage() as CanvasImageSource : undefined;
      const state = this.kit.state();
      if (this.level !== state.level) {
        this.level = state.level;
        this.backdrop = paintBackdrop(this.level);
      }
      paintStage(this.surface.getContext(), state, image, this.backdrop, this.paused,
        this.time.now < this.until ? this.message : '');
      this.surface.refresh();
    }
  };
}
