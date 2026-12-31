import type { GameEffectDrawing, GameEffectDrawRequest } from '@openpixo/contracts';
import { launchInstalledBrowser } from '../browser-capture.js';

const LIMIT_MS = 30_000;

/** Plays the effect with the very player that a web game gets, and lays moments of it over a picture of the game. Runs inside the page. */
const PAGE = `(async () => {
  const { script, request } = given, { effect, then, at, from, speed, size, aim, over, art = {} } = request;
  const COLUMNS = 4, PICTURES = 12, TILE = 384, GAP = 4, CAPTION = 24, SHAPE = 0.75, SMALLEST = 280, FRAME = 1 / 60, LONGEST = 6, LINGERS = 1.2;
  const player = await import(URL.createObjectURL(new Blob([script], { type: 'text/javascript' })));
  if (!document.createElement('canvas').getContext('webgl')) return null;
  const picture = async (base64, type) => createImageBitmap(await (await fetch('data:' + type + ';base64,' + base64)).blob());
  const disc = document.createElement('canvas');
  disc.width = disc.height = 64;
  const ink = disc.getContext('2d');
  ink.fillStyle = '#cfc8bd';
  ink.beginPath(); ink.arc(32, 32, 30, 0, 7); ink.fill();
  const arts = new Map(await Promise.all(Object.entries(art).map(async ([name, base64]) => [name, await picture(base64, 'image/png')]))), scene = over ? { ...over, image: await picture(over.image, 'image/jpeg') } : null;
  const way = from ? Math.hypot(at[0] - from[0], at[1] - from[1]) : 0, arrives = from ? way / speed : LINGERS, start = from ?? at, heading = from ? Math.atan2(at[1] - from[1], at[0] - from[0]) : aim;
  // Played twice from the same seeds: first to see how long and how wide it is, then to draw.
  const play = see => {
    const fx = player.canvasEffects({ find: () => effect, picture: name => arts.get(name) ?? disc }), run = fx.play(effect, { x: start[0], y: start[1] }, { size, aim: heading, seed: 1 });
    let gone = false, frame = 0;
    see(fx, frame);
    for (let time = FRAME; time <= LONGEST; time += FRAME) {
      if (!gone) {
        const part = from ? Math.min(1, time / arrives) : 0;
        run.move(start[0] + (at[0] - start[0]) * part, start[1] + (at[1] - start[1]) * part);
        if (time >= arrives) { gone = true; run.stop(); if (then) fx.play(then, { x: at[0], y: at[1] }, { size, aim: heading, seed: 2 }); }
      }
      fx.advance(FRAME);
      see(fx, ++frame);
      if (!fx.core.busy || (gone && !fx.core.busy)) break;
    }
  };
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, weights = [];
  let most = 0;
  play(fx => {
    let weight = 0;
    for (const { data, look } of fx.core.build(player.viewOf)) {
      weight += data.length / player.CORNER / 6;
      // Six corners at a time are one piece or a strip of one. A soft light is seen in the middle of its square only.
      const seen = look.id === 0 || look.id === 13 ? 0.55 : 0.9;
      for (let i = 0; i + 6 * player.CORNER <= data.length; i += 6 * player.CORNER) {
        if (data[i + 8] < 0.12 || data[i + 9] > 0.8) continue;
        const xs = [0, 1, 2, 3, 4, 5].map(k => data[i + k * player.CORNER]), ys = [0, 1, 2, 3, 4, 5].map(k => data[i + k * player.CORNER + 1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        box.x0 = Math.min(box.x0, cx + (x0 - cx) * seen); box.x1 = Math.max(box.x1, cx + (x1 - cx) * seen); box.y0 = Math.min(box.y0, cy + (y0 - cy) * seen); box.y1 = Math.max(box.y1, cy + (y1 - cy) * seen);
      }
    }
    weights.push(weight);
    most = Math.max(most, fx.core.pieces);
  });
  while (weights.length > 1 && !weights.at(-1)) weights.pop();
  if (box.x0 > box.x1) Object.assign(box, { x0: at[0] - 50, x1: at[0] + 50, y0: at[1] - 50, y1: at[1] + 50 });
  const reach = [Math.round(box.x1 - box.x0), Math.round(box.y1 - box.y0)], middle = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
  let wide = Math.max(SMALLEST, reach[0] * 1.08, reach[1] * 1.08 / SHAPE);
  if (scene) wide = Math.min(wide, scene.width, scene.height / SHAPE);
  const inside = (value, limit) => Math.max(0, Math.min(value, limit)), left = scene ? inside(middle[0] - wide / 2, scene.width - wide) : middle[0] - wide / 2, top = scene ? inside(middle[1] - wide * SHAPE / 2, scene.height - wide * SHAPE) : middle[1] - wide * SHAPE / 2;
  // Where much is on the way the pictures lie close together, the quiet end gets few. Something that flies is shown evenly.
  const last = weights.length - 1, sums = [];
  for (const weight of weights) sums.push((sums.at(-1) ?? 0) + Math.min(weight, 12) + 0.5);
  const chosen = [...new Set(Array.from({ length: PICTURES }, (_, i) => i === PICTURES - 1 ? last : from ? Math.round(last * i / (PICTURES - 1)) : sums.findIndex(sum => sum >= sums.at(-1) * (i / (PICTURES - 1)) ** 1.5)))];
  const high = TILE * SHAPE, columns = Math.min(COLUMNS, chosen.length), sheet = document.createElement('canvas'), tile = document.createElement('canvas'), paper = sheet.getContext('2d'), context = tile.getContext('2d'), scale = TILE * 2 / wide;
  sheet.width = columns * (TILE + GAP) + GAP;
  sheet.height = Math.ceil(chosen.length / columns) * (high + CAPTION) + GAP;
  tile.width = TILE * 2;
  tile.height = high * 2;
  paper.fillStyle = '#1b1b22';
  paper.fillRect(0, 0, sheet.width, sheet.height);
  paper.font = '14px "Segoe UI", Arial, sans-serif';
  paper.imageSmoothingQuality = 'high';
  play((fx, frame) => {
    const i = chosen.indexOf(frame);
    if (i < 0) return;
    context.resetTransform();
    if (scene) {
      const sx = scene.image.width / scene.width, sy = scene.image.height / scene.height;
      context.drawImage(scene.image, left * sx, top * sy, wide * sx, wide * SHAPE * sy, 0, 0, tile.width, tile.height);
    } else {
      // Squares of 100 pixels, so that sizes can be read off.
      const step = 100 * scale;
      for (let y = Math.floor(top / 100); y * 100 < top + wide * SHAPE; y++) for (let x = Math.floor(left / 100); x * 100 < left + wide; x++) { context.fillStyle = (x + y) % 2 ? '#545454' : '#4c4c4c'; context.fillRect((x * 100 - left) * scale, (y * 100 - top) * scale, step + 1, step + 1); }
    }
    context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    for (const place of ['ground', 'among', 'front']) fx.draw(context, place);
    const x = GAP + i % columns * (TILE + GAP), y = GAP + Math.floor(i / columns) * (high + CAPTION);
    paper.drawImage(tile, x, y, TILE, high);
    paper.fillStyle = '#ffffff';
    paper.fillText((frame * FRAME).toFixed(2) + ' s', x + 4, y + high + 17);
  });
  return { image: sheet.toDataURL('image/jpeg', 0.9).split(',')[1], seconds: Math.round(last * FRAME * 100) / 100, most, size: reach };
})()`;

/** Null when no installed browser can draw it. The effect is data in there: the page can reach nothing. */
export async function drawEffect(script: string, request: GameEffectDrawRequest): Promise<GameEffectDrawing | null> {
  const end = Date.now() + LIMIT_MS, browser = await launchInstalledBrowser(end, process.platform === 'win32' ? ['--use-angle=d3d11', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader']);
  if (!browser) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, permissions: [], offline: true }), page = await context.newPage();
    await page.evaluate(given => { Object.assign(globalThis, { given }); }, { script, request });
    return await Promise.race([page.evaluate(PAGE) as Promise<GameEffectDrawing | null>, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Drawing the effect took too long')), Math.max(1, end - Date.now())); })]);
  } finally { clearTimeout(timer); await browser.close().catch(() => {}); }
}
