import sharp from 'sharp';
import { GAME_HUD_PREVIEW, type GameHudManifest, type GameHudPreviewMoment, type GameHudPreviewRequest, type GameHudPreviewResponse, type GameHudPreviewSide, type GameHudText } from '@openpixo/contracts';
import { asJavaScript, readSdkFile } from '../sdk-file.js';

const HOME = 'openpixo-hud';
/** Each file becomes one constant, because a page inside a sandboxed frame has nothing to import from. */
const FILES = { labels: ['web', 'pixo-labels.ts'], health: ['web', 'pixo-health.ts'], encounter: ['preview', 'encounter.ts'], stage: ['preview', 'stage.ts'] } as const;
const TOOLS = '({ ...labels, ...health, ...encounter })';

interface Shown { texts: { target: string; text: string }[]; bar?: { fill: number; trail: number; text: string } }
interface Stage { durationMs: number; draw(): string; shown(): Shown; fight: { bodies(): readonly { id: string; hp: number; max: number }[]; lifting(): readonly { fromMs: number }[] } }
interface Show { steps: number; go(step: number): void; stages(): readonly Stage[] }
interface Player {
  show(scenario: string, sides: Pick<GameHudPreviewSide, 'part' | 'style'>[], options: { stepMs: number; seed: number; calm: boolean }): Show;
  hits(scenario: string, seed: number): number[];
}

/** The very code that a game gets, and the made-up fight, as one script without imports or exports. */
export async function hudScript(sdkDir: string): Promise<string> {
  const parts = await Promise.all(Object.entries(FILES).map(async ([name, file]) => {
    const source = asJavaScript(await readSdkFile(sdkDir, HOME, ...file)), names = [...source.matchAll(/^export (?:const|function) (\w+)/gmu)].map(found => found[1]!);
    return `const ${name} = (() => {\n${source.replace(/^export (?=const|function)/gmu, '')}\nreturn { ${names.join(', ')} };\n})();`;
  }));
  const script = parts.join('\n');
  if (/<\/script|^\s*(?:import|export)\b/imu.test(script)) throw new Error('The HUD preview cannot be put into a page.');
  return script;
}
const loaded = (script: string): Promise<Player> => import(`data:text/javascript;base64,${Buffer.from(`${script}
export const show = (scenario, sides, options) => stage.createShow(${TOOLS}, scenario, sides, options);
export const hits = (scenario, seed) => { const fight = encounter.createEncounter(scenario, seed); return fight.advance(fight.durationMs).map(hit => hit.atMs); };`).toString('base64')}`) as Promise<Player>;

/** The moments worth a picture: just after the first and the last hit of every bout, a raised weapon between them, and how it settles. */
function chosen(hits: number[], show: Show, stepMs: number): { step: number; why: GameHudPreviewMoment['why'] }[] {
  const step = (ms: number) => Math.min(show.steps, Math.ceil(ms / stepMs)), bouts: [number, number][] = [];
  for (const at of hits) { const last = bouts.at(-1); if (last && at - last[1] <= 250) last[1] = at; else bouts.push([at, at]); }
  const found = new Map<number, GameHudPreviewMoment['why']>([[0, 'start']]), add = (at: number, why: GameHudPreviewMoment['why']) => { if (![...found.keys()].some(other => Math.abs(other - at) < 4)) found.set(at, why); };
  for (const [first, last] of bouts) { add(step(first + 50), 'hit'); add(step(last + 50), 'hit'); }
  if (bouts.length) add(step(bouts.at(-1)![1] + 750), 'settled');
  add(show.steps, 'end');
  // A weapon that goes up while something is still written there is what the two treatments differ in.
  for (let at = 1; at < show.steps && found.size < GAME_HUD_PREVIEW.moments; at++) {
    show.go(at);
    const [stage] = show.stages(), lifted = stage!.fight.lifting().some(one => Math.abs(at * stepMs - one.fromMs - 200) < stepMs / 2);
    if (lifted && show.stages().some(one => one.shown().texts.length)) add(at, 'lifting');
  }
  show.go(0);
  const all = [...found].map(([at, why]) => ({ step: at, why })).sort((a, b) => a.step - b.step);
  while (all.length > GAME_HUD_PREVIEW.moments) all.splice(1 + Math.floor((all.length - 2) / 2), 1);
  return all;
}

const CAPTIONS = { start: 'start', hit: 'hit', lifting: 'weapon up', settled: 'settled', end: 'end' } as const;
/** One row of moments for each treatment, with the time above it. */
async function picture(rows: { name: string; tiles: string[] }[], moments: GameHudPreviewMoment[]): Promise<string> {
  const { width, height } = GAME_HUD_PREVIEW, columns = Math.min(4, moments.length), wide = 360, high = Math.round(wide * height / width), head = 30, caption = 20, gap = 6, lines = Math.ceil(moments.length / columns), block = head + lines * (high + caption + gap);
  const text = (x: number, y: number, size: number, words: string) => `<text x="${x}" y="${y}" font-size="${size}" font-family="Arial, sans-serif" fill="#ece7dc">${words}</text>`;
  const svg = rows.map(({ name, tiles }, row) => text(gap, row * block + 21, 17, `${name}  (made-up fight, not the game)`) + tiles.map((tile, i) => {
    const x = gap + (i % columns) * (wide + gap), y = row * block + head + Math.floor(i / columns) * (high + caption + gap);
    return text(x, y + 14, 13, `${(moments[i]!.atMs / 1000).toFixed(2)} s  ${CAPTIONS[moments[i]!.why]}`) + `<svg x="${x}" y="${y + caption}" width="${wide}" height="${high}" viewBox="0 0 ${width} ${height}">${tile}</svg>`;
  }).join('')).join('');
  const size = { width: gap + columns * (wide + gap), height: rows.length * block + gap };
  return (await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"><rect width="100%" height="100%" fill="#1b1a22"/>${svg}</svg>`)).png().toBuffer()).toString('base64');
}

const WORDS = {
  en: { lang: 'en', title: 'HUD preview', note: 'A made-up fight, not your game.', play: 'Play', pause: 'Pause', back: 'One frame back', on: 'One frame on', slow: 'Slow motion', calm: 'Less motion', time: 'Time' },
  zh: { lang: 'zh-CN', title: 'HUD 预览', note: '这是示例战斗，不是你的游戏。', play: '播放', pause: '暂停', back: '后退一帧', on: '前进一帧', slow: '慢放', calm: '减少动态效果', time: '时间' },
} as const;
// Always light, as the app around it is, also on a dark Windows.
const STYLE = `:root{color-scheme:light;--ink:#26242e;--soft:#6a6675;--line:#d9d5e0;--ground:#fff;--mark:#3d5fd6;font:13px/1.4 system-ui,"Microsoft YaHei",sans-serif}
*{box-sizing:border-box}body{margin:0;padding:12px;background:var(--ground);color:var(--ink)}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px}figure{margin:0}figcaption{margin-bottom:6px;font-weight:600}
svg{display:block;width:100%;border-radius:8px}form{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:12px}button{min-width:36px;padding:5px 10px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer}button:hover{border-color:var(--soft)}
:focus-visible{outline:2px solid var(--mark);outline-offset:2px}input[type=range]{flex:1 1 120px;min-width:90px;accent-color:var(--mark)}label{display:flex;align-items:center;gap:5px}#clock{min-width:48px;color:var(--soft);font-variant-numeric:tabular-nums}p{margin:8px 0 0;color:var(--soft)}`;
const safe = (words: string) => words.replace(/[&<>"]/gu, sign => `&#${sign.codePointAt(0)};`);

function page(script: string, scenario: string, sides: GameHudPreviewSide[], language: keyof GameHudText, calm: boolean): string {
  const words = { ...WORDS[language], names: sides.map(side => side.name[language]) };
  const given = JSON.stringify({ scenario, sides: sides.map(({ part, style }) => ({ part, style })), options: { stepMs: GAME_HUD_PREVIEW.stepMs, seed: GAME_HUD_PREVIEW.seed, calm, words } }).replace(/</gu, '\\u003c');
  return `<!doctype html><html lang="${words.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${words.title}</title><style>${STYLE}</style></head><body>
<main>${words.names.map(name => `<figure><figcaption>${safe(name)}</figcaption><svg viewBox="0 0 ${GAME_HUD_PREVIEW.width} ${GAME_HUD_PREVIEW.height}" role="img" aria-label="${safe(name)}"></svg></figure>`).join('')}</main>
<form onsubmit="return false"><button type="button" id="play"></button><button type="button" id="back" aria-label="${words.back}" title="${words.back}">‹</button><button type="button" id="on" aria-label="${words.on}" title="${words.on}">›</button><input type="range" id="time" min="0" value="0" aria-label="${words.time}"><span id="clock"></span>
<label><input type="checkbox" id="slow">${words.slow}</label><label><input type="checkbox" id="calm">${words.calm}</label></form><p>${words.note}</p>
<script>{${script}
const given = ${given};
stage.playShow(${TOOLS}, given.scenario, given.sides, given.options);}</script></body></html>`;
}

/** Plays a small fight with each treatment. It reads nothing of the game but the settings that somebody hands in, and writes nothing. */
export async function hudPreview({ sdkDir, manifest, sides, request }: { sdkDir: string; manifest: GameHudManifest; sides: GameHudPreviewSide[]; request: GameHudPreviewRequest }): Promise<GameHudPreviewResponse> {
  const scenario = request.scenario ?? manifest.presets.find(one => one.id === sides[0]!.preset)?.scenario ?? manifest.presets.find(one => one.part === sides[0]!.part)!.scenario;
  if (!manifest.scenarios.some(one => one.id === scenario)) throw new Error(`There is no scenario "${scenario}". Use one of ${manifest.scenarios.map(one => one.id).join(', ')}.`);
  const { stepMs, seed, width, height } = GAME_HUD_PREVIEW, calm = request.reducedMotion ?? sides.every(side => side.style.reducedMotion === true), script = await hudScript(sdkDir), player = await loaded(script);
  const show = player.show(scenario, sides, { stepMs, seed, calm }), moments: GameHudPreviewMoment[] = [], rows = sides.map(side => ({ name: side.preset, tiles: [] as string[] }));
  for (const { step, why } of chosen(player.hits(scenario, seed), show, stepMs)) {
    show.go(step);
    const stages = show.stages();
    moments.push({ atMs: Math.round(step * stepMs), why, bodies: stages[0]!.fight.bodies().map(({ id, hp, max }) => ({ id, hp, max })), sides: stages.map(stage => stage.shown()) });
    if (request.picture) stages.forEach((stage, i) => rows[i]!.tiles.push(stage.draw()));
  }
  return {
    fixture: true, scenario, seed, durationMs: show.stages()[0]!.durationMs, stepMs, size: { width, height }, sides, moments,
    page: page(script, scenario, sides, request.language ?? 'en', calm), ...(request.picture ? { picture: await picture(rows, moments) } : {}),
  };
}
