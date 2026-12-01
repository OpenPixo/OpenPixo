import Phaser from 'phaser';
import { tuning } from './tuning';

class MainScene extends Phaser.Scene {
  private player!: Phaser.Physics.Arcade.Sprite;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<'left' | 'right' | 'up' | 'down', Phaser.Input.Keyboard.Key>;

  create(): void {
    if (!this.textures.exists('player')) {
      const graphics = this.make.graphics({ x: 0, y: 0 });
      graphics.fillStyle(0x6ee7b7).fillRoundedRect(0, 0, 32, 32, 6);
      graphics.generateTexture('player', 32, 32);
      graphics.destroy();
    }
    const { width, height } = this.scale;
    this.player = this.physics.add.sprite(width / 2, height / 2, 'player').setCollideWorldBounds(true);
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys({ left: 'A', right: 'D', up: 'W', down: 'S' }) as typeof this.keys;
    this.add.text(24, 24, 'Move with WASD or the arrow keys', {
      fontSize: '20px',
      color: '#ffffff',
      stroke: '#0b1020',
      strokeThickness: 4,
    }).setResolution(2);
  }

  update(): void {
    const direction = new Phaser.Math.Vector2(
      Number(this.cursors.right.isDown || this.keys.right.isDown) - Number(this.cursors.left.isDown || this.keys.left.isDown),
      Number(this.cursors.down.isDown || this.keys.down.isDown) - Number(this.cursors.up.isDown || this.keys.up.isDown),
    ).normalize();
    this.player.setVelocity(direction.x * tuning.playerSpeed, direction.y * tuning.playerSpeed);
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  // 1280x720 or more, scaled to the window, so art and text stay sharp at any size.
  width: 1280,
  height: 720,
  roundPixels: true,
  backgroundColor: '#182230',
  physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 }, debug: false } },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: MainScene,
});
