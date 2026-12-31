import { GAME_COURSE, gameCourseGap, type GameCourse } from '@openpixo/contracts';

/**
 * The round on one line of time, below the pictures of its places: what the game was doing, every press with the longest
 * pause marked, and its own numbers, each on a scale of its own. In grey behind it the same player in the version before.
 */
const NAMES = 190, VALUES = 120, HEAD = 26, BAND = 20, PRESSES = 22, ROW = 48, FOOT = 20;
const NOW = '#5b9bf5', BEFORE = '#8d8d97', INK = '#ffffff', SOFT = '#b9b9c2', LINE = '#3a3a45', BANDS = ['#34343f', '#2a2a33'];
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];

const escape = (text: string) => text.replace(/[<>&"']/g, ch => `&#${ch.charCodeAt(0)};`);
const short = (value: number) => String(Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10);
const clock = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const text = (x: number, y: number, words: string, { size = 13, fill = SOFT, anchor = 'start' }: { size?: number; fill?: string; anchor?: 'start' | 'middle' | 'end' } = {}) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="Segoe UI, Microsoft YaHei, Arial, sans-serif" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${escape(words)}</text>`;
/** Cut to about what fits. A Chinese character is as wide as two others. */
const fitting = (words: string, width: number, size = 13): string => {
  let room = width / (size * 0.56), at = 0; const all = [...words];
  while (at < all.length && (room -= all[at]!.charCodeAt(0) > 0x2e80 ? 1.8 : 1) >= 0) at++;
  return at === all.length ? words : at < 3 ? '' : `${all.slice(0, at - 1).join('')}…`;
};

/** `frames`: when each picture above was taken. `before`: how the same player got on in the last other version, and when that was. */
export function courseStrip(course: GameCourse, frames: readonly number[], width: number, before?: { course: GameCourse; at: string } | null): { svg: string; height: number } {
  const old = before?.course, ms = Math.max(course.ms, old?.ms ?? 0, 1), left = NAMES, wide = width - NAMES - VALUES;
  const x = (at: number) => left + Math.min(at, ms) / ms * wide, parts: string[] = [];
  let y = HEAD;
  if (course.phases.length > 1) {
    parts.push(text(8, y + 14, 'what the game does'));
    course.phases.forEach(({ atMs, name }, i) => {
      const from = x(atMs), to = x(course.phases[i + 1]?.atMs ?? course.ms), words = fitting(name, to - from - 8, 12);
      parts.push(`<rect x="${from.toFixed(1)}" y="${y}" width="${Math.max(1, to - from - 1).toFixed(1)}" height="${BAND - 2}" fill="${BANDS[i % 2]}"/>`, words ? text(from + 4, y + 13, words, { size: 12 }) : '');
    });
    y += BAND + 4;
  }
  const presses = (one: GameCourse, name: string, colour: string) => {
    const gap = gameCourseGap(one);
    parts.push(text(8, y + 15, name));
    if (gap && gap.ms > GAME_COURSE.pause) {
      const from = x(gap.atMs), to = x(gap.atMs + gap.ms), words = `${(gap.ms / 1000).toFixed(1)} s nothing pressed`;
      parts.push(`<rect x="${from.toFixed(1)}" y="${y + 2}" width="${(to - from).toFixed(1)}" height="${PRESSES - 6}" fill="#ffffff" fill-opacity=".09"/>`, fitting(words, to - from - 8, 12) === words ? text((from + to) / 2, y + 14, words, { size: 12, fill: INK, anchor: 'middle' }) : '');
    }
    parts.push(one.holds.length ? `<path d="${one.holds.map(([from, to]) => `M${x(from).toFixed(1)} ${y + PRESSES / 2 - 1}H${Math.max(x(to), x(from) + 1).toFixed(1)}`).join('')}" stroke="${colour}" stroke-opacity=".45" stroke-width="6"/>` : '');
    if (one.same && one.same.ms > GAME_COURSE.pause) {
      const from = x(one.same.atMs), to = x(one.same.atMs + one.same.ms), long = `${(one.same.ms / 1000).toFixed(1)} s`, all = `${long} the same keys held`, words = fitting(all, to - from - 8, 12) === all ? all : long;
      parts.push(`<rect x="${from.toFixed(1)}" y="${y + 2}" width="${(to - from).toFixed(1)}" height="${PRESSES - 6}" fill="${colour}" fill-opacity=".45"/>`, fitting(words, to - from - 8, 12) === words ? text((from + to) / 2, y + 14, words, { size: 12, fill: INK, anchor: 'middle' }) : '');
    }
    parts.push(`<path d="${one.presses.map(at => `M${x(at).toFixed(1)} ${y + 2}v${PRESSES - 6}`).join('')}" stroke="${colour}" stroke-width="1.5"/>`, text(width - 8, y + 15, `${one.presses.length}`, { anchor: 'end' }));
    y += PRESSES;
  };
  presses(course, 'keys and clicks', NOW);
  if (old) presses(old, 'before', BEFORE);
  y += 6;
  for (const { field, points } of course.numbers) {
    const was = old?.numbers.find(one => one.field === field)?.points, values = [...points, ...was ?? []].map(([, value]) => value);
    // From zero: four of seventy health lost is next to nothing, and has to look like it.
    const low = Math.min(0, ...values), high = Math.max(0, ...values), top = y + 5, tall = ROW - 12, at = (value: number) => top + (high === low ? tall / 2 : (high - value) / (high - low) * tall);
    // A number stands until the next one, so the line goes in steps.
    const line = (list: readonly [number, number][], end: number) => list.map(([when, value], i) => i ? `H${x(when).toFixed(1)}V${at(value).toFixed(1)}` : `M${x(when).toFixed(1)} ${at(value).toFixed(1)}`).join('') + `H${x(end).toFixed(1)}`;
    const own = points.map(([, value]) => value);
    parts.push(`<path d="M${left} ${top + tall + 3}H${left + wide}" stroke="${LINE}"/>`, text(8, y + 26, fitting(field, NAMES - 16, 14), { size: 14, fill: INK }),
      was ? `<path d="${line(was, old!.ms)}" fill="none" stroke="${BEFORE}" stroke-width="1.5" stroke-dasharray="4 3"/>` : '',
      `<path d="${line(points, course.ms)}" fill="none" stroke="${NOW}" stroke-width="2"/>`,
      text(width - 8, top + 9, `most ${short(Math.max(...own))}`, { size: 12, anchor: 'end' }), text(width - 8, top + tall, `least ${short(Math.min(...own))}`, { size: 12, anchor: 'end' }));
    y += ROW;
  }
  const step = STEPS.find(seconds => ms / 1000 / seconds <= 12) ?? 3600, lines: string[] = [];
  for (let at = 0; at * 1000 <= ms; at += step) parts.push(text(x(at * 1000), y + 14, clock(at), { size: 12, anchor: at ? 'middle' : 'start' }));
  frames.forEach((at, i) => {
    lines.push(`<path d="M${x(at).toFixed(1)} ${HEAD - 4}V${y}" stroke="${LINE}"/>`);
    if (!i || x(at) - x(frames[i - 1]!) > 26) lines.push(text(x(at), HEAD - 8, `#${i + 1}`, { size: 12, anchor: i ? 'middle' : 'start' }));
  });
  const title = text(8, HEAD - 8, before ? `grey: ${before.at}` : 'this round', { size: 13, fill: INK });
  const height = y + FOOT;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${lines.join('')}${title}${parts.join('')}</svg>`, height };
}
