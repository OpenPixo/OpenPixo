import { gameEffectShapes, type GameEffectDrawRequest, type GameEffectDrawResponse } from '@openpixo/contracts';
import { launchInstalledBrowser } from '../browser-capture.js';

const LIMIT_MS = 30_000;

/** Plays the effect with the very player that a web game gets, and lays moments of it over a picture of the game. Runs inside the page. */
const PAGE = `(async () => {
  const { script, request, shapes } = given, { effect, then, at, from, speed, size, aim, to, dials = {}, over, art = {} } = request;
  const COLUMNS = 4, PICTURES = 12, TILE = 384, GAP = 4, CAPTION = 24, SHAPE = 0.75, SMALLEST = 280, FRAME = 1 / 60, LONGEST = 8, LINGERS = 1.2;
  const player = await import(URL.createObjectURL(new Blob([script], { type: 'text/javascript' })));
  // Games draw with either of them, and one takes what the other does not.
  const faults = new Set();
  for (const kind of ['webgl', 'webgl2']) {
    const gl = document.createElement('canvas').getContext(kind);
    if (!gl) { if (kind === 'webgl') return { drawing: null, faults: [] }; continue; }
    const painter = new player.EffectPainter(gl);
    for (const [name, text] of Object.entries({ ...then?.looks, ...effect.looks })) {
      const fault = painter.fault([text].flat().join('\\n'));
      // The browser counts the lines of the look: ERROR: 0:3: 'x' : undeclared identifier
      if (fault && ![...faults].some(one => one.startsWith('The look "' + name + '"'))) faults.add('The look "' + name + '" does not compile: ' + fault.split('\\n').filter(line => /^ERROR/.test(line)).slice(0, 3).map(line => line.replace(/^ERROR: \\d+:(\\d+): */, 'line $1: ').trim()).join('; '));
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  if (faults.size) return { drawing: null, faults: [...faults] };
  const picture = async (base64, type) => createImageBitmap(await (await fetch('data:' + type + ';base64,' + base64)).blob());
  const disc = document.createElement('canvas');
  disc.width = disc.height = 64;
  const ink = disc.getContext('2d');
  ink.fillStyle = '#cfc8bd';
  ink.beginPath(); ink.arc(32, 32, 30, 0, 7); ink.fill();
  const arts = new Map(await Promise.all(Object.entries(art).map(async ([name, base64]) => [name, await picture(base64, 'image/png')]))), scene = over ? { ...over, image: await picture(over.image, 'image/jpeg') } : null;
  const way = from ? Math.hypot(at[0] - from[0], at[1] - from[1]) : 0, turned = Object.keys(dials).filter(dial => dials[dial][0] !== dials[dial][1]), arrives = from ? way / speed : turned.length ? turned.length * LINGERS + 0.4 : LINGERS, start = from ?? at, heading = from ? Math.atan2(at[1] - from[1], at[0] - from[0]) : aim;
  // What the game gives it while it runs. Dials are turned one after the other, a blade swings there and back, an oval is a figure 100 pixels high.
  const smooth = part => { const k = Math.max(0, Math.min(1, part)); return k * k * (3 - 2 * k); };
  const blade = (time, x, y) => { const beat = 0.8, nth = Math.floor(time / beat), part = smooth((time - nth * beat - 0.15) / 0.2), turn = -2.3 + 3.1 * (nth % 2 ? 1 - part : part), hilt = [x + 12 * size, y - 60 * size]; return [30, 105].map(far => ({ x: hilt[0] + Math.cos(turn) * far * size, y: hilt[1] + Math.sin(turn) * far * size })); };
  const oval = (x, y) => Array.from({ length: 90 }, (_, i) => { const ox = Math.cos(i / 90 * Math.PI * 2), oy = Math.sin(i / 90 * Math.PI * 2); return { x: x + ox * 24 * size, y: y + (oy * 50 - 50) * size, out: { x: ox, y: oy } }; });
  const figure = shapes.some(({ trail }) => !trail);
  const feed = (run, time, x, y) => {
    for (const [dial, [low, high]] of Object.entries(dials)) { const i = turned.indexOf(dial), each = (from ? arrives : LINGERS * turned.length) / turned.length; run.set(dial, i < 0 ? high : low + (high - low) * Math.max(0, Math.min(1, (time - each * i) / each))); }
    for (const { name, trail } of shapes) run.shape(name, trail ? blade(time, x, y) : oval(x, y));
  };
  // Played twice from the same seeds: first to see how long and how wide it is, then to draw.
  const play = see => {
    const fx = player.canvasEffects({ find: () => effect, picture: name => arts.get(name) ?? disc }), run = fx.play(effect, { x: start[0], y: start[1] }, { size, aim: heading, seed: 1, ...(to ? { to: { x: to[0], y: to[1] } } : {}) });
    let gone = false, frame = 0;
    feed(run, 0, start[0], start[1]);
    see(fx, frame);
    for (let time = FRAME; time <= LONGEST; time += FRAME) {
      if (!gone) {
        const part = from ? Math.min(1, time / arrives) : 0;
        const x = start[0] + (at[0] - start[0]) * part, y = start[1] + (at[1] - start[1]) * part;
        run.move(x, y);
        feed(run, time, x, y);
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
  const chosen = [...new Set(Array.from({ length: PICTURES }, (_, i) => i === PICTURES - 1 ? last : from || turned.length || shapes.length ? Math.round(last * i / (PICTURES - 1)) : sums.findIndex(sum => sum >= sums.at(-1) * (i / (PICTURES - 1)) ** 1.5)))];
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
    for (const place of ['ground', 'behind', 'before', 'front']) {
      if (place === 'before' && figure && !scene) { context.fillStyle = '#7d8794'; context.beginPath(); context.ellipse(at[0], at[1] - 50 * size, 24 * size, 50 * size, 0, 0, 7); context.fill(); }
      fx.draw(context, place);
    }
    const x = GAP + i % columns * (TILE + GAP), y = GAP + Math.floor(i / columns) * (high + CAPTION);
    paper.drawImage(tile, x, y, TILE, high);
    paper.fillStyle = '#ffffff';
    paper.fillText((frame * FRAME).toFixed(2) + ' s', x + 4, y + high + 17);
  });
  return { drawing: { image: sheet.toDataURL('image/jpeg', 0.9).split(',')[1], seconds: Math.round(last * FRAME * 100) / 100, most, size: reach }, faults: [] };
})()`;

/** Without a drawing when no installed browser can draw it. `effect` has the layers of the effects it uses in their place. It is data in there: the page can reach nothing. */
export async function drawEffect(script: string, request: GameEffectDrawRequest): Promise<GameEffectDrawResponse> {
  const end = Date.now() + LIMIT_MS, browser = await launchInstalledBrowser(end, process.platform === 'win32' ? ['--use-angle=d3d11', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader']);
  if (!browser) return { drawing: null, faults: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, permissions: [], offline: true }), page = await context.newPage();
    await page.evaluate(given => { Object.assign(globalThis, { given }); }, { script, request, shapes: gameEffectShapes(request.effect) });
    return await Promise.race([page.evaluate(PAGE) as Promise<GameEffectDrawResponse>, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Drawing the effect took too long')), Math.max(1, end - Date.now())); })]);
  } finally { clearTimeout(timer); await browser.close().catch(() => {}); }
}
