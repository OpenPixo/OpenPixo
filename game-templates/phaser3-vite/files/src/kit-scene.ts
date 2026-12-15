/// <reference types="vite/client" />
import Phaser from 'phaser';
import { createBoardSession, selectedKit, type Action, type Rules, type State } from './kit';
import { kitConfig } from './kit-data';
import { drawBoard } from './kit-board';
import type { Perspective } from './view';

// Vite resolves only the modules and optional artwork copied into this particular project.
const sources = import.meta.glob('./openpixo/*.ts', { eager: true });
const art = import.meta.glob<string>('./kit-art/*.png', { eager: true, import: 'default' });
const data = import.meta.glob('./*.json', { eager: true, import: 'default' });

declare global {
  interface Window { openpixoState?: () => State }
}

export function kitScene(installed: unknown, mode: Perspective) {
  const id = selectedKit(installed);
  if (!id || !Array.isArray(installed)) return;
  const modules = Object.fromEntries(installed.map(name => [name, sources['./openpixo/' + name + '.ts']]));
  const rules = modules[id] as Rules;
  if (!rules?.createKit) throw new Error(`Missing gameplay module: ${id}`);
  const saveKey = `openpixo:${location.pathname}:${id}:v1`;
  const pageSize = 9;
  const artKeys = Object.entries(art).map(([file, url]) => [file.split('/').pop()!.slice(0, -4), url]);
  return class KitScene extends Phaser.Scene {
    private gameKit!: ReturnType<typeof createBoardSession>;
    private actions: Action[] = [];
    private page = 0;
    private message = '';
    private targets: { contains: (x: number, y: number) => boolean; run: () => void }[] = [];
    private surface!: Phaser.Textures.CanvasTexture;

    preload(): void {
      for (const [key, url] of artKeys) this.load.image(key, url);
    }

    create(): void {
      try {
        const config = kitConfig(id!, data['./kit-data.json'] as State | undefined,
          data['./openpixo-content.json'] as Parameters<typeof kitConfig>[2]);
        this.gameKit = createBoardSession(rules, config, modules);
      } catch (error) {
        // Valid individual rows can still make a campaign impossible, e.g. an unaffordable first tower.
        this.add.text(54, 72, 'Check your game data', { fontSize: '34px', color: '#ffd17a' });
        this.add.text(54, 150, [
          error instanceof Error ? error.message : 'Invalid rules',
          '',
          'Edit the content tables or src/kit-data.json, then reload.',
        ], { fontSize: '22px', wordWrap: { width: 1120 } });
        return;
      }
      this.surface = this.textures.createCanvas('kit-scene', 1280, 720)!;
      this.add.image(0, 0, this.surface.key).setOrigin(0);
      window.openpixoState = () => structuredClone(this.gameKit.state());
      const hit = (p: Phaser.Input.Pointer) => {
        const { x, y } = this.cameras.main.getWorldPoint(p.x, p.y);
        return this.targets.find(t => t.contains(x, y));
      };
      this.input.on('pointerdown', (p: Phaser.Input.Pointer) => hit(p)?.run());
      this.input.on('pointermove', (p: Phaser.Input.Pointer) =>
        this.input.setDefaultCursor(hit(p) ? 'pointer' : 'default'));
      const keydown = (event: KeyboardEvent) => {
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
        const key = event.key.toLowerCase();
        if (['s', 'l', 'r'].includes(key)) this.system(key);
        else if (key === 'enter') this.execute(this.actions[0]);
        else if (/^[1-9]$/.test(key)) this.execute(this.actions[this.page * pageSize + Number(key) - 1]);
        else if (key === 'arrowright' || key === 'arrowleft') this.turnPage(key === 'arrowright' ? 1 : -1);
      };
      this.input.keyboard?.on('keydown', keydown);
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        this.input.keyboard?.off('keydown', keydown);
        this.textures.remove('kit-scene');
        delete window.openpixoState;
      });
      this.redraw();
    }

    private system(key: string) {
      try {
        if (key === 's') {
          this.gameKit.save(localStorage, saveKey);
          this.message = 'Progress saved';
        } else if (key === 'l') {
          this.gameKit.load(localStorage, saveKey);
          this.message = 'Progress restored';
        } else {
          this.gameKit.restart();
          this.message = 'New game';
        }
      } catch (error) {
        this.message = error instanceof Error ? error.message : 'Storage unavailable';
      }
      this.page = 0;
      this.redraw();
    }

    private execute(action?: Action, slot?: number) {
      if (!action) return;
      this.gameKit.act(action.id, slot);
      this.message = action.label;
      this.page = 0;
      this.redraw();
    }

    private turnPage(delta: number) {
      const pages = Math.ceil(this.actions.length / pageSize);
      if (pages < 2) return;
      this.page = (this.page + delta + pages) % pages;
      this.redraw();
    }

    private redraw() {
      const ctx = this.surface.getContext();
      const state = this.gameKit.state();
      this.actions = this.gameKit.actions();
      this.targets = [];
      const label = (text: string, x: number, y: number, size: number, color: string, width: number) => {
        ctx.font = `bold ${size}px "Trebuchet MS", sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, y, width);
      };
      const button = (x: number, y: number, w: number, h: number, text: string, run: () => void, primary = false) => {
        ctx.fillStyle = primary ? '#f3cb7b' : '#30445c';
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 9);
        ctx.fill();
        label(text, x + 15, y + h / 2, 21, primary ? '#18273b' : '#fafaec', w - 30);
        this.targets.push({ contains: (px, py) => px >= x && px < x + w && py >= y && py < y + h, run });
      };
      ctx.fillStyle = '#132136';
      ctx.fillRect(0, 0, 1280, 720);
      label(this.gameKit.title, 40, 46, 34, '#f8efda', state.quest ? 300 : 640);
      if (state.quest) {
        const { progress, total, claimed, next, seals } = state.quest;
        const goal = this.actions.find(action => action.id === next)?.label ?? next?.replaceAll('-', ' ');
        label(claimed ? `Quest complete   ·   Guild seal ×${seals}` : `Quest ${progress}/${total}   ·   ${goal}`,
          360, 46, 21, claimed ? '#f3cb7b' : '#9de7c6', 450);
      }
      ['S   Save', 'L   Load', 'R   Restart'].forEach((name, i) => {
        button(835 + i * 140, 23, 130, 44, name, () => this.system(name[0].toLowerCase()));
      });
      drawBoard(ctx, id!, mode, state, key => this.textures.exists(key)
        ? this.textures.get(key).getSourceImage() as CanvasImageSource : undefined,
        (command, contains, slot) => {
          const action = this.actions.find(a => typeof command === 'number' ? a.cell === command : a.id === command);
          if (!action) return false;
          this.targets.push({
            contains: (x, y) => contains(x - 36, y - 92),
            run: () => this.execute(action, slot),
          });
          return true;
        });
      label('Actions', 852, 113, 26, '#a9c8dc', 150);
      if (this.actions.length > pageSize) {
        const pages = Math.ceil(this.actions.length / pageSize);
        button(1040, 91, 60, 42, '←', () => this.turnPage(-1));
        label(`${this.page + 1}/${pages}`, 1118, 114, 20, '#f8efda', 52);
        button(1185, 91, 60, 42, '→', () => this.turnPage(1));
      }
      this.actions.slice(this.page * pageSize, (this.page + 1) * pageSize).forEach((action, i) => {
        button(852, 148 + i * 54, 393, 46, `${i + 1}    ${action.label}`, () => this.execute(action), this.page === 0 && !i);
      });
      label(this.message, 40, 668, 22, '#f3cb7b', 770);
      label('1–9  Choose     Enter  First action', 852, 668, 20, '#a9c8dc', 392);
      this.surface.refresh();
    }
  };
}
