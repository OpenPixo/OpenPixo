import { describe, expect, it } from 'vitest';
import { checkedGameWatchReport, gameWatchLines, GameWatcher, type GameWatchReport } from '../src/index.js';

const FULL = 'f'.repeat(256);
type Look = { name: string; x: number; y: number; size?: number; wide?: number; high?: number; alpha?: number; tint?: number; text?: string; group?: number };
/** A game as its watcher writes it down: each look names everything that is on the screen, by an id. */
class Stage {
  ms = 0; private pictures = new Map<string, number>(); private last = new Map<number, string>(); private words = new Map<number, string>(); private said: unknown[] = [];
  constructor(readonly watcher = new GameWatcher({ width: 1280, height: 720 })) { this.watcher.add([['l', 1, 1, 0, 1, 0]]); }
  look(things: Record<number, Look>, state?: Record<string, unknown>) {
    const changed: unknown[] = [], gone = [...this.last.keys()].filter(id => !things[id]); this.said = [];
    for (const [key, thing] of Object.entries(things)) {
      const id = Number(key), wide = thing.wide ?? thing.size ?? 40, high = thing.high ?? thing.size ?? 40, name = thing.text === undefined ? thing.name : 'text';
      if (!this.pictures.has(name)) { this.pictures.set(name, this.pictures.size + 1); this.said.push(['p', this.pictures.size, name, name.replace(/[-_]*\d+$/, ''), wide, high, thing.text === undefined ? FULL : '', thing.text === undefined ? 0 : 2]); }
      const now = [this.pictures.get(name), 1, thing.group ?? 0, wide, 0, 0, high, thing.x - wide / 2, thing.y - high / 2, thing.alpha ?? 100, thing.tint ?? 0xffffff, 0];
      if (this.last.get(id) !== String(now)) { changed.push([id, ...now]); this.last.set(id, String(now)); }
    }
    for (const id of gone) { this.last.delete(id); this.words.delete(id); }
    this.said.push(['s', this.ms, changed, gone]);
    for (const [key, { text }] of Object.entries(things)) if (text !== undefined && this.words.get(Number(key)) !== text) { this.words.set(Number(key), text); this.said.push(['t', Number(key), text]); }
    if (state) this.said.push(['f', state]);
    this.watcher.add(JSON.parse(JSON.stringify(this.said))); this.ms += 33;
  }
  get report(): GameWatchReport { return this.watcher.report(); }
}

/** Balls that fall on bombs. `counts` is how far apart their middles are when they touch as the game counts it: 40 is what is painted. */
function pinball(counts: number, ghosts = 0) {
  const stage = new Stage(); let id = 10;
  for (let shot = 0; shot < 14; shot++) {
    const bomb = id++, ball = id++, still: Record<number, Look> = { 1: { name: 'floor', x: 640, y: 700, wide: 1200, high: 20 }, [bomb]: { name: 'peg-bomb', x: 300 + shot * 40, y: 400 } };
    for (let i = 0; i < 40; i++) stage.look(still);
    let y = 200, speed = 15, hit = false;
    for (let i = 0; i < 34; i++) {
      y += speed;
      if (!hit && shot >= ghosts && speed > 0 && y >= 400 - counts) { hit = true; y = 2 * (400 - counts) - y; speed = -15; }
      stage.look({ ...still, [bomb]: { ...still[bomb]!, ...(hit ? { name: 'peg-spent' } : {}) }, [ball]: { name: 'ball', x: 260 + shot * 40 + i * 3, y } });
    }
  }
  return stage.report;
}

/** A knight who strikes a boss again and again. Every third time the boss sweeps, and then it does not count. */
function duel(counts: (sweeps: boolean) => boolean, frames = 1) {
  const stage = new Stage(); let hp = 1000, spark = 100;
  for (let blow = 0; blow < 30; blow++) {
    const sweeps = blow % 3 === 2, boss: Look = { name: sweeps ? 'gom-close-2' : 'gom-loco-1', x: 700, y: 400, size: 200 };
    for (let i = 0; i < 12; i++) stage.look({ 1: { name: 'knight-idle-1', x: 500, y: 420, size: 150 }, 2: boss }, { boss_hp: hp });
    for (let i = 0; i < 9; i++) {
      if (i === 1 && counts(sweeps)) hp -= 14;
      stage.look({ 1: { name: `knight-attack-${1 + Math.floor(i * frames / 9)}`, x: 590, y: 420, size: 150 }, 2: boss, ...(i > 0 && i < 4 ? { [spark + blow]: { name: 'hit-sparks', x: 660, y: 400, size: 30 } } : {}) }, { boss_hp: hp });
    }
  }
  return stage.report;
}

describe('watching a round from outside', () => {
  // pinball-fight, 2026-12-29: a bomb was drawn twice as big as it counted.
  it('says how deep a ball lies in the picture of a bomb when it bounces', () => {
    const { touches } = pinball(20);
    expect(touches).toMatchObject([{ mover: 'ball', other: 'peg-bomb', bounces: 14, unanswered: 0, size: 40 }]);
    expect(touches[0]!.inside).toBeGreaterThanOrEqual(17); expect(touches[0]!.inside).toBeLessThanOrEqual(24);
    expect(gameWatchLines(pinball(20))[0]).toMatch(/^ball x peg-bomb: turned 14 times, on average \d+ px inside its picture \(40 px thick\)\./);
  });
  it('has nothing to say about a ball that bounces off what is painted', () => { expect(pinball(39)).toMatchObject({ touches: [], blows: [], clicks: [], numbers: [], stiff: [], late: [] }); });
  it('counts how often it flew through one that answers otherwise', () => {
    const { touches } = pinball(39, 5);
    expect(touches).toMatchObject([{ mover: 'ball', other: 'peg-bomb', times: 14, unanswered: 5, bounces: 0 }]);
    expect(touches[0]!.answers).toContain('the other changed its picture');
  });
  it('is silent about things that never answer one another, such as a hero in front of a bush', () => { expect(pinball(39, 14).touches).toEqual([]); });

  // pinball-fight, 2026-12-30: 124 of 302 balls hopped over a closed pocket until a clock removed them.
  it('says that things which still bounce about are taken away by a clock', () => {
    /** Each ball hops on a floor. Every `stuck`th goes on until its time is up, the others fall into a pocket. */
    const hopping = (stuck: number, fades = false, limit = () => 170) => {
      const stage = new Stage();
      for (let shot = 0; shot < 12; shot++) for (let i = 0, on = shot % stuck ? 60 + shot * 7 : limit(); i < on + 10; i++) {
        const y = 600 - Math.abs(Math.sin(i / 6)) * 90;
        stage.look({ 1: { name: 'floor', x: 640, y: 700, wide: 1200, high: 20 }, ...(i < on ? { [10 + shot]: { name: 'ball-red', x: 200 + shot * 30, y, alpha: fades && i > on - 8 ? (on - i) * 10 : 100 } } : {}) });
      }
      return stage.report;
    };
    const report = hopping(3);
    expect(report.clocked).toMatchObject([{ what: 'ball', times: 4, of: 12 }]);
    expect(report.clocked![0]!.ms).toBeGreaterThan(5000);
    expect(gameWatchLines(report).join('\n')).toMatch(/^ball still bounced about when it was taken away after 5\.\d s, 4 times, last at 470,\d+; 8 others ended before that\./mu);
    expect(checkedGameWatchReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    // Those that end each in their own time, or that fade away before the player's eyes.
    let next = 100; expect(hopping(3, false, () => next += 23).clocked).toBeUndefined();
    expect(hopping(3, true).clocked).toBeUndefined();
    expect(checkedGameWatchReport({ ...JSON.parse(JSON.stringify(report)), clocked: [{ what: 'ball' }] })).toBeNull();
  });

  // boss-duel, 2026-12-29: 16 of 16 blows during a sweep struck sparks and did no damage.
  it('says in which picture of a boss a blow never counts', () => {
    const report = duel(sweeps => !sweeps);
    expect(report.blows).toEqual([{ figure: 'knight-attack', other: 'gom-close-2', times: 10, field: 'boss_hp', elsewhere: [18, 18], sparks: true }]);
    expect(gameWatchLines(report)[0]).toBe('knight-attack struck 10 times while the other showed gom-close-2: boss_hp never fell, though something flashed up there. In its other pictures it fell 18 of 18 times. Does a player see why?');
    expect(duel(() => true).blows).toEqual([]);
  });
  it('says that a figure keeps one unmoving picture for a whole blow', () => {
    const stiff = (report: GameWatchReport) => report.stiff.filter(({ figure }) => figure === 'knight-attack');
    expect(stiff(duel(() => true))).toEqual([{ figure: 'knight-attack', times: 29, pictures: 1, ms: 264 }]);
    expect(stiff(duel(() => true, 5))).toEqual([]);
  });

  // boss-duel, 2026-12-30: the hammer lay on the ground for a third of a second before it cost a candle.
  /** An ogre whose swing lands in its third picture. `wait` looks later it counts. Both stand on one small stage. */
  const swings = (wait: number, name = 'ogre-swing', flinches = true) => {
    const stage = new Stage(); let hp = 100; stage.watcher.add([['g', 9, 0, 'stage']]);
    for (let blow = 0; blow < 6; blow++) {
      for (let i = 0; i < 12; i++) stage.look({ 1: { name: 'ogre-idle-1', x: 300, y: 400, size: 200, group: 9 }, 2: { name: 'hero-idle-1', x: 560, y: 400, size: 120, group: 9 } }, { hero_hp: hp });
      for (let i = 0; i < 26; i++) {
        if (i === 8 + wait) hp -= 10;
        stage.look({ 1: { name: `${name}-${Math.min(3, 1 + Math.floor(i / 4))}`, x: 480, y: 400, size: 200, group: 9 }, 2: { name: flinches && i >= 8 + wait && i < 14 + wait ? 'hero-hurt-1' : 'hero-idle-1', x: 560, y: 400, size: 120, group: 9 } }, { hero_hp: hp });
      }
    }
    return stage.report.late;
  };
  it('says that a blow lies on somebody before it costs anything', () => {
    expect(swings(12)).toEqual([{ figure: 'ogre-swing', field: 'hero_hp', times: 5, late: 5, ms: 396 }]);
    expect(gameWatchLines({ ...pinball(39), late: swings(12) })).toEqual(['ogre-swing lay still on the other one for about 400 ms before hero_hp fell, 5 of 5 times. A player sees it land and feels it later.']);
  });
  it('is silent about a blow that hurts when it lands, a loss nobody felt and a body one runs into', () => {
    expect(swings(1)).toEqual([]);
    expect(swings(12, 'ogre-swing', false)).toEqual([]);
    expect(swings(12, 'ogre-walk')).toEqual([]);
  });
  it('knows a strike by whole words', () => {
    expect(swings(12, 'soldier-attack')).toHaveLength(1);
    expect(swings(12, 'gruntSnap')).toHaveLength(1);
    expect(swings(12, 'ogre-attack-down')).toHaveLength(1);
    expect(swings(12, 'ogre-dying')).toEqual([]);
    expect(swings(12, 'ogreFlying')).toEqual([]);
  });

  // tactics, 2026-12-29: 13 of 15 clicks on an enemy's body did nothing.
  it('counts clicks after which nothing changed that does not change by itself', () => {
    const stage = new Stage(), raider: Look = { name: 'raider', x: 600, y: 300, size: 90 };
    let at = 0, id = 50; for (let i = 0; i < 9; i++) stage.look({ 1: { name: 'cloud', x: at++, y: 60 }, 2: raider }, { time: stage.ms });
    for (let click = 0; click < 10; click++) {
      stage.watcher.add([['i', stage.ms, 'click', [600, 300], [2]]]);
      const answered = click % 5 === 0; if (answered) id++;
      for (let i = 0; i < 24; i++) stage.look({ 1: { name: 'cloud', x: at++, y: 60 }, 2: raider, ...(answered ? { [id]: { name: `arrow${click}`, x: 700, y: 300 + i } } : {}) }, { time: stage.ms });
    }
    const { clicks } = stage.report;
    expect(clicks).toMatchObject([{ on: 'raider', times: 10, dead: 8 }]);
  });

  // card-duel, 2026-12-29: the number that flew off ignored the demon's block.
  it('compares the number that pops up with what was lost', () => {
    const play = (loses: (blow: number) => number) => {
      const stage = new Stage(); let hp = 500;
      for (let blow = 0; blow < 12; blow++) for (let i = 0; i < 40; i++) {
        if (i === 10) hp -= loses(blow);
        stage.look({ 1: { name: 'demon-idle-1', x: 800, y: 400, size: 200 }, ...(i >= 10 && i < 30 ? { [100 + blow]: { name: '', text: '-15', x: 800, y: 300 - i, wide: 40, high: 20 } } : {}) }, { enemy_hp: hp });
      }
      return stage.report;
    };
    expect(play(blow => blow % 3 ? 15 : 10).numbers).toMatchObject([{ field: 'enemy_hp', times: 12, wrong: 4, shown: 15, took: 10 }]);
    expect(play(blow => blow % 3 ? 15 : 0).numbers).toMatchObject([{ field: 'enemy_hp', times: 12, wrong: 4, shown: 15, took: 0 }]);
    expect(play(() => 15).numbers).toEqual([]);
  });

  it('passes over whatever is not a note', () => {
    const watcher = new GameWatcher({ width: 1280, height: 720 });
    watcher.add(null); watcher.add([null, 1, [], ['s'], ['s', 'x', [], []], ['s', 1, [[1]], ['a']], ['s', 2, [[1, 99, 1, 0, 1, 0, 0, 1, 0, 0, 100, 0, 0]], []], ['p', 1, 5, {}, 1, 1, 'zz', 'q'], ['g', 7, 7, 'loop'],
      ['s', 3, [[7, 1, 1, 7, Infinity, 0, 0, 1, 0, 0, 100, 0, 0], [7, 1, 1, 7, 9, 0, 0, 9, 0, 0, 100, 0, 0]], []], ['f', { hp: { a: 1 } }], ['f', null], ['t', 3, 4], ['i', 1, 'click', null, 'x'], ['i', 1, 'steal']]);
    expect(watcher.report()).toEqual({ looks: 3, touches: [], blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] });
  });
});

describe('a watch report from an agent\'s own process', () => {
  const report: GameWatchReport = { ...pinball(39, 5), blows: duel(sweeps => !sweeps).blows, clicks: [{ on: 'raider', times: 15, dead: 13 }], presses: [], numbers: [{ field: 'hp', times: 4, wrong: 2, shown: 15, took: 10.5, atMs: 1200 }], stiff: [{ figure: 'knight', times: 3, pictures: 1, ms: 320 }], late: [{ figure: 'gom-sweep', field: 'candles', times: 7, late: 6, ms: 334 }],
    round: { player: 'still', menus: 2, playedMs: 4000, over: true, screen: 'victory', atMs: 6000 } };
  it('is copied field by field', () => {
    expect(checkedGameWatchReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    expect(checkedGameWatchReport({ ...report, extra: 1, clicks: [{ on: 'raider', times: 15, dead: 13, html: '<b>' }] })).toEqual(report);
  });
  it.each([null, 'x', {}, { ...report, looks: -1 }, { ...report, touches: 'x' }, { ...report, clicks: [{ on: 'raider', times: 2, dead: 3 }] }, { ...report, clicks: Array(9).fill(report.clicks[0]) }, { ...report, clicks: [{ on: 'a\nb', times: 3, dead: 3 }] },
    { ...report, touches: [{ ...report.touches[0], answers: ['rm -rf'] }] }, { ...report, stiff: [null] }, { ...report, late: [{ ...report.late[0], late: 9 }] }, { ...report, blows: [{ ...report.blows[0], elsewhere: [1] }] }, { ...report, round: { player: 'root' } }])('is refused when it lies (%#)', lie => { expect(checkedGameWatchReport(lie)).toBeNull(); });
  it('says that somebody won who never looks', () => { expect(gameWatchLines(report)[0]).toBe('still (does nothing) got through 2 menus and played for 4.0 s. The round ended at "victory", won by somebody who never looks.'); });
});
