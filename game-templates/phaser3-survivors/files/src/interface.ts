import type { Run, Upgrade } from './model.ts';

export const zh = /^zh/i.test(navigator.language);
const say = (en: string, cn: string) => zh ? cn : en;
export type Screen = 'ready' | 'paused' | Run['phase'];
type Brush = CanvasRenderingContext2D;
const ink = '#101528', ivory = '#fff2cd', gold = '#ffca6e', mint = '#78f4c3';
const cards: Record<Upgrade, [string, string, string]> = {
  power: ['✦', say('Hotter sparks', '炽热火花'), say('+1 spark damage', '火花伤害 +1')],
  haste: ['»', say('Quick wick', '快燃灯芯'), say('15% less cooldown', '火花间隔缩短 15%')],
  speed: ['➜', say('Swift steps', '轻盈脚步'), say('+30 move speed', '移动速度 +30')],
  magnet: ['◇', say('Gem pull', '宝石引力'), say('+55 pickup range', '拾取范围 +55')],
  heart: ['♥', say('Second wind', '重获生机'), say('+1 max life, heal 2', '生命上限 +1，回复 2 点')],
  pulse: ['◎', say('Moon pulse', '月光脉冲'), say('+1 area damage / 2s', '每 2 秒范围伤害 +1')],
  split: ['⁂', say('Twin lights', '双生灯火'), say('+1 spark per attack', '每次额外发射 1 枚火花')],
};

function text(ctx: Brush, message: string, x: number, y: number, size = 24, color = ivory, align: CanvasTextAlign = 'center') {
  ctx.font = 'bold ' + size + 'px "Trebuchet MS", "Microsoft YaHei", sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillText(message, x, y + 3);
  ctx.fillStyle = color;
  ctx.fillText(message, x, y);
}

function frame(ctx: Brush, x: number, y: number, w: number, h: number, edge: string, fill: string) {
  // Bevelled corners on all panels and buttons.
  for (const [i, color] of [ink, edge, fill].entries()) {
    const d = 3 * i;
    ctx.fillStyle = color;
    ctx.fillRect(x + 8, y + d, w - 16, h - 2 * d);
    ctx.fillRect(x + d, y + 8, w - 2 * d, h - 16);
  }
}

export const time = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

function hud(ctx: Brush, run: Run, muted: boolean, screen: Screen) {
  const shade = ctx.createLinearGradient(0, 0, 0, 90);
  shade.addColorStop(0, '#071627f5');
  shade.addColorStop(.68, '#071627bd');
  shade.addColorStop(1, '#07162700');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1280, 90);
  const count = Math.min(run.maxHp, 8);
  for (let i = 0; i < count; i++) {
    const x = 22 + 31 * i;
    ctx.fillStyle = i < run.hp ? '#ff5b74' : '#495069';
    for (const [j, line] of ['011101110','111111111','111111111','111111111','011111110','001111100','000111000','000010000'].entries()) {
      for (let k = 0; k < line.length; k++) if (line[k] === '1') ctx.fillRect(x + k * 3, 17 + j * 3, 3, 3);
    }
    if (i < run.hp) { ctx.fillStyle = '#ffc7b2'; ctx.fillRect(x + 6, 20, 6, 3); }
  }
  if (run.maxHp > 8) text(ctx, run.hp + '/' + run.maxHp, 282, 30, 19, ivory, 'left');
  text(ctx, say('LV ', '等级 ') + run.level, 374, 30, 20, mint, 'left');
  ctx.fillStyle = '#334356';
  ctx.fillRect(443, 24, 100, 11);
  ctx.fillStyle = mint;
  ctx.fillRect(443, 24, Math.round(100 * Math.min(1, run.xp / run.nextXp)), 11);
  text(ctx, time(Math.ceil(run.duration - run.elapsed)), 640, 31, 33);
  text(ctx, say('WAVE  ', '波次  ') + run.wave + ' / 6', 780, 31, 21, gold);
  text(ctx, say('CLEARED  ', '击败  ') + run.kills, 995, 31, 21);
  text(ctx, muted ? say('Muted','静音') : say('Sound','声音'), 1140, 31, 20, muted ? '#aeb2c2' : ivory);
  if (screen === 'playing' || screen === 'paused') text(ctx, screen === 'paused' ? '▶' : 'Ⅱ', 1232, 31, 26, gold);
}

const glyphs: Record<string, string> = {
  S:'01111 10000 10000 01110 00001 00001 11110',
  T:'11111 00100 00100 00100 00100 00100 00100',
  A:'01110 11011 10001 11111 10001 10001 10001',
  R:'11110 10001 10001 11110 10100 10010 10001',
  F:'11111 10000 10000 11110 10000 10000 10000',
  L:'10000 10000 10000 10000 10000 10000 11111',
};

function title(ctx: Brush) {
  if (zh) { text(ctx, '星 落 果 园', 640, 182, 82, gold); return; }
  const size = 12;
  for (const [offset, color] of [[9, ink], [5, '#b84e25'], [0, gold]] as const) {
    [...'STARFALL'].forEach((c, index) => {
      glyphs[c].split(' ').forEach((line, row) => {
        ctx.fillStyle = !offset && row < 3 ? ivory : color;
        [...line].forEach((bit, j) => {
          if (bit === '1') ctx.fillRect(356 + (6 * index + j) * size, 114 + row * size + offset, size + 4, size);
        });
      });
    });
  }
  text(ctx, '✦   O R C H A R D   ✦', 640, 241, 32, gold);
}

export function hoveredCard(x: number, y: number) {
  if (y < 270 || y >= 485) return -1;
  return [0, 1, 2].find(i => x >= 186 + 310 * i && x < 474 + 310 * i) ?? -1;
}

export function drawInterface(ctx: Brush, run: Run, screen: Screen, muted: boolean, selected: number, best: number) {
  ctx.clearRect(0, 0, 1280, 720);
  if (screen !== 'playing') {
    ctx.fillStyle = screen === 'ready' ? '#06142745' : '#070e20ba';
    ctx.fillRect(0, 0, 1280, 720);
  }
  hud(ctx, run, muted, screen);
  if (screen === 'playing') {
    if (run.elapsed < 6) text(ctx, say('Collect the green gems to level up', '拾取绿色宝石升级'), 640, 685, 20, mint);
    return;
  }
  if (screen === 'ready') {
    title(ctx);
    text(ctx, say('Keep the lantern lit for ', '守护灯火，坚持 ') + time(run.duration), 640, 294, 25);
    frame(ctx, 410, 494, 460, 66, '#ffe5a6', '#f1a948');
    ctx.fillStyle = ink;
    ctx.font = 'bold 26px "Trebuchet MS", "Microsoft YaHei", sans-serif';
    ctx.fillText(say('MOVE TO BEGIN', '移动开始'), 640, 527);
    text(ctx, say('WASD, arrows or hold to move   ·   Auto attack', 'WASD、方向键或按住移动   ·   自动攻击'), 640, 601, 22);
    text(ctx, say('P  Pause     M  Sound', 'P  暂停     M  声音'), 640, 647, 19, mint);
    return;
  }
  if (screen === 'upgrade') {
    text(ctx, say('LEVEL ', '等级 ') + run.level, 640, 144, 25, mint);
    text(ctx, say('Choose a blessing', '选择一项祝福'), 640, 200, 49);
    run.offers.forEach((key, i) => {
      const x = 186 + i * 310, lit = i === selected;
      const [icon, label, description] = cards[key];
      frame(ctx, x, 270, 288, 215, lit ? gold : '#4e7777', lit ? '#2c4349' : '#192c3b');
      text(ctx, String(i + 1), x + 26, 300, 19, lit ? gold : mint);
      text(ctx, icon, x + 144, 329, 53, lit ? gold : mint);
      text(ctx, label, x + 144, 394, 28);
      text(ctx, description, x + 144, 443, 21, mint);
    });
    text(ctx, say('Choose with 1, 2, 3 or tap a blessing', '按 1、2、3 或点选一项祝福'), 640, 550, 22);
    return;
  }
  const pause = screen === 'paused', victory = screen === 'won';
  text(ctx, pause ? say('Paused', '已暂停') : victory ? say('Dawn breaks!', '迎来晨曦！') : say('Lantern faded', '灯火熄灭'), 640, 245, 60, gold);
  text(ctx, time(run.elapsed) + say(' survived   ·   ', ' 存活   ·   ') + run.kills + say(' cleared   ·   Best ', ' 击败   ·   最佳 ') + best, 640, 330, 25);
  frame(ctx, 444, 407, 392, 72, gold, '#243952');
  text(ctx, pause ? say('Resume   [P]', '继续   [P]') : say('Try again   [R]', '重新开始   [R]'), 640, 443, 28, mint);
}
