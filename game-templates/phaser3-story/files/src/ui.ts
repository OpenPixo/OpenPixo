import Phaser from 'phaser';

/** The look shared by every screen. */
export const THEME = {
  font: 'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  text: '#f4f6fb',
  muted: '#9aa7bd',
  panel: 0x0c0f17,
  button: 0x24303f,
  buttonHover: 0x3f5068,
  buttonOn: 0x3b4a5e,
};

export function text(scene: Phaser.Scene, x: number, y: number, value: string, size = 22, color = THEME.text): Phaser.GameObjects.Text {
  return scene.add.text(x, y, value, { fontFamily: THEME.font, fontSize: `${size}px`, color });
}

/** A rounded panel drawn into a Graphics object. */
export function panel(scene: Phaser.Scene, x: number, y: number, width: number, height: number, alpha = 0.96): Phaser.GameObjects.Graphics {
  return scene.add.graphics().fillStyle(THEME.panel, alpha).fillRoundedRect(x, y, width, height, 14);
}

export interface MenuButton {
  container: Phaser.GameObjects.Container;
  label: Phaser.GameObjects.Text;
  setLabel(value: string): void;
}

/**
 * A column of buttons a player can use with the mouse, the keyboard or a gamepad:
 * up and down move the focus, confirm presses, and the pointer focuses what it is over.
 * The chosen button grows and brightens. Nothing looks chosen until the player points at
 * a button or presses a direction, and the first direction only shows where the focus is.
 */
export class Menu {
  readonly buttons: MenuButton[] = [];
  focused = 0;
  /** Whether the choice shows. A menu that is drawn again takes it over from the old one. */
  lit = false;
  private scene: Phaser.Scene;
  private actions: Array<() => void> = [];
  private backgrounds: Phaser.GameObjects.Graphics[] = [];
  private width: number;

  constructor(scene: Phaser.Scene, width = 340) {
    this.scene = scene;
    this.width = width;
  }

  add(x: number, y: number, label: string, onPress: () => void, height = 46): MenuButton {
    const index = this.buttons.length;
    const background = this.scene.add.graphics();
    const caption = text(this.scene, 0, 0, label, 21).setOrigin(0.5);
    const container = this.scene.add.container(x, y, [background, caption]).setSize(this.width, height);
    container.setInteractive({ useHandCursor: true })
      .on('pointerover', () => { this.lit = true; this.focus(index); })
      .on('pointerout', () => { this.lit = false; this.draw(); })
      .on('pointerdown', () => { this.lit = true; this.focus(index); this.dip(); onPress(); });
    const button: MenuButton = { container, label: caption, setLabel: value => caption.setText(value) };
    this.buttons.push(button);
    this.actions.push(onPress);
    this.backgrounds.push(background);
    this.draw();
    return button;
  }

  focus(index: number): void {
    if (!this.buttons.length) return;
    this.focused = (index + this.buttons.length) % this.buttons.length;
    this.draw();
  }

  move(step: number): void {
    const first = !this.lit;
    this.lit = true;
    this.focus(first ? this.focused : this.focused + step);
  }

  press(): void {
    this.dip();
    this.actions[this.focused]?.();
  }

  destroy(): void {
    for (const button of this.buttons) button.container.destroy();
    this.buttons.length = 0;
    this.actions.length = 0;
    this.backgrounds.length = 0;
  }

  private draw(): void {
    this.backgrounds.forEach((background, index) => {
      const { container } = this.buttons[index]!, { width, height } = container, chosen = this.lit && index === this.focused;
      background.clear().fillStyle(chosen ? THEME.buttonHover : THEME.button, 1)
        .fillRoundedRect(-width / 2, -height / 2, width, height, 8);
      this.grow(container, chosen ? 1.05 : 1, chosen ? 'Back.easeOut' : 'Sine.easeOut');
    });
  }

  private grow(container: Phaser.GameObjects.Container, scale: number, ease: string): void {
    this.scene.tweens.killTweensOf(container);
    if (container.scale !== scale) this.scene.tweens.add({ targets: container, scale, duration: 130, ease });
  }

  /** The chosen button gives way and springs back. */
  private dip(): void {
    const container = this.buttons[this.focused]?.container;
    if (!container?.active) return;
    container.setScale(0.95);
    this.grow(container, this.lit ? 1.05 : 1, 'Back.easeOut');
  }
}
