/**
 * The HUD parts in a real Phaser game, played by the product's own fast playtest. It needs an installed Phaser 3 package and
 * Chrome or Edge, which opens without a window: `PIXO_TEST_PHASER=<folder of the package> PIXO_TEST_BROWSER=1`.
 * `PIXO_TEST_SHOTS=<folder>` keeps the pictures, to look at them.
 *
 * It calls the playtest itself. Asked for over HTTP, each one would want a yes from whoever sits at this PC, in a real dialog.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { gameHudEvidence, parseGamePlaytestRequest, type GamePlaytestStep } from '@openpixo/contracts';
import { describe, expect, test } from 'vitest';
import { captureWithBrowserFallback } from '../../../src/game/browser-capture.js';
import { detectEngineProfile } from '../../../src/game/engine-detect.js';
import { playtestGame } from '../../../src/game/playtest.js';
import { gameToolResolver } from '../../../src/game/verify.js';
import { hudApp } from './hud-app.js';
import { createGameHudFight, createPhaserPage, hudSdk } from './phaser-fight.js';

const phaser = process.env.PIXO_TEST_PHASER, shots = process.env.PIXO_TEST_SHOTS;
/** What the fight says of itself (`game-sdk/openpixo-hud/checks/fight.ts`). */
interface Fight {
  phase: string; rounds: number; heroHp: number; guardHp: number; scoutHp: number; guardActions: number; scoutActions: number; randomAt: number; hits: number; blocked: number; numbers?: string;
  hud: { written: { text: string; alpha: number; depth: number; left: number; right: number; top: number; bottom: number }[]; boss: string | null; hero: string | null; bossPixels?: Record<'fill' | 'trail' | 'gain' | 'empty', number>; objects: number; listeners: number };
}
const key = (name: string, holdMs?: number): GamePlaytestStep => ({ key: name, press: true, ...(holdMs ? { holdMs } : {}) }), wait = (ms: number): GamePlaytestStep => ({ wait: ms }), look = (capture: string): GamePlaytestStep => ({ capture });
/** Four blows far enough apart that each number can be laid beside its own loss. */
const BLOWS: GamePlaytestStep[] = [wait(500), { burst: 'hit', seconds: 1.2, zoom: 1 }, key('Space'), wait(40), look('hit'), wait(700), key('Space'), wait(720), key('Space'), wait(720), key('Space'), wait(300), look('end')];
/** The scripts of `skills/game-ui-hud/references`, as they stand there. */
const SKILL_NUMBERS: GamePlaytestStep[] = [wait(500), { burst: 'damage-pop', seconds: 1.2, zoom: 1 }, key('Space'), wait(120), look('first-hit'), wait(800), key('Space'), wait(800), key('Space'), wait(800), key('Space'), key('Space'), wait(120), look('repeated-hits'), wait(1400), look('cleared')];
const SKILL_BARS: GamePlaytestStep[] = [wait(500), look('before-hit'), { burst: 'health-loss', seconds: 1.5, zoom: 1 }, key('ArrowRight', 900), look('hit'), wait(700), look('after-trail')];

test.skipIf(!phaser)('[P1] the adapters fit the real typings of Phaser', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pixo-hud-types-')), file = join(dir, 'tsconfig.json'), slashed = (path: string) => path.replaceAll('\\', '/');
  try {
    await writeFile(file, JSON.stringify({ extends: slashed(join(hudSdk, '..', 'tsconfig.json')), compilerOptions: { paths: { phaser: [slashed(join(phaser!, 'types', 'phaser.d.ts'))] } }, include: [slashed(join(hudSdk, 'checks', 'phaser.ts'))] }));
    const tsc = join(createRequire(import.meta.url).resolve('@typescript/native/package.json'), '..', 'bin', 'tsc');
    await promisify(execFile)(process.execPath, [tsc, '-p', file], { windowsHide: true }).catch(error => { throw new Error(String(error.stdout || error)); });
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 120_000);

/** Plays a game without a window, as `pixo game playtest --fast` does. The pictures go to `PIXO_TEST_SHOTS`. */
async function played(name: string, game: string, artifactDir: string, script: GamePlaytestStep[], durationMs: number, query = '') {
  const request = parseGamePlaytestRequest({ script, durationMs, fast: true, ...(query ? { query } : {}), assertions: script.flatMap(step => 'capture' in step && typeof step.capture === 'string' ? [{ step: step.capture, path: 'rounds', op: 'gte' as const, value: 1 }] : []) });
  const { status, playtest } = await playtestGame({ profile: detectEngineProfile(game), projectDir: game, artifactDir, request, resolveTool: gameToolResolver({}), captureWeb: captureWithBrowserFallback() });
  if (shots) {
    await mkdir(shots, { recursive: true });
    for (const frame of playtest.frames) if (frame.label && frame.path) await copyFile(frame.path, join(shots, `${name}-${frame.label}${extname(frame.path)}`));
    for (const film of playtest.bursts ?? []) if (film.image.path) await copyFile(film.image.path, join(shots, `${name}-film${extname(film.image.path)}`));
  }
  expect(playtest.pageErrors, name).toEqual([]);
  expect(status, name).toBe('passed');
  return { at: <T = Fight>(step: string) => playtest.snapshots!.find(one => one.step === step)!.state as unknown as T, evidence: gameHudEvidence(playtest) };
}

/** A game of somebody: a blow of 12 takes 7, and `{{hit}}` is all that it tells about it. The other places are empty until something is connected. */
const SOMEBODYS_GAME = `import * as Phaser from './phaser.js';
{{import}}
let scene, rounds = 0;
class Fight extends Phaser.Scene {
  constructor() { super('fight'); }
  preload() {
    {{preload()}}
  }
  create() {
    scene = this; rounds = 1;
    if (!this.textures.exists('figure')) {
      const sheet = this.textures.createCanvas('figure', 140, 150), pen = sheet.getContext();
      for (const [colour, ...box] of [['#1a1522', 36, 10, 68, 136], ['#8a5a9c', 42, 56, 56, 56], ['#9fb0c8', 50, 16, 40, 40], ['#4b2c5c', 44, 112, 22, 32], ['#4b2c5c', 74, 112, 22, 32], ['#f2e6c9', 56, 30, 8, 8]]) { pen.fillStyle = colour; pen.fillRect(...box); }
      sheet.refresh();
    }
    this.add.rectangle(640, 360, 1280, 720, 0x3c5a78);
    this.bodies = new Map([['guard', this.add.image(640, 445, 'figure')], ['hero', this.add.image(500, 445, 'figure')]]);
    const enemy = { id: 'guard', hp: 100, maxHp: 100 }, boss = enemy, hero = { hp: 7, maxHp: 10 };
    this.enemy = enemy;
    {{create()}}
    let blows = 0;
    this.input.keyboard.on('keydown-SPACE', () => {
      const hit = { id: 'blow-' + ++blows, critical: false }, hpBefore = enemy.hp;
      enemy.hp = Math.max(0, enemy.hp - (12 - 5));
      {{hit}}
    });
    this.input.keyboard.on('keydown-R', () => {
      rounds++; enemy.hp = enemy.maxHp;
      {{restart}}
    });
  }
}
window.openpixoState = () => ({ phase: 'fight', rounds, guardHp: scene?.enemy?.hp ?? 100, shown: scene ? scene.children.list.filter(one => one.type === 'Text' && one.visible).map(one => one.text) : [], {{state}} });
new Phaser.Game({ type: Phaser.WEBGL, width: 1280, height: 720, banner: false, audio: { noAudio: true }, scene: Fight });
`;
const OWN_NUMBER = `const text = this.add.text(640, 350, '12', { fontFamily: 'Arial', fontSize: 30, color: '#fff' }).setOrigin(0.5); this.tweens.add({ targets: text, y: 325, duration: 600, onComplete: () => text.destroy() });`;
/** Puts the parts of an example where its own comments say they belong. */
function connected(...examples: string[]): string {
  const places: [string, RegExp][] = [['import', /^import /], ['preload()', /^\/\/ preload\(\)\n/], ['create()', /^\/\/ create\(\)\n/], ['hit', /^\/\/ Where the game [^\n]*\n/], ['restart', /^\/\/ When a round starts again[^\n]*\n/], ['state', /^\/\/ In window\.openpixoState\(\):\n/]];
  const parts = examples.flatMap(example => example.trim().split('\n\n'));
  expect(parts.filter(part => !places.some(([, starts]) => starts.test(part)))).toEqual([]);
  return places.reduce((game, [name, starts]) => game.replace(`{{${name}}}`, () => parts.filter(part => starts.test(part)).map(part => name === 'import' ? part : part.replace(starts, '')).join('\n')), SOMEBODYS_GAME);
}

describe.skipIf(!phaser || !process.env.PIXO_TEST_BROWSER)('a fight in Phaser', () => {
  test('[P1] a wrong number is found, and what apply tells to do makes it right', async () => {
    const app = await hudApp(), artifacts = join(app.root, 'artifacts', 'plays');
    try {
      const game = await app.game('game', {});
      await createPhaserPage(game, phaser!, SOMEBODYS_GAME.replace('{{hit}}', () => OWN_NUMBER).replace(/\{\{[^}]+\}\}/g, ''));
      interface Own { guardHp: number; rounds: number; shown: string[]; numbers?: string; bossBar?: string; hearts?: string }
      const before = await played('demo-before', game, artifacts, BLOWS, 4500);
      expect(before.at<Own>('hit')).toMatchObject({ guardHp: 93, shown: ['12'] });
      expect(before.evidence).toMatchObject({ outcome: 'mismatch', suspected: [{ kind: 'wrong-number', shown: 12, took: 7 }] });

      const numbers = await app.apply('game', { preset: 'duel' }), bar = await app.apply('game', { preset: 'trail' }), hearts = await app.apply('game', { preset: 'hearts' });
      expect([numbers, bar, hearts].map(one => one.body.files?.map(({ change }) => change))).toEqual([['added', 'added'], ['added', 'added'], ['unchanged', 'added']]);
      await writeFile(join(game, 'main.js'), connected(numbers.body.example, bar.body.example, hearts.body.example));
      const after = await played('demo-after', game, artifacts, [...BLOWS, key('r'), wait(60), look('again'), key('Space'), wait(60), look('second-round')], 6000);
      expect(after.at<Own>('hit')).toMatchObject({ guardHp: 93, shown: ['7'], numbers: 'active 1/24 peak 1 dropped 0 moved 0 lost 7 healed 0', bossBar: '93 / 100 fill 93% trail 100%', hearts: '7 / 10 fill 70% trail 70%' });
      expect(after.evidence).toMatchObject({ outcome: 'agrees', suspected: [] });
      // The fight is the same one, and a new round starts clean.
      expect(after.at<Own>('end').guardHp).toBe(before.at<Own>('end').guardHp);
      expect(after.at<Own>('again')).toMatchObject({ rounds: 2, guardHp: 100, shown: [], numbers: 'active 0/24 peak 0 dropped 0 moved 0 lost 0 healed 0', bossBar: '100 / 100 fill 100% trail 100%', hearts: '7 / 10 fill 70% trail 70%' });
      expect(after.at<Own>('second-round')).toMatchObject({ guardHp: 93, shown: ['7'] });
      expect((await app.list('game')).body.installed.map(one => [one.part, one.used])).toEqual([['damage-numbers', true], ['health-bar', true], ['hearts', true]]);
    } finally { await app.close(); }
  }, 180_000);

  test('[P1] a playtest tells a wrong number from a right one, and the HUD changes nothing of the fight', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pixo-hud-fight-')), game = join(root, 'game');
    await mkdir(game);
    await createGameHudFight(game, phaser!);

    try {
      const play = (name: string, query: string, script: GamePlaytestStep[], durationMs: number) => played(name, game, join(root, 'artifacts'), script, durationMs, query);
      const rules = ({ hud: _, numbers: __, ...fight }: Fight) => fight, inside = ({ hud }: Fight) => hud.written.filter(one => one.left < -0.01 || one.right > 1280.01 || one.top < -0.01 || one.bottom > 720.01);
      const words = ({ hud }: Fight) => hud.written.map(one => one.text);

      // ---- The number beside what was lost
      const right = await play('right', '', BLOWS, 4500);
      expect(right.at('hit')).toMatchObject({ guardHp: 93, numbers: 'active 1/24 peak 1 dropped 0 moved 0 lost 7 healed 0', hud: { boss: '93 / 100 fill 93% trail 100%', bossPixels: { fill: 372, trail: 28, gain: 0, empty: 0 } } });
      expect(words(right.at('hit'))).toEqual(['7']);
      expect(right.evidence).toMatchObject({ outcome: 'agrees', suspected: [] });

      const wrong = await play('wrong', 'label=wrong', BLOWS, 4500);
      expect(words(wrong.at('hit'))).toEqual(['12']);
      expect(wrong.evidence).toMatchObject({ outcome: 'mismatch', suspected: [{ kind: 'wrong-number', field: 'guardHp', shown: 12, took: 7 }] });

      const silent = await play('none', 'label=none', BLOWS, 4500);
      expect(silent.evidence).toMatchObject({ outcome: 'unobserved', suspected: [], missing: ['no-numbers'] });
      const missed = await play('missed', 'start=far', BLOWS, 4500);
      expect(missed.at('end')).toMatchObject({ guardHp: 100, hits: 0 });
      expect(missed.evidence).toMatchObject({ outcome: 'unobserved', suspected: [], missing: ['no-hit', 'no-numbers'] });

      // The number of the blow itself, in a game that means it.
      expect(words((await play('raw', 'design=raw', BLOWS, 4500)).at('hit'))).toEqual(['12']);

      // ---- It only shows
      const plain = await play('without-hud', 'hud=off', BLOWS, 4500);
      expect(plain.at('hit').hud).toMatchObject({ written: [], boss: null });
      for (const other of [right, wrong, silent]) expect(rules(other.at('end'))).toEqual(rules(plain.at('end')));

      // ---- Health: healed, immune, a loss while the last one still stands
      const mixed = await play('mixed', '', [wait(300), key('Space'), wait(400), key('h'), wait(60), look('healed'), wait(500), key('i'), key('Space'), wait(60), look('immune'), wait(300), key('i'), key('c'), wait(60), look('critical'), wait(250), key('Space'), wait(60), look('again'), wait(1400), look('settled')], 5500);
      expect(mixed.at('healed')).toMatchObject({ guardHp: 100, hud: { bossPixels: { fill: 372, gain: 28, trail: 0 } } });
      expect(words(mixed.at('healed'))).toContain('+7');
      expect(mixed.at('immune')).toMatchObject({ guardHp: 100, blocked: 1, hits: 3, hud: { written: [] } });
      expect(mixed.at('critical')).toMatchObject({ guardHp: 81, hud: { written: [{ text: '19', depth: 900.5 }], bossPixels: { fill: 324, trail: 76 } } });
      expect(mixed.at('again')).toMatchObject({ guardHp: 74, hud: { bossPixels: { fill: 296, trail: 104, empty: 0 } } });
      expect(mixed.at('settled')).toMatchObject({ numbers: 'active 0/24 peak 2 dropped 0 moved 0 lost 33 healed 7', hud: { written: [], boss: '74 / 100 fill 74% trail 74%', bossPixels: { fill: 296, trail: 0, empty: 104 } } });

      // The guard has 10 left: 7, then 3 and not 7. The number outlives him.
      const last = await play('overkill', 'guard=10', [wait(300), key('Space'), wait(500), key('Space'), wait(60), look('dead')], 2500);
      expect(last.at('dead')).toMatchObject({ guardHp: 0, numbers: 'active 1/24 peak 2 dropped 0 moved 0 lost 10 healed 0', hud: { written: [{ text: '3' }] } });

      // ---- The same flurry on two enemies
      const FLURRY = [wait(300), { burst: 'flurry', seconds: 1.2, zoom: 1 }, key('f'), wait(200), look('mid'), wait(150), look('late'), wait(1500), look('end')] satisfies GamePlaytestStep[];
      const duel = await play('duel', '', FLURRY, 3500), crowd = await play('crowd', 'numbers=crowd', FLURRY, 3500), still = await play('flurry-without-hud', 'hud=off', FLURRY, 3500);
      expect(duel.at('end').numbers).toBe('active 0/24 peak 17 dropped 0 moved 0 lost 74 healed 0');
      expect(crowd.at('end').numbers).toMatch(/^active 0\/16 peak \d dropped 0 moved 0 lost 74 healed 0$/);
      expect(crowd.at('late').hud.written.length).toBeLessThan(duel.at('late').hud.written.length / 2);
      for (const shown of [duel, crowd]) expect(rules(shown.at('end'))).toEqual(rules(still.at('end')));

      // ---- At the edge of the window, also when the camera is close
      for (const query of ['start=edge', 'start=edge&zoom=1.5']) {
        const edge = await play(query.includes('zoom') ? 'edge-zoomed' : 'edge', query, FLURRY, 3500);
        for (const step of ['mid', 'late']) { expect(edge.at(step).hud.written.length, step).toBeGreaterThan(10); expect(inside(edge.at(step)), step).toEqual([]); }
        expect(edge.at('end').numbers).toMatch(/ dropped 0 moved [1-9]\d* lost 74 /);
        // A bar of the window stays where it is.
        expect(edge.at('mid').hud.bossPixels).toEqual(duel.at('mid').hud.bossPixels);
      }

      // ---- Again and again
      const again = await play('restart', '', [wait(300), look('fresh'), key('f'), wait(250), look('busy'), key('r'), wait(60), look('second'), key('f'), wait(250), look('busy-again'), key('r'), wait(60), look('third'), key('Space'), wait(60), look('hit')], 3000);
      expect(again.at('busy').hud.written.length).toBeGreaterThan(5);
      expect(again.at('busy-again').hud).toMatchObject({ objects: again.at('busy').hud.objects, listeners: again.at('busy').hud.listeners });
      for (const [step, rounds] of [['second', 2], ['third', 3]] as const) expect(again.at(step), step).toMatchObject({ rounds, numbers: again.at('fresh').numbers, hud: again.at('fresh').hud });
      expect(words(again.at('hit'))).toEqual(['7']);

      const paused = await play('pause', '', [wait(300), key('Space'), wait(60), look('before'), key('p'), wait(40), look('paused'), wait(2000), look('later'), key('p'), wait(40), look('resumed'), wait(1500), look('end')], 5500);
      expect(paused.at('later')).toEqual(paused.at('paused'));
      expect(paused.at('paused').phase).toBe('paused');
      // Two seconds later the trail still waits. It would be long gone.
      expect(paused.at('resumed').hud).toMatchObject({ boss: '93 / 100 fill 93% trail 100%', written: [{ text: '7', alpha: 1 }] });
      expect(paused.at('end').hud).toMatchObject({ boss: '93 / 100 fill 93% trail 93%', written: [] });

      // ---- What the skill tells an agent to play
      const taught = await play('skill-numbers', '', SKILL_NUMBERS, 6000);
      expect(words(taught.at('first-hit'))).toEqual(['7']);
      expect(taught.evidence.outcome).toBe('agrees');
      expect(words(taught.at('cleared'))).toEqual([]);
      expect((await play('skill-numbers-wrong', 'label=wrong', SKILL_NUMBERS, 6000)).evidence).toMatchObject({ outcome: 'mismatch', suspected: [{ kind: 'wrong-number', shown: 12, took: 7 }] });
      // One number that can be compared is a suspicion and no verdict.
      expect((await play('once-wrong', 'label=wrong', [wait(500), key('Space'), wait(1000), look('end')], 2000)).evidence).toMatchObject({ outcome: 'unobserved', suspected: [{ kind: 'odd-number', shown: 12, took: 7 }] });
      const bars = await play('skill-bars', '', SKILL_BARS, 6000);
      expect(bars.at('before-hit').hud.hero).toBe('100 / 100 fill 100% trail 100%');
      expect(bars.at('after-trail').hud.hero).toBe('93 / 100 fill 93% trail 93%');
      for (const query of ['hero=hearts', 'hero=hearts&art=yes']) expect((await play(query.includes('art') ? 'hearts-painted' : 'hearts', query, [wait(300), key('ArrowRight', 300), wait(30), look('lost')], 2000)).at('lost').hud.hero).toBe('7 / 10 fill 70% trail 100%');
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 900_000);
});
