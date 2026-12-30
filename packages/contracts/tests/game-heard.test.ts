import { describe, expect, it } from 'vitest';
import { checkedGameHeardReport, checkedGameWatchReport, GAME_HEARD_FLAGS, gameHeardLines, GameListener, gameWatchLines, measureGameSound, mixGameSounds, type GameHeardReport } from '../src/index.js';

/** Levels and peaks as the page tells them: one sign for each tenth of a second. */
const level = (db: number, seconds: number) => String.fromCharCode(123 + db).repeat(Math.round(seconds * 10)), top = (peak: number, seconds: number) => String.fromCharCode(35 + Math.ceil(peak * 64)).repeat(Math.round(seconds * 10));
interface File { seconds: number; db: number; peak?: number }
const MUSIC: File = { seconds: 60, db: -15 }, BLOW: File = { seconds: 0.5, db: -15 };
/** A round as its page writes it down. */
class Round {
  notes: unknown[] = []; private kinds = new Map<string, number>(); private voices = 0; private said = new Map<string, unknown>();
  constructor(readonly files: Record<string, File>, readonly listener = new GameListener({ width: 1280, height: 720 })) {}
  play(name: string, ms: number, { gain = 1, until, rate = 1, flags = 0 }: { gain?: number; until?: number; rate?: number; flags?: number } = {}) {
    let kind = this.kinds.get(name); if (!kind) { this.kinds.set(name, kind = this.kinds.size + 1); this.notes.push(['k', kind, name, name.endsWith('()') ? 1 : 0]); }
    this.notes.push(['a', ++this.voices, kind, ms, until ?? ms + (this.files[name]?.seconds ?? 0.3) * 1000 / rate, 0, rate, flags], ['v', this.voices, ms, gain]); return this;
  }
  state(ms: number, state: Record<string, unknown>) { const news = Object.fromEntries(Object.entries(state).filter(([field, value]) => this.said.get(field) !== value)); for (const [field, value] of Object.entries(news)) this.said.set(field, value); this.notes.push(['f', news, ms]); return this; }
  input(ms: number, kind: 'click' | 'press', what: string, under: number[] = []) { this.notes.push(['d', ms, kind, what, under]); return this; }
  report(durationMs = 60_000, unheard: string[] = []): GameHeardReport {
    this.listener.add(JSON.parse(JSON.stringify(this.notes)));
    this.listener.files({ files: [...this.kinds].filter(([name]) => this.files[name]).map(([name, id]) => [id, this.files[name]!.seconds, top(this.files[name]!.peak ?? 0.9, this.files[name]!.seconds), level(this.files[name]!.db, this.files[name]!.seconds)]), unheard });
    return this.listener.report(durationMs);
  }
}
const music = (files: Record<string, File> = {}, gain = 0.2) => new Round({ 'theme.ogg': MUSIC, 'blow.mp3': BLOW, 'gem.mp3': BLOW, ...files }).play('theme.ogg', 0, { gain, until: -1, flags: GAME_HEARD_FLAGS.loop });
const times = (count: number, every: number, from = 1000) => Array.from({ length: count }, (_, i) => from + i * every);

describe('what a player hears in a round', () => {
  it('counts what sounded and measures it by the files and their volumes', () => {
    const round = music(); for (const ms of times(5, 4000)) round.play('blow.mp3', ms, { gain: 0.5 });
    const heard = round.report(60_000, ['horn.mp3', 'horn.mp3']);
    // -15 LUFS at a fifth of the volume is 14 dB less.
    expect(heard).toMatchObject({ sounds: [{ name: 'blow.mp3', times: 5 }], more: 0, music: [{ name: 'theme.ogg', loud: -29 }], over: [], silent: [], repeats: [], flat: [], unheard: ['horn.mp3'], muted: 0 });
    expect(heard).not.toHaveProperty('clips'); expect(heard).not.toHaveProperty('hush');
    expect(gameHeardLines(heard)).toEqual(['Sound: blow.mp3 x5. Goes on and on: theme.ogg (-29 LUFS). The round as a whole: -28 LUFS.', 'Sound: loaded but not heard in this round: horn.mp3.']);
  });

  // escape-run, 2026-12-30: jumps and gems stood so far over the music that nobody heard it any more.
  it('says which effects cover the music, and which drown in it', () => {
    const round = music(); for (const ms of times(10, 3000)) round.play('gem.mp3', ms, { gain: 1.2 }).play('blow.mp3', ms + 1500, { gain: 0.02 });
    const heard = round.report();
    expect(heard.over).toEqual([{ name: 'blow.mp3', times: 10, by: -20 }, { name: 'gem.mp3', times: 10, by: 16 }]);
    expect(gameHeardLines(heard)).toContain('Sound: louder than the music by so much that they cover it: gem.mp3 16 dB (x10).');
    expect(gameHeardLines(heard)).toContain('Sound: so far below the music that they are hard to hear: blow.mp3 20 dB (x10).');
  });
  it('leaves one big moment its loudness', () => {
    const round = music({ 'boom.mp3': BLOW }); for (const ms of times(20, 2000)) round.play('blow.mp3', ms, { gain: 0.5 });
    expect(round.play('boom.mp3', 41_100, { gain: 1.2 }).play('boom.mp3', 50_100, { gain: 1.2 }).report().over).toEqual([]);
  });
  it('takes a loop that is played piece by piece, and a long file that starts anew, for music and not for effects', () => {
    const round = new Round({ 'rain.ogg': { seconds: 10, db: -20 }, 'theme.ogg': { seconds: 25, db: -15 } });
    for (const ms of times(6, 10_000, 0)) round.play('rain.ogg', ms); round.play('theme.ogg', 0).play('theme.ogg', 25_120);
    expect(round.report()).toMatchObject({ sounds: [], music: [{ name: 'rain.ogg' }, { name: 'theme.ogg' }] });
  });

  it('tells how often health fell in silence', () => {
    const round = music(); for (const [i, ms] of times(12, 4000).entries()) { round.state(ms - 1000, { hp: 100 - i }).state(ms, { hp: 99 - i }); if (i < 3) round.play('blow.mp3', ms - 60, { gain: 0.4 }); }
    expect(round.report().silent).toEqual([{ what: 'hp fell', times: 12, silent: 9, atMs: 13_000 }]);
    expect(gameHeardLines(round.report())).toContain('Sound: hp fell 12 times, 9 times without a sound (first at 13.0 s).');
  });
  it('does not take the noise of a fight for the sound of being hurt', () => {
    const fight = (hurt: boolean) => {
      const round = music({ 'ouch.mp3': BLOW }); for (const ms of times(140, 400, 300)) round.play('blow.mp3', ms, { gain: 0.3 });
      for (const [i, ms] of times(12, 4130).entries()) { round.state(ms, { hp: 99 - i }); if (hurt) round.play('ouch.mp3', ms - 60, { gain: 0.4 }); } return round.report().silent;
    };
    expect(fight(false)).toEqual([{ what: 'hp fell', times: 11, silent: 11, atMs: 5130, others: true }]);
    expect(fight(true)).toEqual([]);
  });
  it('tells which input did something without a sound, and leaves steps alone', () => {
    const round = music();
    for (const [i, ms] of times(8, 3000).entries()) round.input(ms, 'press', 'KeyE').state(ms + 80, { door: `open ${i}` }).input(ms + 1000, 'press', 'KeyD').state(ms + 1080, { facing: i % 2 ? 'left' : 'right' }).input(ms + 2000, 'press', 'KeyQ').play('blow.mp3', ms + 2010, { gain: 0.4 }).state(ms + 2080, { hand: `stone ${i}` });
    expect(round.report().silent.map(({ what, times: all, silent }) => [what, all, silent])).toEqual([['press of E did something', 7, 7]]);
  });
  it('tells what a player won in silence, and leaves other numbers alone', () => {
    const round = music(); for (const [i, ms] of times(9, 3000).entries()) round.state(ms, { coins: i, wavesSeen: i }); expect(round.report().silent).toEqual([{ what: 'coins rose', times: 8, silent: 8, atMs: 4000 }]);
  });
  it('tells that the end of a game came in silence', () => {
    expect(music().state(1000, { phase: 'play' }).state(40_000, { phase: 'won' }).report().silent).toEqual([{ what: 'phase became "won"', times: 1, silent: 1, atMs: 40_000 }]);
    expect(music({ 'jingle.mp3': BLOW }).state(1000, { phase: 'play' }).play('jingle.mp3', 40_300, { gain: 0.4 }).state(40_000, { phase: 'won' }).report().silent).toEqual([]);
  });

  // pinball-fight, 2026-12-30: a ball bounced from empty ring to empty ring, three seconds without a sound.
  const flight = (change: { drop?: boolean; keys?: boolean } = {}) => {
    const round = music(); round.notes.push(['p', 1, 'ball-red', 'ball-red', 40, 40, 'ff', 0], ['p', 2, 'peg-ring', 'peg-ring', 40, 40, 'ff', 0], ['l', 1, 1, 0, 1, 0]);
    const thing = (id: number, pic: number, x: number, y: number) => [id, pic, 1, 0, 40, 0, 0, 40, x - 20, y - 20, 100, 0xffffff, 0]; let x = 100, way = 1;
    const pegs = Array.from({ length: 12 }, (_, i) => thing(10 + i, 2, 100 + i * 90, i % 2 ? 500 : 200)); round.notes.push(['s', 0, pegs, []]);
    for (let ms = 33, y = 350, still = 0; ms < 20_000; ms += 33) {
      if (still-- > 0) continue; y += way * 15; x += 4.5;
      if (y >= 460 || y <= 240) { way = -way; if (change.keys) round.input(ms - 40, 'press', 'KeyF'); if (change.drop) still = 20; }
      if (x > 1080) x = 100; round.notes.push(['s', ms, [thing(1, 1, x, y)], []]);
    }
    return round.report().silent;
  };
  it('hears that a ball bounces in silence', () => {
    const [bounce] = flight(); expect(bounce).toMatchObject({ what: 'ball bounced off peg-ring' }); expect(bounce!.silent).toBeGreaterThan(10);
  });
  it('does not take a steered figure or a piece that comes to rest for a ball', () => { expect(flight({ keys: true })).toEqual([]); expect(flight({ drop: true })).toEqual([]); });

  it('finds one file again and again, unless the player asks for each or the pitch moves', () => {
    const row = (change: (round: Round, ms: number, i: number) => void) => { const round = music(); times(16, 250).forEach((ms, i) => change(round, ms, i)); return round.report().repeats; };
    expect(row((round, ms, i) => round.play('blow.mp3', ms, { gain: 0.4, rate: 1 + (i % 3) * 0.03 }))).toEqual([{ name: 'blow.mp3', times: 16, ms: 3750 }]);
    expect(row((round, ms) => round.input(ms - 10, 'press', 'KeyE').play('blow.mp3', ms, { gain: 0.4 }))).toEqual([]);
    expect(row((round, ms, i) => round.play('gem.mp3', ms, { gain: 0.4, rate: 1 + i * 0.05 }))).toEqual([]);
  });

  it('asks the page about moments that could be too loud, but not behind a limiter, and believes only what it worked out', () => {
    const many = (flags: number) => { const round = music({ 'boom.mp3': { seconds: 0.5, db: -9, peak: 1 } }); for (let i = 0; i < 3; i++) round.play('boom.mp3', 20_050, { flags }); round.report(); return round.listener; };
    expect(many(GAME_HEARD_FLAGS.limited).crowded(60_000)).toEqual([]);
    const listener = many(0), asked = listener.crowded(60_000); expect(asked.map(([ms]) => ms)).toEqual([20_000, 20_500]);
    // The page gets each file by its number, its volume and the place in it, which is before its start for one that begins within the moment.
    expect(asked[0]![1]).toEqual([[1, 0.2, 20, 1, true], ...Array(3).fill([2, 1, expect.closeTo(-0.05), 1, false])]);
    listener.mixed([[20_000, 1.2, 4], [20_000, 1.01, 900], 'x']); expect(listener.report(60_000)).not.toHaveProperty('clips');
    listener.mixed([[20_000, 1.6, 900], [20_500, 1.3, 90]]); const heard = listener.report(60_000); expect(heard.clips).toEqual({ atMs: 20_000, times: 1, by: 4, sounds: ['boom.mp3', 'theme.ogg'] });
    expect(gameHeardLines(heard)).toContain('Sound: too much at once at 20.0 s: boom.mp3 + theme.ogg go 4 dB over what speakers can play, which crackles.');
  });
  it('tells of silence, of sounds without a volume and of a game without any sound', () => {
    const gap = new Round({ 'blow.mp3': BLOW }); for (const ms of [0, 1000, 20_000, 21_000]) gap.play('blow.mp3', ms); gap.play('blow.mp3', 30_000, { gain: 0 });
    const heard = gap.report(40_000); expect(heard).toMatchObject({ loud: -17, music: [], muted: 1, hush: { atMs: 1500, ms: 18_500, share: 95 } });
    expect(gameHeardLines(heard)).toEqual(['Sound: blow.mp3 x4. No music and no sound of the place. The round as a whole: -17 LUFS.', 'Sound: nothing at all for 18.5 s from 1.5 s on, and in 95% of the round.', 'Sound: 1 sounds started with their volume at zero.']);
    expect(gameHeardLines(new Round({}).report())).toEqual(['Sound: nothing was heard in the whole round.']);
  });
  it('compares the moment a player filmed with the rest of the round', () => {
    const round = music(); for (const ms of times(50, 1000)) round.play('blow.mp3', ms, { gain: 0.6 });
    round.listener.film(['The grand combo'], 20_000, 2); round.play('blow.mp3', 40_000, { gain: 2 }).listener.film('The end', 39_900, 1);
    expect(round.report().flat).toEqual([{ name: 'The grand combo', atMs: 20_000, loud: expect.any(Number) }]);
  });
  it('does not measure what is made in code', () => {
    const round = new Round({}); for (const ms of times(20, 500)) round.play('beep()', ms); const heard = round.report();
    expect(heard).toMatchObject({ sounds: [{ name: 'beep()', times: 20 }], made: true, over: [], repeats: [] }); expect(gameHeardLines(heard)[0]).toBe('Sound: beep() x20. What is made in code is not measured.');
  });
  it('counts a page that was loaded again on its own', () => {
    const round = new Round({}).play('blow.mp3', 1000); round.listener.add(round.notes); round.listener.again(4000); round.notes = [['k', 1, 'gem.mp3', 0], ['a', 1, 1, 5000, 5500, 0, 1, 0], ['v', 1, 5000, 1]];
    expect(round.report().sounds).toEqual([{ name: 'blow.mp3', times: 1 }, { name: 'gem.mp3', times: 1 }]);
  });
  it('ignores notes that are none', () => {
    const listener = new GameListener({ width: 1280, height: 720 });
    for (const notes of [null, 'x', [null, 1, []], [['a', 1, 2, 3], ['a', 1, 9, 0, 1, 0, 1, 0], ['v', 1, 'x', 2], ['z'], ['k', 'x', 3], ['f', null], ['s', 1, [1, [2]], 3], ['d', 1, 'wave', 2, 3]]]) listener.add(notes);
    listener.files({ files: [1, [2]], unheard: [3, ''] }); expect(listener.report(1000)).toMatchObject({ sounds: [], unheard: [] });
  });
});

describe('what a Godot game adds', () => {
  it('leaves a sound on a silent bus to the setting that made it silent', () => {
    const round = music(); round.notes.push(['b', 1, 'Music'], ['v', 1, 0, 0]); round.notes.splice(2, 1);
    for (const [i, ms] of times(8, 4000).entries()) round.state(ms - 1000, { hp: 100 - i }).state(ms, { hp: 99 - i }).play('blow.mp3', ms, { gain: 0 }).notes.push(['b', i + 2, 'SFX']);
    const heard = round.report();
    // The game answered every time. What nobody hears is told once, and not as a game without music.
    expect(heard).toMatchObject({ sounds: [], music: [], silent: [], muted: 0, off: [{ name: 'Music', times: 1 }, { name: 'SFX', times: 8 }] }); expect(heard).not.toHaveProperty('hush');
    expect(gameHeardLines(heard)).toEqual(['Sound: nothing was heard in the whole round.', 'Sound: the bus Music is muted or turned down to nothing, and 1 sound was played there.', 'Sound: the bus SFX is muted or turned down to nothing, and 8 sounds were played there.']);
  });
  it('takes a sound whose own volume a setting turned off for one that was played', () => {
    const round = music(); for (const [i, ms] of times(8, 4000).entries()) round.state(ms - 1000, { hp: 100 - i }).state(ms, { hp: 99 - i }).play('blow.mp3', ms, { gain: 0 }).notes.push(['b', i + 2, '']);
    const heard = round.report(); expect(heard).toMatchObject({ silent: [], muted: 0, off: [{ name: '', times: 8 }] }); expect(checkedGameHeardReport(heard)).toEqual(heard);
    expect(gameHeardLines(heard).at(-1)).toBe('Sound: 8 sounds were played with their own volume turned down to nothing.');
  });
  it('says no more than what was heard when the music is on a silent bus', () => {
    const round = music(); round.notes.push(['b', 1, 'Music']); round.notes[2] = ['v', 1, 0, 0]; const heard = round.play('blow.mp3', 9000).report();
    expect(gameHeardLines(heard)).toEqual(['Sound: blow.mp3 x1. The round as a whole: -17 LUFS.', 'Sound: the bus Music is muted or turned down to nothing, and 1 sound was played there.']);
  });
  it('claims no silence beside something nobody can name', () => {
    const round = music(); round.notes.push(['x']); for (const [i, ms] of times(12, 4000).entries()) round.state(ms, { hp: 99 - i }); for (const ms of [1000, 9000]) round.play('blow.mp3', ms, { gain: 0.5 });
    const heard = round.report(60_000, ['horn.mp3']); expect(heard).toMatchObject({ hidden: true, silent: [], unheard: [], loud: null, sounds: [{ name: 'blow.mp3', times: 2 }] });
    expect(gameHeardLines(heard).at(-1)).toBe('Sound: something else plays that cannot be told from outside, such as an AudioStreamPolyphonic. It is not counted here.');
  });
  it('compares nothing with a file it could not measure', () => {
    const round = new Round({ 'blow.mp3': BLOW }).play('theme.ogg', 0, { gain: 0.2, until: -1, flags: GAME_HEARD_FLAGS.loop }); for (const ms of times(10, 3000)) round.play('blow.mp3', ms, { gain: 0.02 });
    round.listener.film('The end', 9000, 1); const heard = round.report();
    expect(heard).toMatchObject({ sounds: [{ name: 'blow.mp3', times: 10 }], music: [{ name: 'theme.ogg', loud: null }], loud: null, over: [], flat: [] });
  });
  it('does not name music that faded out before anybody could hear it', () => {
    const round = music({ 'title.ogg': MUSIC }); round.play('title.ogg', 0, { gain: 0.0005, until: 30, flags: GAME_HEARD_FLAGS.loop }).notes.push(['v', 2, 20, 0.0012]);
    expect(round.report().music.map(({ name }) => name)).toEqual(['theme.ogg']);
  });
  it('does not call one of several takes the same sound again', () => {
    const row = (flags: number) => { const round = music(); for (const ms of times(16, 250)) round.play('step-1.ogg or 3 more', ms, { flags }); return round.report().repeats.length; };
    expect([row(0), row(GAME_HEARD_FLAGS.varied)]).toEqual([1, 0]);
  });
  it('copies the new fields of a report, and takes one without them', () => {
    const heard = { ...music().report(), off: [{ name: 'SFX', times: 3 }], hidden: true as const };
    expect(checkedGameHeardReport(JSON.parse(JSON.stringify(heard)))).toEqual(heard); expect(checkedGameHeardReport(music().report())).toEqual(music().report());
    for (const off of ['x', [{ name: 'SFX', times: 0 }], [{ times: 1 }]]) expect(checkedGameHeardReport({ ...heard, off })).toBeNull();
  });
});

describe('measuring a file outside a browser', () => {
  const tone = (db: number, seconds: number, { hz = 997, rate = 44_100, channels = 2 } = {}) => ({ rate, channels: Array.from({ length: channels }, () => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 10 ** (db / 20) * Math.sin(2 * Math.PI * hz * i / rate))) });
  const round = (sounds: Parameters<typeof measureGameSound>[0]) => {
    const listener = new GameListener({ width: 1280, height: 720 }), { tops, levels } = measureGameSound(sounds);
    listener.add([['k', 1, 'tone.wav', 0], ['a', 1, 1, 0, -1, 0, 1, GAME_HEARD_FLAGS.loop], ['v', 1, 0, 1]]); listener.files({ files: [[1, 5, tops, levels]] }); return listener;
  };
  it('weighs it as the page of a web game does', () => {
    // ITU-R BS.1770: a tone of 997 Hz with -20 dB at its top is as loud as -20 LUFS on two channels, and so is a mono file that goes to both speakers.
    for (const sound of [tone(-20, 5), tone(-20, 5, { channels: 1 }), tone(-20, 5, { rate: 22_050 })]) expect(Math.abs(round([sound]).report(5000).loud! + 20)).toBeLessThanOrEqual(1);
    // An ear hears little of a rumble.
    expect(round([tone(-20, 5, { hz: 25 })]).report(5000).loud!).toBeLessThan(-26);
    // One of several takes: as loud as they are on average.
    expect(round([tone(-20, 5), tone(-60, 5)]).report(5000).loud).toBe(-23);
    expect(measureGameSound([]).levels).toBe('');
  });
  it('puts together what played at once', () => {
    const files = new Map([[1, tone(0, 2)]]), at = (gain: number) => mixGameSounds([[500, [[1, gain, 0.5, 1, false], [1, gain, 0.5, 1, false], [9, 1, 0, 1, false]]]], files)[0]!;
    expect(at(0.4)).toEqual([500, 0.8, 0]); expect(at(1)[1]).toBeCloseTo(2, 1); expect(at(1)[2]).toBeGreaterThan(1000);
    // A file that has ended is silent, and one that loops goes on.
    expect(mixGameSounds([[0, [[1, 1, 5, 1, false]]]], files)[0]![1]).toBe(0); expect(mixGameSounds([[0, [[1, 1, 5, 1, true]]]], files)[0]![1]).toBeCloseTo(1, 1);
  });
});

describe('a report of sound from outside', () => {
  const heard = (): GameHeardReport => { const round = music(); for (const [i, ms] of times(12, 4000).entries()) round.state(ms, { hp: 99 - i }); for (const ms of times(16, 250, 50_000)) round.play('gem.mp3', ms, { gain: 1.3 }); return round.report(60_000, ['horn.mp3']); };
  it('goes with the report of the watcher, field by field', () => {
    const watch = { looks: 3, touches: [], blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [], heard: { ...heard(), extra: 1 } };
    expect(checkedGameWatchReport(JSON.parse(JSON.stringify(watch)))).toEqual({ ...watch, heard: heard() });
    expect(gameWatchLines({ ...watch, heard: heard() })).toEqual(gameHeardLines(heard())); expect(gameHeardLines(heard()).length).toBeGreaterThan(3);
  });
  // Nine builds, 2026-12-30: "loaded but not heard in this round" stood in 109 checks, above what was wrong.
  it('leaves the plain lists out where only what is wrong is said', () => {
    const all = gameHeardLines(heard()), wrong = gameHeardLines(heard(), { wrong: true });
    expect(wrong).toEqual(all.slice(1).filter(line => !line.includes('loaded but not heard'))); expect(wrong.length).toBeGreaterThan(1);
    expect(gameWatchLines({ looks: 3, touches: [], blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [], heard: heard() }, { wrong: true })).toEqual(wrong);
    expect(gameHeardLines({ ...heard(), music: [], sounds: [], more: 0, made: undefined }, { wrong: true })).toContain('Sound: nothing was heard in the whole round.');
    expect(gameHeardLines({ ...heard(), music: [] }, { wrong: true })[0]).toBe('Sound: no music and no sound of the place.');
  });
  it('is refused when anything in it is wrong', () => {
    for (const change of [{ sounds: [{ name: 'x', times: 0 }] }, { loud: 'x' }, { over: [{}] }, { silent: [{ what: 'hp fell', times: 1, silent: 2, atMs: 0 }] }, { unheard: [1] }, { muted: -1 }, { clips: null }, { hush: { ms: 1 } }, { repeats: Array(9).fill({ name: 'x', times: 9, ms: 9 }) }]) expect(checkedGameHeardReport({ ...heard(), ...change })).toBeNull();
    expect(checkedGameHeardReport(null)).toBeNull();
  });
});
