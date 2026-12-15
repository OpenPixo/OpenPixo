import type { KitId, State } from './kit';
import type { Perspective } from './view';

// Each board reads the same snapshots as the playtest runner. Keep rules in the SDK module.
const stats: Record<KitId, string[]> = {
  deckbuilder: ['round', 'score', 'goal', 'coins', 'lives'],
  farming: ['season', 'day', 'coins', 'ready', 'harvested'],
  'survival-craft': ['hp', 'satiety', 'wood', 'kits', 'food'],
  'tower-defense': ['wave', 'hp', 'gold', 'kills', 'towers'],
  tactics: ['turn', 'hp', 'enemyHp', 'actions', 'distance'],
  management: ['day', 'coins', 'target', 'price', 'demand'],
  rpg: ['level', 'hp', 'mana', 'power', 'xp'],
};

const cream = '#fff5da', gold = '#ffd17a', mint = '#9de7c6', ink = '#152138', coral = '#fa8369';
const sprites = {
  player: ['..aaaa..', '.aaaaaa.', '.wawaaa.', '..aaaa..', '.aaggga.', 'aaagggga', '..a..a..'],
  enemy: ['a......a', 'aa.aa.aa', '.aaaaaa.', '.wawwaw.', '.aaaaaa.', '..aaaa..', '.aa..aa.'],
  crop: ['....a...', '...aa...', 'gaa.a..a', '.gaa.aa.', '...gaa..', '....g...', '....g...'],
  tower: ['aa.aa.aa', 'aaaaaaaa', '.awwwwa.', '.aaggaa.', '.aaaaaa.', '.a.ww.a.', 'aa.ww.aa'],
  crate: ['gggggggg', 'gaaaaawg', 'gwaaaawg', 'gawwwaag', 'gaawwaag', 'gawaaawg', 'gggggggg'],
  card: ['..aaaa..', '.agggga.', 'aaagwaaa', 'aaggggaa', '.aaaaaa.', '..aaaa..', '...aa...'],
};

export function drawBoard(
  ctx: CanvasRenderingContext2D, id: KitId, mode: Perspective, s: State,
  art: (key: string) => CanvasImageSource | undefined,
  bind: (command: string | number, contains: (x: number, y: number) => boolean, slot?: number) => boolean,
) {
  ctx.save();
  ctx.translate(36, 92);
  ctx.beginPath();
  ctx.roundRect(0, 0, 790, 535, 20);
  ctx.clip();
  const text = (label: unknown, x: number, y: number, size = 22, color = cream, width = 720) => {
    ctx.font = `bold ${size}px "Trebuchet MS", sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(label), x, y, width);
  };
  const box = (x: number, y: number, w: number, h: number, color: string, r = 6) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  const shape = (points: number[][], color: string) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  const area = (command: string, left: number, top: number, width: number, height: number, slot?: number) =>
    bind(command, (x, y) => x >= left && x < left + width && y >= top && y < top + height, slot);
  const sprite = (kind: keyof typeof sprites, x: number, y: number, size: number, tint: string, key = String(kind)) => {
    const image = art(key) ?? art(kind);
    if (image) {
      ctx.drawImage(image, x - size / 2, y - size, size, size);
      return;
    }
    const pixel = size / 8;
    sprites[kind].forEach((row, line) => {
      for (let i = 0; i < row.length; i++) {
        if (row[i] === '.') continue;
        ctx.fillStyle = row[i] === 'w' ? ink : row[i] === 'g' ? gold : tint;
        ctx.fillRect(x + (i - 4) * pixel, y + (line - 7) * pixel, pixel + 0.3, pixel + 0.3);
      }
    });
  };
  const stage = art('background');
  if (stage) ctx.drawImage(stage, 0, 0, 790, 535);
  else {
    const dusk = ctx.createLinearGradient(0, 70, 0, 440);
    dusk.addColorStop(0, '#2d4572');
    dusk.addColorStop(1, id === 'farming' ? '#79b497' : '#8d6798');
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, 790, 535);
    for (let i = 0; i < 66; i++) box((i * 263) % 781, 80 + (i * 47) % 227, i % 3 + 1, 3, '#ffe9c6aa');
    ctx.fillStyle = '#f7d39c';
    ctx.beginPath();
    ctx.arc(656, 196, 46, 0, 2 * Math.PI);
    ctx.fill();
    for (let i = -1; i <= 7; i++) {
      const x = i * 132;
      shape([[x - 100, 420], [x + 83, 223 + (i * 61) % 95], [x + 276, 420]], '#35486d');
      shape([[x - 125, 435], [x, 275 + (i * 27) % 70], [x + 165, 435]], '#283e58');
    }
    box(0, 395, 790, 140, '#294358', 0);
  }
  let detail = '';
  if (id === 'tower-defense' || id === 'tactics') {
    const tower = id === 'tower-defense';
    const grid = (tower ? s.grid : s) as { width: number; height: number };
    const { width, height } = grid;
    const iso = mode === 'isometric-2d';
    const size = iso ? 620 / (width + height) : Math.min(723 / width, 300 / height);
    const tiles = Array.from({ length: width * height }, (_, index) => {
      const col = index % width - (width - 1) / 2, row = Math.floor(index / width) - (height - 1) / 2;
      return { index, x: 395 + size * (iso ? col - row : col), y: 288 + size * (iso ? (col + row) / 2 : row) };
    }).sort((a, b) => a.y - b.y);
    const moves = new Map([
      ['1,0', 'move'], ['-1,0', 'west'], ['0,-1', 'north'], ['0,1', 'south'], ['0,0', 'hold'],
    ]);
    for (const { x, y, index } of tiles) {
      const mark = tower ? '' : String(s.board)[index];
      const road = tower && (s.path as number[]).includes(index);
      const off = size - 2;
      const at = (px: number, py: number) => iso
        ? Math.abs(px - x) + 2 * Math.abs(py - y) <= off
        : Math.max(Math.abs(px - x), Math.abs(py - y)) <= off / 2;
      const dx = index % width - Number(s.playerX);
      const dy = Math.floor(index / width) - Number(s.playerY);
      const command = tower ? index : moves.get(`${dx},${dy}`);
      const legal = command !== undefined && bind(command, at);
      const color = road ? '#bc9763' : mark === '#' ? '#17273f' : mark === '+' ? '#669687'
        : legal ? '#407d83' : '#3a5869';
      if (iso) shape([[x, y - off / 2], [x + off, y], [x, y + off / 2], [x - off, y]], color);
      else box(x - off / 2, y - off / 2, off, off, color);
      const occupied = tower && (s.placements as { cell: number; level: number }[]).find(p => p.cell === index);
      const foe = tower && (s.enemies as { cell: number }[]).some(e => e.cell === index);
      if (occupied) {
        sprite('tower', x, y + 10, size * 0.85, mint);
        text(occupied.level, x, y + 8, 18);
      } else if (mark === 'E' || foe) sprite('enemy', x, y + 10, size * 0.76, coral);
      else if (mark === 'P') sprite('player', x, y + 10, size * 0.76, mint);
      else if (tower && legal) text(index, x, y, 19, road ? ink : cream);
      else if (tower && road) text('•', x, y, 20, ink);
      else if (mark === '+') text('+', x, y, 27, mint);
    }
    detail = tower ? `Wave ${s.wave} of ${s.waves}    /    ${s.targets} targets`
      : `${s.inCover ? 'In cover' : 'Open ground'}    /    + cover      •      dark tiles block movement`;
  } else if (id === 'survival-craft') {
    const iso = mode === 'isometric-2d';
    const occupied = s.occupied as number[], blocked = s.blocked as number[], sites = s.buildable as number[];
    const tiles = Array.from({ length: 15 }, (_, i) => {
      const a = i % 5 - 2, b = Math.floor(i / 5) - 1;
      return { i, x: 395 + (iso ? (a - b) * 68 : a * 119), y: 299 + (iso ? (a + b) * 34 : b * 83) };
    }).sort((a, b) => a.y - b.y);
    if (!s.daylight) box(0, 80, 790, 376, '#05123399', 0);
    for (const { i, x, y } of tiles) {
      const build = sites.includes(i);
      const tint = occupied.includes(i) ? '#aa7346' : build ? '#75bf93' : i % 2 ? '#387060' : '#427f6b';
      if (iso) {
        for (const dy of [10, 0]) shape([[x, y - 33 + dy], [x + 66, y + dy], [x, y + 33 + dy],
          [x - 66, y + dy]], dy ? '#22424a' : tint);
      } else {
        box(x - 57, y - 32, 114, 84, '#283f41');
        box(x - 57, y - 36, 114, 78, tint);
      }
      const contains = (px: number, py: number) => iso ? Math.abs(px - x) + 2 * Math.abs(py - y) < 68
        : Math.abs(px - x) <= 58 && Math.abs(py - y) < 41;
      if (blocked.includes(i)) {
        bind(i === 0 ? 'gather' : 'forage', contains);
        if (i === 0) {
          box(x - 5, y - 25, 10, 36, '#75482d');
          for (const dy of [0, -12, -24]) shape([[x - 26, y - 4 + dy], [x, y - 36 + dy], [x + 26, y - 4 + dy]],
            dy === 0 ? '#1c4746' : dy === -12 ? '#256056' : '#83cf8b');
        } else sprite('crop', x, y + 17, 62, coral, 'berries');
      } else if (occupied.includes(i)) {
        // Draw the single shelter after both footprint tiles, even when their depth order changes.
        box(x - 21, y - 3, 42, 6, '#c59153');
      } else if (build && bind('build', contains, i)) text(s.rotation ? (iso ? '↙' : '↓') : (iso ? '↘' : '→'), x, y, 28, ink);
      else {
        box(x - 19, y + 5, 4, 8, '#afe29399');
        box(x - 12, y + 1, 3, 10, '#afe29399');
      }
    }
    if (occupied.length) {
      const [home, hearth] = occupied.map(index => tiles.find(tile => tile.i === index)!);
      const { x, y } = home;
      const image = art(s.insulated ? 'cabin' : 'tent');
      if (image) ctx.drawImage(image, x - 38, y - 60, 76, 76);
      else if (s.insulated) {
        box(x - 31, y - 36, 62, 52, '#74423d');
        shape([[x - 44, y - 30], [x, y - 65], [x + 44, y - 30]], coral);
        box(x - 19, y - 18, 17, 34, ink);
        box(x + 6, y - 18, 15, 15, gold);
      } else {
        shape([[x - 38, y + 12], [x, y - 51], [x + 38, y + 12]], gold);
        shape([[x - 18, y + 12], [x, y - 29], [x + 18, y + 12]], '#834636');
      }
      box(hearth.x - 23, hearth.y + 4, 46, 10, '#583d35', 4);
      if (s.fire) {
        shape([[hearth.x - 19, hearth.y + 5], [hearth.x, hearth.y - 40], [hearth.x + 19, hearth.y + 5]], coral);
        shape([[hearth.x - 11, hearth.y + 6], [hearth.x, hearth.y - 20], [hearth.x + 11, hearth.y + 6]], gold);
      }
    }
    box(168, 93, 608, 38, ink, 16);
    text(`Nights ${s.nights}/${s.target}     ·     ${s.hour}:00     ·     ${s.weather}     ·     Fire ${s.fire ? 'lit' : 'out'}`, 472, 112, 19);
    detail = s.phase === 'won' ? 'Rescue arrived. Your camp survived!' : s.phase === 'defeated' ? 'Expedition lost. Keep a shelter and eat before night.'
      : sites.length ? 'Pick a green tile to pitch the tent in the arrow direction.'
      : !s.shelters ? 'Gather wood, craft a kit and build a shelter before nightfall.'
      : 'Eat before sleeping. A fire protects against the cold for one night.';
  } else if (id === 'farming') {
    const fields = s.fields as { daysLeft: number; id: string; slot: number }[];
    const plots = Math.min(8, Number(s.plots));
    const size = Math.min(196, 720 / plots);
    for (let i = 0; i < plots; i++) {
      const x = 395 + (i - (plots - 1) / 2) * size;
      const plot = fields.find(field => field.slot === i);
      const w = size * 0.92;
      box(x - w / 2, 327, w, 76, '#513840');
      if (mode === 'isometric-2d') shape([[x - w / 2, 329], [x, 329 - w / 4], [x + w / 2, 329], [x, 329 + w / 4]], '#aa6852');
      else box(x - w / 2, 295, w, 66, '#aa6852');
      if (plot) sprite('crop', x, 327, size * (plot.daysLeft ? 0.36 : 0.66), plot.daysLeft ? mint : '#ade552', plot.id);
      const active = area(plot ? (plot.daysLeft ? 'sleep' : 'harvest') : 'plant', x - w / 2, 230, w, 173, plot ? undefined : i);
      const label = plot ? `${plot.id} · ${plot.daysLeft ? plot.daysLeft + 'd' : 'ready'}` : active ? 'Plant here' : 'Empty';
      text(label, x, 384, 21, cream, w - 7);
    }
    const inventory = s.inventory as { id: string; harvest: number; goods: number }[];
    detail = inventory.map(i => `${i.id} ×${i.harvest}`).join('    /    ') + `    •    Crafted ${s.crafted}`;
  } else if (id === 'deckbuilder') {
    const hand = s.handCards as string[];
    const cards = hand.length ? hand : [''];
    const stride = Math.min(188, 710 / cards.length);
    text(s.encounter, 395, 130, 25);
    cards.forEach((card, i) => {
      const x = 395 + (i - (cards.length - 1) / 2) * stride;
      const color = card ? [mint, gold, coral][i % 3] : '#acbae9';
      const w = stride * 0.88;
      area(card ? (i ? 'play-' + i : 'play') : 'draw', x - w / 2, 175, w, 228);
      box(x - w / 2, 184, w, 228, ink, 12);
      box(x - w / 2, 175, w, 228, color, 12);
      box(x - w / 2 + 6, 181, w - 12, 216, '#263654', 10);
      sprite('card', x, 305, w * 0.55, color, card || 'card');
      text(card || (s.phase === 'shop' ? 'Shop' : 'Deck'), x, 357, 24, color, w * 0.82);
    });
    detail = `Deck ${s.deckSize}     /     Draw pile ${s.remaining}     /     Discarded ${s.discarded}`;
  } else if (id === 'rpg') {
    const tapFoe = (command: string) => area(command, 460, 160, 244, 230);
    if (!tapFoe('encounter') && !tapFoe('victory')) tapFoe('strike');
    for (const x of [208, 582]) box(x - 122, 355, 244, 36, '#395f68', 18);
    sprite('player', 208, 356, 122, mint);
    text(`HP ${s.hp}`, 208, 194, 26, mint);
    if (Number(s.enemyHp) > 0) {
      sprite('enemy', 582, 356, 132, coral);
      text(`HP ${s.enemyHp}`, 582, 194, 26, cream);
    } else sprite('tower', 582, 356, 100, '#b5c4ea');
    detail = `Encounter ${s.encounter} of ${s.encounters}      /      Turn ${s.turn}      /      Burn ${s.burn}`;
  } else {
    ['supplies', 'stock', 'sold'].forEach((field, i) => {
      const x = 157 + i * 238;
      area(['buy', 'produce', 'sell'][i], x - 93, 216, 186, 194);
      box(x - 93, 341, 186, 69, ink);
      box(x - 93, 341, 186, 9, [mint, gold, coral][i]);
      sprite(i === 2 ? 'tower' : 'crate', x, 341, 112, [mint, gold, coral][i], field);
      text(`${field}  ${s[field]}`, x, 379, 22);
      if (i < 2) text('→', x + 119, 298, 34);
    });
    detail = `Capacity ${s.capacity}    /    Revenue ${s.revenue}    /    Expenses ${s.expenses}`;
  }
  box(0, 0, 790, 80, '#21344e', 0);
  stats[id].forEach((key, i) => {
    const x = i * 158 + 79;
    text(key.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase(), x, 23, 16, '#b6cbd8');
    text(s[key], x, 54, 26, cream, 144);
  });
  box(0, 456, 790, 79, '#21344e', 0);
  text(detail, 395, 496, 22);
  if (s.phase) {
    box(16, 93, 142, 38, ink, 19);
    text(String(s.phase).toUpperCase(), 87, 112, 17, gold, 118);
  }
  ctx.restore();
}
