export interface Runner {
  x: number; y: number; hp: number; maxHp: number; facing: number; cooldown: number;
  level: number; levels: number; stage: number; combo: number; phase: string;
  invincible: number; roll: number; grounded: boolean; ledges: [number, number, number][];
  enemyHp: number; enemyMaxHp: number; enemyX: number; enemyY: number; enemyPhase: string;
}

export const buttons = [
  { id: 'pause', text: 'P   Pause', x: 724, y: 19, w: 122 },
  { id: 'save', text: 'K   Save', x: 858, y: 19, w: 116 },
  { id: 'load', text: 'L   Load', x: 986, y: 19, w: 116 },
  { id: 'restart', text: 'R   Restart', x: 1114, y: 19, w: 138 },
  { id: 'left', text: '←   A', x: 30, y: 649, w: 120 }, { id: 'right', text: 'D   →', x: 160, y: 649, w: 120 },
  { id: 'roll', text: 'Shift   Roll', x: 720, y: 649, w: 158 }, { id: 'jump', text: 'Space   Jump', x: 890, y: 649, w: 174 },
  { id: 'strike', text: 'J   Strike', x: 1076, y: 649, w: 174 },
];
type Context = CanvasRenderingContext2D;
function triangle(c: Context, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - w, y); c.lineTo(x, y - h); c.lineTo(x + w, y); c.fill();
}
function disk(c: Context, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.fill();
}

export function paintBackdrop(level: number) {
  const surface = document.createElement('canvas');
  surface.width = 1280;
  surface.height = 720;
  const c = surface.getContext('2d')!;
  const sky = c.createLinearGradient(0, 64, 0, 660);
  const colors = level === 3 ? ['#250d35', '#bf4050', '#ffa05b'] : level === 2
    ? ['#102340', '#3973a3', '#80def0'] : ['#27234c', '#a46283', '#ffc48c'];
  sky.addColorStop(0, colors[0]); sky.addColorStop(0.42, colors[1]);
  sky.addColorStop(0.69, colors[2]); sky.addColorStop(1, '#534363');
  c.fillStyle = sky;
  c.fillRect(0, 0, 1280, 720);
  for (let i = 0; i < 94; i++) disk(c, i * 93 % 1280, 81 + i * 71 % 225, i % 3 ? 1 : 1.7, '#fff0be99');
  disk(c, 897, 230, 99, '#ffcb8e28');
  disk(c, 897, 230, 78, '#ffdaaa');
  for (let layer = 0; layer < 3; layer++) {
    const tint = (level === 2 ? ['#40608c', '#33527c', '#263b61'] : ['#86527b', '#60426e', '#403663'])[layer];
    for (let i = 0; i < 12; i++) {
      const x = i * 151 - layer * 117;
      const peak = 210 + 96 * layer + 92 * Math.cos(i * 5 + 0.63 * layer);
      triangle(c, x, 610, 390, 610 - peak, tint);
    }
  }
  for (let i = 0; i < 72; i++) {
    const height = 43 + i * 69 % 112;
    for (let j = 0; j < 3; j++) triangle(c, i * 19, 633 - height * j / 4, 32 - j * 6, height / 1.5, '#282549');
  }
  return surface;
}

export function paintStage(c: Context, s: Runner, art: (id: string) => CanvasImageSource | undefined,
  background: HTMLCanvasElement, paused: boolean, message: string) {
  const ink = '#141a32', gold = '#ffcd82', cream = '#fff3de', mint = '#82edd0', red = '#ff807b';
  function rect(x: number, y: number, w: number, h: number, color: string, radius = 0) {
    c.fillStyle = color;
    c.beginPath(); c.roundRect(x, y, w, h, radius); c.fill();
  }
  function text(value: string, x: number, y: number, size: number, color = cream, width = 640) {
    c.fillStyle = color;
    c.font = `bold ${size}px "Trebuchet MS", sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(value, x, y, width);
  }
  c.drawImage(art('background') ?? background, 0, 0, 1280, 720);
  for (const [a, b, y] of s.ledges) {
    rect(a, y, b - a, 640 - y, '#1c203a', 8);
    for (let x = a + 4; x < b - 18; x += 21) rect(x, y + 6, 18, 18 + x * 7 % 67, '#33294b', 4);
    rect(a, y, b - a, 16, '#805373', 5);
    rect(a, y, b - a, 6, '#ffae80', 3);
    for (let x = a + 8; x < b - 12; x += 21) rect(x, y + 8, 6 + x % 7, 3, '#e39a7d');
  }
  const goalY = s.ledges.at(-1)![2];
  rect(1194, goalY - 116, 6, 116, '#ddaf83');
  rect(1197, goalY - 116, 52, 37, s.enemyHp ? '#74496a' : mint, 4);
  text(s.enemyHp ? '×' : '→', 1223, goalY - 98, 28, ink);
  function actor(x: number, y: number, dir: number, foe: boolean) {
    c.save();
    c.translate(x, y);
    c.scale(dir, 1);
    const boss = foe && s.level === 3;
    if (boss) c.scale(1.32, 1.32);
    const tint = foe ? s.stage === 2 ? gold : red : mint;
    if (!foe && s.invincible) disk(c, 0, -32, 48, '#64f9e94d');
    if (!foe && s.roll > 0.61) { c.translate(0, -32); c.rotate((s.roll - 0.61) * -26); c.translate(0, 32); }
    const image = art(boss ? 'boss' : foe ? 'enemy' : 'hero');
    if (image) c.drawImage(image, -37, -74, 74, 74);
    else {
      rect(-18, -32, 14, 32, ink, 5);
      rect(5, -30, 14, 30, ink, 5);
      rect(-21, -47, 42, 36, '#282345', 10);
      if (!foe) {
        rect(-43, -33, 35, 9, gold, 4);
        rect(-55, -27, 28, 8, '#fd9266', 4);
      }
      triangle(c, -16, -48, 11, 28, tint);
      triangle(c, 16, -48, 11, 28, tint);
      rect(-25, -64, 50, 36, tint, 14);
      rect(-13, -55, 37, 20, ink, 9);
      for (const x of [-5, 13]) rect(x, -51, 5, 10, cream, 3);
      rect(-20, -32, 40, 7, foe ? '#cd4d6c' : gold, 3);
    }
    if (!foe && s.cooldown) {
      c.strokeStyle = s.combo >= 2 ? gold : cream;
      c.lineWidth = 9;
      c.beginPath(); c.arc(19, -42, 79, -0.84, 0.66); c.stroke();
    }
    c.restore();
  }
  if (s.enemyHp) {
    const { enemyX: x, enemyY: y } = s;
    actor(x, y, s.x < x ? -1 : 1, true);
    const bar = y - (s.level === 3 ? 120 : 95);
    rect(x - 42, bar, 84, 8, ink, 4);
    rect(x - 42, bar, 84 * s.enemyHp / s.enemyMaxHp, 8, red, 4);
    if (s.enemyPhase === 'windup') text('!', x, bar - 22, 36, gold);
    else if (s.level === 3) text(s.stage === 2 ? 'ENRAGED' : 'WARDEN', x, bar - 19, 16);
  }
  actor(s.x, s.y, s.facing, false);
  if (s.combo > 1) text('×' + s.combo, s.x, s.y - 102, 30, gold);
  rect(0, 0, 1280, 86, ink);
  rect(0, 626, 1280, 94, ink);
  text('EMBER RIDGE', 129, 43, 24, gold);
  text(`Pass ${s.level} / ${s.levels}`, 330, 44, 21);
  text(`HP  ${s.hp} / ${s.maxHp}`, 483, 44, 20, mint);
  rect(552, 39, 132, 9, '#343858', 4);
  if (s.hp) rect(552, 39, 132 * s.hp / s.maxHp, 9, mint, 4);
  const hint = s.enemyHp ? 'Get close and strike in quick succession' : 'Jump the gaps and reach the flag';
  text(message || hint, 500, 674, 19, cream, 408);
  for (const b of buttons) {
    const active = b.id === 'strike' || b.id === 'restart' && s.phase !== 'playing';
    rect(b.x, b.y, b.w, 48, active ? gold : '#303a58', 9);
    text(b.id === 'pause' && paused ? 'P   Resume' : b.text, b.x + b.w / 2, b.y + 25, 18, active ? ink : cream, b.w - 12);
  }
  if (paused || s.phase !== 'playing') {
    rect(0, 86, 1280, 540, '#10132cba');
    text(paused ? 'Paused' : s.phase === 'won' ? 'Ridge crossed!' : 'Out of hearts', 640, 328, 48, gold);
    text(paused ? 'P   Resume' : 'R   Restart     /     L   Load', 640, 388, 24);
  }
}
