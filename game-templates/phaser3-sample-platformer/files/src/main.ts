import Phaser from 'phaser';
import { words } from './text';
import { tuning } from './tuning';

const WORLD_WIDTH = 800;
const WORLD_HEIGHT = 450;
const ZOOM = 1.6;
const WIDTH = 1280;
const HEIGHT = 720;
const COIN_POSITIONS = [[112, 388], [224, 308], [416, 244], [608, 180]];
const COINS = COIN_POSITIONS.slice(0, Math.max(0, Math.min(COIN_POSITIONS.length, Math.round(tuning.coinCount))));

class PlatformerScene extends Phaser.Scene {
  private player!: Phaser.Physics.Arcade.Sprite;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keys!: Record<'left' | 'right' | 'jump' | 'restart' | 'enter', Phaser.Input.Keyboard.Key>;
  private scoreText!: Phaser.GameObjects.Text;
  private uiLayer!: Phaser.GameObjects.Container;
  private score = 0;
  private won = false;
  private wonAt = 0;

  preload(): void {
    this.load.spritesheet('player', 'assets/player.png', { frameWidth: 32, frameHeight: 32 });
    this.load.image('ground', 'assets/ground.png');
    this.load.image('coin', 'assets/coin.png');
    this.load.image('background', 'assets/background.png');
    this.load.audio('jump', 'assets/jump.wav');
    this.load.audio('coin-sound', 'assets/coin.wav');
  }

  create(): void {
    // Scene restarts keep the scene instance, so reset the round's state here.
    this.physics.resume();
    this.physics.world.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    this.score = 0;
    this.won = false;
    for (const key of ['player', 'ground', 'coin', 'background']) {
      this.textures.get(key).setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
    const worldLayer = this.add.container(0, 0);
    worldLayer.add(this.add.image(0, 0, 'background').setOrigin(0).setScale(2));

    // One ground strip and three steps. The tile image repeats at its native size.
    const platforms = this.physics.add.staticGroup();
    for (const [x, y, width] of [[0, 418, WORLD_WIDTH], [160, 338, 128], [352, 274, 128], [544, 210, 128]]) {
      const platform = this.add.tileSprite(x, y, width, 32, 'ground').setOrigin(0);
      platforms.add(platform);
      worldLayer.add(platform);
    }

    this.player = this.physics.add.sprite(60, 380, 'player').setScale(1.5);
    this.player.setCollideWorldBounds(true).setSize(16, 26).setOffset(8, 6);
    worldLayer.add(this.player);
    this.physics.add.collider(this.player, platforms);
    if (!this.anims.exists('idle')) {
      this.anims.create({ key: 'idle', frames: this.anims.generateFrameNumbers('player', { start: 0, end: 1 }), frameRate: 3, repeat: -1 });
      this.anims.create({ key: 'run', frames: this.anims.generateFrameNumbers('player', { start: 2, end: 5 }), frameRate: 10, repeat: -1 });
    }
    this.player.play('idle');

    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keys = this.input.keyboard!.addKeys({ left: 'A', right: 'D', jump: 'W', restart: 'R', enter: 'ENTER' }) as typeof this.keys;

    const coins = this.physics.add.staticGroup();
    for (const [x, y] of COINS) {
      const coin = coins.create(x, y, 'coin').setScale(1.5).refreshBody();
      worldLayer.add(coin);
    }
    this.physics.add.overlap(this.player, coins, (_player, coin) => {
      if (this.won) return;
      (coin as Phaser.Physics.Arcade.Sprite).destroy();
      this.score += 1;
      this.updateScore();
      this.sound.play('coin-sound', { volume: tuning.soundVolume });
    });

    // The flag is intentionally simple geometry: try replacing it with your own art.
    worldLayer.add(this.add.rectangle(644, 184, 4, 52, 0x172b45));
    worldLayer.add(this.add.triangle(646, 158, 0, 0, 28, 10, 0, 20, 0xff785a).setOrigin(0));
    const goal = this.add.zone(646, 184, 36, 52);
    this.physics.add.existing(goal, true);
    worldLayer.add(goal);
    this.physics.add.overlap(this.player, goal, () => this.win());

    // World camera zooms pixel art cleanly; UI camera stays at zoom 1 so text is sharp at 1280x720.
    this.uiLayer = this.add.container(0, 0);
    this.scoreText = this.label(24, 24, '', { fontSize: '26px', color: '#172b45' });
    this.uiLayer.add(this.scoreText);
    this.updateScore();
    this.uiLayer.add(this.label(24, 62, words.controls, { fontSize: '18px', color: '#172b45' }));

    this.cameras.main.setZoom(ZOOM).centerOn(WORLD_WIDTH / 2, WORLD_HEIGHT / 2).ignore(this.uiLayer);
    const uiCam = this.cameras.add(0, 0, WIDTH, HEIGHT);
    uiCam.ignore(worldLayer);

    this.input.on('pointerdown', () => {
      if (this.won && this.time.now - this.wonAt > 250) this.scene.restart();
    });
  }

  update(): void {
    // Read every edge, so holding the jump key cannot immediately dismiss a win.
    const jump = [this.cursors.up, this.cursors.space, this.keys.jump]
      .map((key) => Phaser.Input.Keyboard.JustDown(key)).some(Boolean);
    const enter = Phaser.Input.Keyboard.JustDown(this.keys.enter);
    if (Phaser.Input.Keyboard.JustDown(this.keys.restart)
      || (this.won && this.time.now - this.wonAt > 250 && (jump || enter))) {
      this.scene.restart();
      return;
    }
    if (this.won) return;

    const left = this.cursors.left.isDown || this.keys.left.isDown;
    const right = this.cursors.right.isDown || this.keys.right.isDown;
    const direction = Number(right) - Number(left);
    this.player.setVelocityX(direction * tuning.playerSpeed);
    if (direction !== 0) this.player.setFlipX(direction < 0);
    this.player.play(direction === 0 ? 'idle' : 'run', true);
    const body = this.player.body as Phaser.Physics.Arcade.Body;
    if (jump && body.blocked.down) {
      this.player.setVelocityY(-tuning.jumpPower);
      this.sound.play('jump', { volume: tuning.soundVolume });
    }
  }

  private updateScore(): void {
    this.scoreText.setText(words.status(this.score, COINS.length));
  }

  /** Words stay smooth while the pixel art stays crisp, at any window size. */
  private label(x: number, y: number, text: string, style: Phaser.Types.GameObjects.Text.TextStyle): Phaser.GameObjects.Text {
    const label = this.add.text(x, y, text, { fontFamily: words.font, ...style }).setResolution(2);
    label.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
    return label;
  }

  private win(): void {
    if (this.won) return;
    this.won = true;
    this.wonAt = this.time.now;
    this.player.setVelocity(0).play('idle');
    this.physics.pause();
    this.uiLayer.add(this.add.rectangle(WIDTH / 2, HEIGHT / 2, 640, 200, 0x172b45, 0.94));
    this.uiLayer.add(this.label(WIDTH / 2, HEIGHT / 2, words.won(this.score, COINS.length), {
      fontSize: '28px', color: '#ffffff', align: 'center', lineSpacing: 12,
    }).setOrigin(0.5));
  }
}

document.title = words.title;

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: WIDTH,
  height: HEIGHT,
  roundPixels: true,
  physics: { default: 'arcade', arcade: { gravity: { x: 0, y: tuning.gravity } } },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: PlatformerScene,
});
