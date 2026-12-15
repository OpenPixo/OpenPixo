import Phaser from 'phaser';

type Brush = CanvasRenderingContext2D;
type Paint = (ctx: Brush) => void;

// Everything here is local pixel art. All positions in a texture are whole pixels.
function texture(scene: Phaser.Scene, name: string, width: number, height: number, draw: Paint) {
  const canvas = scene.textures.createCanvas(name, width, height)!;
  const ctx = canvas.getContext();
  ctx.imageSmoothingEnabled = false;
  draw(ctx);
  canvas.refresh();
  canvas.setFilter(Phaser.Textures.FilterMode.NEAREST);
}

function glow(ctx: Brush, x: number, y: number, size: number, color: string) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, size);
  light.addColorStop(0, color);
  light.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = light;
  ctx.fillRect(x - size, y - size, size * 2, size * 2);
}

function rect(ctx: Brush, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function oval(ctx: Brush, x: number, y: number, rx: number, ry: number, color: string) {
  for (let dy = -ry; dy <= ry; dy++) {
    const span = Math.round(rx * Math.sqrt(1 - (dy / ry) ** 2));
    rect(ctx, x - span, y + dy, span * 2 + 1, 1, color);
  }
}

function orchard(ctx: Brush) {
  // Scenery uses a separate seed so art edits can never affect a run.
  let seed = 2345;
  function roll(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  const ground = ['#123337', '#163c3c', '#14383a', '#193f3c'];
  rect(ctx, 0, 0, 640, 360, ground[0]);
  for (let i = 0; i < 640; i++) {
    oval(ctx, roll(640), roll(360), 9 + roll(27), 3 + roll(13), ground[roll(4)]!);
  }
  glow(ctx, 320, 180, 330, '#4f9c681f');

  // Cracked flagstones and two weathered rings around the old sundial.
  for (let i = 0; i < 300; i++) {
    const a = roll(1000) * Math.PI / 500;
    const d = (roll(2) ? 121 : 223) + roll(21) - 10;
    const x = 320 + Math.cos(a) * d, y = 183 + Math.sin(a) * d * .76;
    const w = 4 + roll(14), h = 2 + roll(6);
    rect(ctx, x, y + 1, w, h, '#102d35');
    rect(ctx, x, y, w, h, ['#274646','#294a48','#204443'][roll(3)]!);
    rect(ctx, x + 1, y, w - 2, 1, '#34544e');
  }
  for (let i = 0; i < 1800; i++) {
    const a = i * Math.PI / 900;
    const d = i % 10 < 4 ? 82 : 86;
    if (i % 225 > 14 && roll(9)) rect(ctx, 320 + Math.cos(a) * d, 182 + Math.sin(a) * d * .78, 1, 1, '#46735a');
  }
  for (let i = 0; i < 8; i++) {
    const x = 320 + Math.cos(i * Math.PI / 4) * 84, y = 182 + Math.sin(i * Math.PI / 4) * 65;
    for (let j = -5; j <= 5; j++) {
      rect(ctx, x + Math.abs(j) - 5, y + j, 1, 1, '#70a072');
      rect(ctx, x - Math.abs(j) + 5, y + j, 1, 1, '#70a072');
    }
    rect(ctx, x - 1, y - 1, 3, 3, '#628969');
  }
  for (let i = 0; i < 2250; i++) {
    const x = roll(640), y = roll(360);
    const color = ['#246153', '#1b5047', '#102e36', '#376451'][roll(4)]!;
    rect(ctx, x, y, 1 + roll(3), 1, color);
    if (roll(4) === 0) {
      rect(ctx, x + 1, y - 2, 1, 2, color);
      rect(ctx, x + 3, y - 1, 1, 1, color);
    }
  }

  // Dense overhanging foliage, with small patches of starlit flowers.
  const shrub = (x: number, y: number, r: number) => {
    oval(ctx, x, y + 4, r + 3, r, '#0c2330');
    for (let i = 0; i < 14; i++) {
      const u = x + roll(2 * r) - r, v = y + roll(r) - r / 2;
      const size = 3 + roll(6);
      oval(ctx, u, v, size, size - 1, '#112b38');
      oval(ctx, u, v - 2, size - 1, size - 1, '#15504b');
      oval(ctx, u, v - 4, size - 2, size - 2, '#24705a');
      rect(ctx, u - 2, v - size, 3, 1, '#419267');
    }
    if (!roll(3)) {
      rect(ctx, x - 2, y - 4, 5, 4, '#b44263');
      rect(ctx, x - 1, y - 5, 3, 2, '#ff8c76');
      rect(ctx, x + 1, y - 7, 2, 2, '#96b359');
    }
  };
  for (let x = -8; x < 660; x += 12) {
    shrub(x, 23 + roll(13), 9 + roll(9));
    shrub(x, 359 - roll(12), 11 + roll(6));
  }
  for (let y = 12; y < 370; y += 12) {
    const width = Math.floor(Math.abs(y - 180) / 8);
    shrub(roll(width + 4) - 7, y, 10 + roll(8));
    shrub(646 - roll(width + 4), y, 10 + roll(8));
  }
  for (let i = 0; i < 57; i++) {
    const x = roll(640), y = 35 + roll(310);
    if (Math.abs(x - 320) < 190 && Math.abs(y - 180) < 90) continue;
    for (let j = 0; j < 5; j++) {
      const u = x + roll(19), v = y + roll(9);
      rect(ctx, u, v + 1, 1, 3, '#36845b');
      rect(ctx, u - 1, v, 3, 1, '#ce6b78');
      rect(ctx, u, v - 1, 1, 3, '#ed9680');
      rect(ctx, u, v, 1, 1, '#ffdf88');
    }
  }
  for (const x of [55, 585]) {
    for (const y of [78, 306]) {
      oval(ctx, x, y + 6, 13, 4, '#102a32');
      rect(ctx, x - 6, y - 4, 13, 10, '#314950');
      rect(ctx, x - 8, y, 17, 5, '#456060');
      rect(ctx, x - 8, y, 17, 1, '#70937c');
      rect(ctx, x - 3, y - 13, 7, 10, '#ff9842');
      rect(ctx, x - 6, y - 15, 13, 3, '#3c5156');
      rect(ctx, x - 3, y - 17, 7, 3, '#71846d');
      rect(ctx, x - 1, y - 19, 3, 2, '#b7af73');
      glow(ctx, x, y - 7, 38, '#ff924b7c');
      rect(ctx, x - 2, y - 11, 5, 7, '#ffeb95');
    }
  }
  const edge = ctx.createRadialGradient(320, 184, 138, 320, 184, 369);
  edge.addColorStop(0, '#05142900');
  edge.addColorStop(1, '#050e24aa');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 640, 360);
}

const palette: Record<string,string> = {
  k:'#11132b', b:'#302249', p:'#673973', v:'#b05be5', l:'#ecaafa', w:'#fffad6',
  t:'#197880', m:'#55f2d1', g:'#a8f790', y:'#ffe070', o:'#ff9a35', r:'#cc482f',
  a:'#e03974', f:'#ff8394', n:'#405998', s:'#829cfb', e:'#284039'
};

// Dots are transparent. Each other letter is a swatch from the palette above.
const sprites = {
  keeper: [
    '..........k.........',
    '.........kyk........',
    '......k.koyok.k.....',
    '.....kokoywyokok....',
    '.....koyywyyoook....',
    '....kryyyyyyyork....',
    '...kroyooooooorkk...',
    '..kryokkkkkkkkork...',
    '..kookbbbbbbbbkok...',
    '..kyokbkwbbkwbkok...',
    '..kookbkwbbkwbkok...',
    '...krkkbbbbbbkork...',
    '....krrkkkkkkrrk....',
    '...kkttmmmmmmttk....',
    '.kmtktkktyytkttkk...',
    'kttkktkktootktkoyk..',
    '.kkkktkttttttkkywk..',
    '...ktkttttttttkook..',
    '..kmmtttttttttmkk...',
    '...kkkkkkkkkkkkk....',
    '.....kbbk..kbbk.....',
    '.....kkkk..kkkk.....',
  ],
  moth: [
    '.kkk..k...k..kkk.',
    'klvlkk.k.k.kklvlk',
    'kvllvvkkkkkvvllvk',
    'kpvlvpkbbbkpvlvpk',
    '.kpvvkbwkwbkvvpk.',
    '..kppkbwkwbkppk..',
    '...kkkbpppbkkk...',
    '..kvpvkpppkvpvk..',
    '..klvpkvbvkpvlk..',
    '...kkk.kkk.kkk...',
  ],
  thorn: [
    '....k..k..k....',
    '...kfkkrkkfk...',
    '..kafaaafafak..',
    'kkafaaaaaaafakk',
    'kfaaakkkkkaaafk',
    '.kakfbbbbbfkak.',
    '.krkbwwbwwbkrk.',
    'kkakbbybybbkakk',
    'kfaakbbbbbkaafk',
    '.kkarkkkkkraak.',
    '..kkakkkkakkk..',
    '....k.....k....',
  ],
  beetle: [
    '....kk.....kk....',
    '...ksk.....ksk...',
    '...ksnkkkkknsk...',
    '..knssnnnnnssnk..',
    '.knsnsnnnnnsnsnk.',
    '.knnnnbkkkbnnnnk.',
    'kkbbbkbbbbbkbbbkk',
    'kbknkbyybyybknkbk',
    '.kkbkbooboobkbkk.',
    'kkbnkbbbbbbbknbkk',
    'kbbbnkkkkkkknbbbk',
    '.kkknnnbbbnnnkkk.',
    '...kkknnnnnkkk...',
    '..kk..kkkkk..kk..',
  ],
  heart: ['.kkk.kkk.','kfffkfffk','kfwfaaaak','kffaaaaak','.kaaaaak.','..kaaak..','...krk...','....k....'],
  gem: ['...k...','..kmk..','.kmwwk.','kmwwmmk','kmwmmtk','.kmmtk.','..ktk..','...k...'],
  spark: ['..y..','.ywy.','ywwwy','.ywy.','..y..'],
};

export function paintArt(scene: Phaser.Scene) {
  texture(scene, 'orchard', 640, 360, orchard);
  texture(scene, 'halo', 80, 80, ctx => glow(ctx, 40, 40, 40, '#ffe57a80'));
  texture(scene, 'shadow', 32, 14, ctx => oval(ctx, 16, 7, 15, 6, '#07102780'));
  for (const [key, rows] of Object.entries(sprites)) {
    texture(scene, key, Math.max(...rows.map(row => row.length)), rows.length, ctx => {
      rows.forEach((row, y) => [...row].forEach((swatch, x) => {
        if (swatch !== '.') rect(ctx, x, y, 1, 1, palette[swatch]!);
      }));
    });
  }
}
