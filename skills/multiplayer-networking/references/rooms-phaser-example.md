---
en_name: Live rooms in Phaser
zh_name: Phaser 实时房间示例
---

# OpenPixo rooms: host-authoritative Phaser example

Only the host simulates. Everyone, including the host, sends input through `sendToHost`, and the host's own input arrives as an ordinary `message`, so there is one code path. The host broadcasts state 15 times a second (`SEND_EVERY_MS = 66`), remote peers smoothly interpolate positions, and leaving/shutting down cleans up room listeners.

```ts
import Phaser from 'phaser';
import { createRoom, joinFromUrl, joinRoom, RoomError, type Room } from './openpixo-rooms';

type Input = { dx: number; dy: number };
type State = { players: Record<string, { x: number; y: number }> };
const SPEED = 180, SEND_EVERY_MS = 66, INPUT_EVERY_MS = 50;

export class MatchScene extends Phaser.Scene {
  private room!: Room;
  private state: State = { players: {} };
  private inputs: Record<string, Input> = {};
  private sprites = new Map<string, Phaser.GameObjects.Rectangle>();
  private sinceSend = 0;
  private sinceInput = 0;
  private keys!: Phaser.Types.Input.Keyboard.CursorKeys;

  constructor() { super('Match'); }
  init(data: { room: Room }) { this.room = data.room; }

  create() {
    this.keys = this.input.keyboard!.createCursorKeys();
    const { room } = this;
    this.state = { players: {} };
    this.inputs = {};
    this.sprites.clear();
    if (room.isHost) for (const id of room.players) this.addPlayer(id);
    room.on('playerJoined', ({ id }) => { if (room.isHost) this.addPlayer(id); });
    room.on('playerLeft', ({ id }) => { delete this.state.players[id]; delete this.inputs[id]; });
    room.on('hostChanged', () => {
      if (room.isHost) {
        for (const id of room.players) if (!this.state.players[id]) this.addPlayer(id);
      }
    });
    room.on('message', ({ from, data }) => {
      if (room.isHost) this.inputs[from] = this.validInput(data);
      else if (from === room.host && data && typeof data === 'object' && 'players' in data) this.state = data as State;
    });
    room.on('closed', ({ message }) => this.scene.start('Lobby', { notice: message }));
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { room.leave(); });
    this.add.text(24, 24, `Room: ${room.code}  Invite: ${room.inviteUrl()}`, { fontSize: '20px', color: '#f8fafc' });
  }

  private validInput(data: unknown): Input {
    const { dx, dy } = (data ?? {}) as Partial<Input>;
    const axis = (value: unknown) => (value === -1 || value === 1 ? value : 0);
    return { dx: axis(dx), dy: axis(dy) };
  }

  private addPlayer(id: string) { this.state.players[id] = { x: 240 + Object.keys(this.state.players).length * 80, y: 360 }; }

  update(_time: number, delta: number) {
    const { room, keys } = this;
    this.sinceInput += delta;
    if (this.sinceInput >= INPUT_EVERY_MS) {
      this.sinceInput = 0;
      room.sendToHost({ dx: keys.left.isDown ? -1 : keys.right.isDown ? 1 : 0, dy: keys.up.isDown ? -1 : keys.down.isDown ? 1 : 0 });
    }
    if (room.isHost) {
      for (const [id, player] of Object.entries(this.state.players)) {
        const input = this.inputs[id] ?? { dx: 0, dy: 0 };
        player.x = Phaser.Math.Clamp(player.x + input.dx * SPEED * delta / 1000, 32, 1248);
        player.y = Phaser.Math.Clamp(player.y + input.dy * SPEED * delta / 1000, 32, 688);
      }
      this.sinceSend += delta;
      if (this.sinceSend >= SEND_EVERY_MS) { this.sinceSend = 0; room.send(this.state); }
    }
    this.draw(Math.min(1, delta / 50));
  }

  private draw(lerpFactor: number) {
    for (const [id, player] of Object.entries(this.state.players)) {
      let sprite = this.sprites.get(id);
      if (!sprite) {
        sprite = this.add.rectangle(player.x, player.y, 28, 28, id === this.room.you ? 0x38bdf8 : 0xfb923c);
        this.sprites.set(id, sprite);
      } else if (this.room.isHost) {
        sprite.setPosition(player.x, player.y);
      } else {
        sprite.setPosition(Phaser.Math.Linear(sprite.x, player.x, lerpFactor), Phaser.Math.Linear(sprite.y, player.y, lerpFactor));
      }
    }
    for (const [id, sprite] of this.sprites) {
      if (!this.state.players[id]) { sprite.destroy(); this.sprites.delete(id); }
    }
  }
}

/** In-canvas Lobby scene (never HTML forms): Create Room, type a 6-char room code + Enter, and auto-join ?room= once. */
let checkedUrlInvite = false;
export class LobbyScene extends Phaser.Scene {
  private code = '';
  private status!: Phaser.GameObjects.Text;
  constructor() { super('Lobby'); }

  create(data?: { notice?: string }) {
    this.code = '';
    this.add.text(640, 180, 'LIVE MULTIPLAYER', { fontSize: '42px', color: '#f8fafc' }).setOrigin(0.5);
    const createBtn = this.add.text(640, 290, '[ Create Room ]', { fontSize: '26px', color: '#6ee7b7' })
      .setOrigin(0.5).setInteractive({ useHandCursor: true })
      .on('pointerdown', () => void this.open(() => createRoom({ hostMigration: true })));
    const codeLabel = this.add.text(640, 370, 'Join code: ______ (type & press Enter)', { fontSize: '24px', color: '#cbd5e1' }).setOrigin(0.5);
    this.status = this.add.text(640, 450, data?.notice ?? '', { fontSize: '20px', color: '#fca5a5' }).setOrigin(0.5);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Backspace') this.code = this.code.slice(0, -1);
      else if (event.key === 'Enter' && this.code.length >= 4) void this.open(() => joinRoom(this.code));
      else if (/^[a-z0-9]$/i.test(event.key) && this.code.length < 8) this.code += event.key.toUpperCase();
      codeLabel.setText(`Join code: ${this.code.padEnd(6, '_')} (type & press Enter)`);
    };
    this.input.keyboard?.on('keydown', onKey);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.input.keyboard?.off('keydown', onKey); createBtn.destroy(); });
    if (!checkedUrlInvite) { checkedUrlInvite = true; void this.open(joinFromUrl); }
  }

  private async open(connect: () => Promise<Room | null>) {
    try {
      const room = await connect();
      if (room) this.scene.start('Match', { room });
    } catch (error) {
      this.status.setText(error instanceof RoomError ? error.message : '');
    }
  }
}
```

Send state 10 to 20 times a second and keep each message under 16 KB, with deltas for large worlds. For turn-based games, send one message per move and let the host broadcast the authoritative board state.
