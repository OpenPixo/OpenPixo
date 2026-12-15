/// <reference types="vite/client" />
import Phaser from 'phaser';
import { paintActors, paintRoom, roomView, type ActionState } from './action-board';
import { kitConfig } from './kit-data';
import { createView, type Perspective, type Point } from './view';

// The starter can be built before any gameplay modules have been installed.
const sources = import.meta.glob('./openpixo/*.ts', { eager: true });
const art = import.meta.glob<string>('./kit-art/*.png', { eager: true, import: 'default' });
const data = import.meta.glob('./*.json', { eager: true, import: 'default' });
const keys = {
  ' ': 'cast', shift: 'dodge', e: 'collect', q: 'equip', f: 'exit', enter: 'next',
  '1': 'power', '2': 'vitality', '3': 'event', i: 'invest', r: 'restart', k: 'save', l: 'load',
} as const;
type Command = (typeof keys)[keyof typeof keys];
interface ActionKit {
  state(): ActionState;
  tick(dt: number, input: Point): void;
  goTo(cell: Point): boolean;
  act(id: Exclude<Command, 'save' | 'load'>): boolean;
  save(): string;
  load(serialized: string): void;
}
type ActionRules = {
  createActionKit(modules: Record<string, unknown>, config: Record<string, unknown>): ActionKit;
};
type Button = { x: number; y: number; width: number; command: Command };

export function actionScene(installed: unknown, mode: Perspective) {
  if (!Array.isArray(installed) || !installed.includes('action-rpg')) return;
  const modules = Object.fromEntries(installed.map(id => [id, sources['./openpixo/' + id + '.ts']]));
  const rules = modules['action-rpg'] as ActionRules;
  const saveKey = 'openpixo:' + location.pathname + (modules.runs ? ':roguelike:v1' : ':action-rpg:v1');

  return class ActionScene extends Phaser.Scene {
    private kit?: ActionKit;
    private surface!: Phaser.Textures.CanvasTexture;
    private room?: HTMLCanvasElement;
    private view!: ReturnType<typeof roomView>;
    private floor = '';
    private buttons: Button[] = [];
    private message = '';
    private until = 0;
    private burst = 0;
    private keys!: Record<string, Phaser.Input.Keyboard.Key>;

    preload() {
      for (const [file, url] of Object.entries(art)) {
        this.load.image('action-' + file.split('/').pop()!.slice(0, -4), url);
      }
    }

    create() {
      try {
        const options = kitConfig('action-rpg', data['./kit-data.json'] as Record<string, unknown> | undefined,
          data['./openpixo-content.json'] as Parameters<typeof kitConfig>[2]);
        this.kit = rules.createActionKit(modules, options);
      } catch (error) {
        this.add.text(50, 52, ['Check the installed modules and kit data', '',
          error instanceof Error ? error.message : 'Invalid action RPG settings'],
        { fontSize: '24px', wordWrap: { width: 1140 } });
        return;
      }
      this.surface = this.textures.createCanvas('action-scene', 1280, 720)!;
      this.add.image(0, 0, this.surface.key).setOrigin(0);
      window.openpixoState = () => structuredClone(this.kit!.state());
      this.keys = this.input.keyboard!.addKeys('W,A,S,D,UP,LEFT,DOWN,RIGHT,SPACE') as typeof this.keys;
      const keydown = (event: KeyboardEvent) => {
        if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
        const key = event.key.toLowerCase();
        if (Object.hasOwn(keys, key)) this.command(keys[key as keyof typeof keys]);
      };
      this.input.keyboard!.on('keydown', keydown);
      this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        const p = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const button = this.buttons.find(b => p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + 46);
        if (button) this.command(button.command);
        else if (this.kit!.state().phase === 'playing' && p.y > 72 && p.y < 605) {
          if (!this.kit!.goTo(this.view.unproject(p))) this.notify('Choose a clear tile');
        }
      });
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        this.input.keyboard?.off('keydown', keydown);
        this.textures.remove('action-scene');
        delete window.openpixoState;
      });
      this.renderFrame(this.kit.state());
    }

    private notify(text: string) {
      this.message = text;
      this.until = this.time.now + 1500;
    }

    private command(id: Command) {
      const kit = this.kit!;
      try {
        if (id === 'save') {
          localStorage.setItem(saveKey, kit.save());
          this.notify('Progress saved');
        } else if (id === 'load') {
          const save = localStorage.getItem(saveKey);
          if (!save) return this.notify('Save a game first');
          kit.load(save);
          this.notify('Progress restored');
        } else {
          const before = kit.state();
          if (!kit.act(id)) {
            this.notify(id === 'cast' || id === 'collect' ? 'Move closer or wait for the cooldown' : 'Action unavailable');
          } else {
            this.until = 0;
            if (before.casts < kit.state().casts) this.burst = 1;
          }
        }
      } catch (error) {
        this.notify(error instanceof Error ? error.message : 'Storage unavailable');
      }
    }

    update(_time: number, delta: number) {
      if (!this.kit) return;
      const down = (a: string, b: string) => Number(this.keys[a].isDown || this.keys[b].isDown);
      const direction = this.view.direction({
        x: down('D', 'RIGHT') - down('A', 'LEFT'),
        y: down('S', 'DOWN') - down('W', 'UP'),
      });
      const dt = Math.min(delta / 1000, 0.1);
      this.kit.tick(dt, direction);
      this.renderFrame(this.kit.state());
      this.burst = Math.max(0, this.burst - dt * 4);
    }

    private renderFrame(s: ActionState) {
      const signature = s.rows.join('\n');
      if (!this.room || this.floor !== signature) {
        this.view = roomView(createView(mode, 1280, 720), s.rows);
        this.floor = signature;
        this.room = paintRoom(this.view, s.rows);
      }
      const ctx = this.surface.getContext();
      ctx.drawImage(this.room, 0, 0);
      const image = (id: string) => this.textures.exists('action-' + id)
        ? this.textures.get('action-' + id).getSourceImage() as CanvasImageSource : undefined;
      paintActors(ctx, this.view, s, image, this.time.now, this.burst);
      this.buttons = drawHud(ctx, s, this.time.now < this.until ? this.message : '');
      this.surface.refresh();
    }
  };
}

function drawHud(ctx: CanvasRenderingContext2D, s: ActionState, message: string) {
  const buttons: Button[] = [];
  function text(value: string, x: number, y: number, size = 18, color = '#f3f4e8', maxWidth = 500) {
    ctx.font = 'bold ' + size + 'px "Trebuchet MS", sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, maxWidth);
  }
  function button(command: Command, label: string, x: number, y: number, width: number, active = false) {
    buttons.push({ command, x, y, width });
    ctx.fillStyle = active ? '#ffc474' : '#22354a';
    ctx.beginPath();
    ctx.roundRect(x, y, width, 46, 8);
    ctx.fill();
    ctx.textAlign = 'center';
    text(label, x + width / 2, y + 29, 18, active ? '#10212c' : '#dceaf5', width - 18);
    ctx.textAlign = 'left';
  }
  function meter(label: string, x: number, y: number, amount: number, total: number, color: string) {
    text(label + '   ' + Math.ceil(amount) + ' / ' + total, x, y, 16, color);
    ctx.fillStyle = '#2d3b50';
    ctx.fillRect(x, y + 9, 160, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x, y + 9, 160 * Phaser.Math.Clamp(amount / total, 0, 1), 5);
  }

  ctx.fillStyle = '#0b1422';
  ctx.fillRect(0, 0, 1280, 72);
  text(s.roguelike ? 'EXPEDITION' : 'ACTION RPG', 30, 28, 15, '#92aac5');
  text('Room ' + s.room, 30, 55, 23);
  meter('HP', 185, 32, s.hp, s.maxHp, '#fa9297');
  meter('MP', 372, 32, s.mana, s.maxMana, '#7ce4e3');
  text('Level ' + s.level + '    Power ' + s.power + (s.setActive ? '    Set +2' : ''), 570, 32, 20);
  text(s.gear || s.bag || (s.roguelike ? 'Legacy ' + s.meta : 'No gear equipped'), 570, 54, 16, '#ffc474', 285);
  button('save', 'K   Save', 870, 13, 112);
  button('load', 'L   Load', 994, 13, 112);
  button('restart', 'R   Restart', 1118, 13, 132);

  if (s.phase !== 'playing') {
    ctx.fillStyle = '#081320cc';
    ctx.fillRect(0, 72, 1280, 534);
    ctx.textAlign = 'center';
    const upgrade = s.phase === 'upgrade';
    text(upgrade ? 'Choose an upgrade' : s.phase === 'won' ? 'Expedition complete' : 'Defeated', 640, 300, 38);
    ctx.textAlign = 'left';
    if (upgrade) {
      button('power', '1   +2 Power', 251, 340, 202, true);
      button('vitality', '2   +6 Max HP', 466, 340, 202);
      const events = { spring: 'Spring   +9 Max HP', forge: 'Forge   +3 Power', treasury: 'Treasury   +2 Legacy' };
      if (s.event) button('event', '3   ' + events[s.event], 681, 340, 348);
    } else {
      button('restart', 'R   Restart', 532, 340, 216, true);
      if (s.roguelike) {
        text(`Legacy left   ${s.meta}      ·      Permanent power   +${s.legacyPower} / 5`, 457, 426, 20, '#ffc474');
        if (s.canInvest) button('invest', 'I   Spend 2 Legacy for +1 permanent power', 413, 452, 454);
      }
    }
  }

  ctx.fillStyle = '#0b1422';
  ctx.fillRect(0, 606, 1280, 114);
  text('WASD  /  Click to move', 30, 635, 17, '#a6bcd2');
  text(message || (s.drop ? 'Drop: ' + s.drop : 'Next step: ' + s.next), 300, 635, 18, '#ffcd8f', 950);
  button('cast', s.cooldown > 0 ? 'Ready in ' + s.cooldown.toFixed(1) : 'Space   Cast', 30, 651, 174);
  button('dodge', 'Shift   Dodge', 216, 651, 170);
  button('collect', 'E   Collect', 398, 651, 166);
  button('equip', 'Q   Equip', 576, 651, 158);
  button('exit', 'F   Exit', 746, 651, 154);
  button('next', 'Enter   ' + s.next.toUpperCase(), 912, 651, 338, true);
  return buttons;
}
