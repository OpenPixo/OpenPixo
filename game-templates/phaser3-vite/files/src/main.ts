import Phaser from 'phaser';
import { tuning } from './tuning';
import config from './openpixo-view.json?raw';
import { createView, readPerspective, type Point } from './view';
import { kitScene } from './kit-scene';
import { actionScene } from './action-scene';
import { platformScene } from './platform-scene';

const setup = JSON.parse(config.replace(/^\uFEFF/u, ''));
const mode = readPerspective(setup.perspective);
const action = platformScene(setup.modules) ?? actionScene(setup.modules, mode);
const drawGrid = (lines: Phaser.GameObjects.Graphics, view: ReturnType<typeof createView>, step: number) => {
  const { project, limit } = view;
  function segment(a: Point, b: Point) {
    const p = project(a), q = project(b);
    lines.lineBetween(p.x, p.y, q.x, q.y);
  }
  for (let x = 0; x <= limit.x; x += step) segment({ x, y: 0 }, { x, y: limit.y });
  for (let y = 0; y <= limit.y; y += step) segment({ x: 0, y }, { x: limit.x, y });
};

class MainScene extends Phaser.Scene {
  private view!: ReturnType<typeof createView>;
  private cursor!: Phaser.GameObjects.Image;
  private arrows!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<'left' | 'right' | 'up' | 'down', Phaser.Input.Keyboard.Key>;
  private position!: Point;
  private destination: Point | null = null;
  private lift = 0;

  create(): void {
    const { width, height } = this.scale;
    const view = createView(mode, width, height);
    this.view = view;
    this.lift = 0;
    this.destination = null;
    const { limit } = view;
    this.position = { x: limit.x / 2, y: limit.y / 2 };
    if (!this.textures.exists('player')) {
      const graphics = this.make.graphics({ x: 0, y: 0 });
      graphics.fillStyle(0x6ee7b7).fillRoundedRect(0, 0, 32, 32, 6);
      graphics.generateTexture('player', 32, 32);
      graphics.destroy();
    }
    this.cursor = this.add.image(0, 0, 'player');
    const lines = this.add.graphics().lineStyle(2, 0x405472);
    let hint = 'Move with WASD, arrows or a click';
    if (mode === 'side-2d') {
      this.position.y = 0;
      this.cursor.setOrigin(0.5, 1);
      const floor = view.project({ x: 0, y: 0 }).y;
      lines.lineBetween(0, floor, width, floor);
      hint = 'Move with A/D, arrows or a click. Jump with W, Up or Space';
    } else if (mode === 'isometric-2d') {
      drawGrid(lines, view, 64);
      this.cursor.setOrigin(0.5, 1);
    } else if (mode === 'ui-2d') {
      drawGrid(lines, view, 1);
      this.position = { x: 3.5, y: 2.5 };
      hint = 'Select a cell with WASD, arrows or a click';
    }
    this.add.text(24, 24, hint, {
      fontSize: '20px', color: '#ffffff', stroke: '#0b1020', strokeThickness: 4,
    }).setResolution(2).setDepth(height + 1);
    this.arrows = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys({ left: 'A', right: 'D', up: 'W', down: 'S' }) as typeof this.keys;
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      const screen = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      if (mode === 'ui-2d') {
        const cell = view.cellAt(screen);
        if (cell) this.position = { x: cell.x + 0.5, y: cell.y + 0.5 };
      } else {
        const point = view.unproject(screen);
        if (mode === 'isometric-2d' &&
          (point.x < 0 || point.y < 0 || point.x > limit.x || point.y > limit.y)) return;
        this.destination = mode === 'isometric-2d' ? point : {
          x: Phaser.Math.Clamp(point.x, 16, limit.x - 16),
          y: Phaser.Math.Clamp(point.y, 16, limit.y - 16),
        };
      }
    });
    this.renderCursor();
  }

  private renderCursor() {
    const pixel = this.view.project(this.position);
    // Sort by the projected point on the ground, independent of sprite height.
    this.cursor.setPosition(pixel.x, pixel.y).setDepth(pixel.y);
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.05);
    const { limit } = this.view;
    const key = (name: 'up' | 'down' | 'left' | 'right') => {
      const alt = this.keys[name], arrow = this.arrows[name];
      if (mode === 'ui-2d') {
        const first = Phaser.Input.Keyboard.JustDown(alt);
        return Number(Phaser.Input.Keyboard.JustDown(arrow) || first);
      }
      return Number(alt.isDown || arrow.isDown);
    };
    const x = key('right') - key('left'), y = key('down') - key('up');
    const p = this.position;
    if (mode === 'ui-2d') {
      p.x = Phaser.Math.Clamp(p.x + x, 0.5, limit.x - 0.5);
      p.y = Phaser.Math.Clamp(p.y + y, 0.5, limit.y - 0.5);
    } else {
      const axis = this.view.worldVector({ x, y: mode === 'side-2d' ? 0 : y });
      if (axis.x || axis.y) this.destination = null;
      const dx = this.destination ? this.destination.x - p.x : axis.x;
      const dy = mode === 'side-2d' ? 0 : (this.destination ? this.destination.y - p.y : axis.y);
      const distance = Math.hypot(dx, dy);
      const step = tuning.playerSpeed * dt;
      const travel = this.destination ? Math.min(step, distance) : step;
      const ratio = distance ? travel / distance : 0;
      const inset = mode === 'isometric-2d' ? 0 : 16;
      p.x = Phaser.Math.Clamp(p.x + dx * ratio, inset, limit.x - inset);
      if (mode === 'side-2d') {
        const jump = [this.arrows.space, this.arrows.up, this.keys.up].map(Phaser.Input.Keyboard.JustDown);
        if (jump.includes(true) && !p.y) this.lift = 550;
        this.lift -= 1500 * dt;
        p.y = Math.max(0, p.y + this.lift * dt);
        if (!p.y) this.lift = 0;
      } else p.y = Phaser.Math.Clamp(p.y + dy * ratio, inset, limit.y - inset);
      if (distance <= step) this.destination = null;
    }
    this.renderCursor();
  }
}

new Phaser.Game({
  // The action scene paints into a canvas texture every tick. Avoid uploading it to the GPU.
  type: action ? Phaser.CANVAS : Phaser.AUTO,
  parent: 'game',
  width: 1280,
  height: 720,
  roundPixels: true,
  backgroundColor: '#182230',
  physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 }, debug: false } },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: action ?? kitScene(setup.modules, mode) ?? MainScene,
});
