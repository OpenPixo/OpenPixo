/** Enough to see what changes. It is there to be read, never to be applied. */
const CONTEXT = 2, MOST = 60, WIDE = 200, CELLS = 4_000_000;
type Line = readonly [' ' | '-' | '+', string];

const linesOf = (text: string) => text.replace(/\n$/u, '').split('\n');

/** The lines that differ, in order, by the longest row of lines that both have. */
function between(from: string[], to: string[]): Line[] {
  const gone = (lines: string[]): Line[] => lines.map(line => ['-', line]), come = (lines: string[]): Line[] => lines.map(line => ['+', line]);
  if (!from.length || !to.length || from.length * to.length > CELLS) return [...gone(from), ...come(to)];
  const wide = to.length + 1, same = new Uint16Array((from.length + 1) * wide), out: Line[] = [];
  for (let i = from.length - 1; i >= 0; i--) for (let j = to.length - 1; j >= 0; j--) same[i * wide + j] = from[i] === to[j] ? same[(i + 1) * wide + j + 1]! + 1 : Math.max(same[(i + 1) * wide + j]!, same[i * wide + j + 1]!);
  let i = 0, j = 0;
  while (i < from.length && j < to.length) {
    if (from[i] === to[j]) { out.push([' ', from[i]!]); i++; j++; }
    else if (same[(i + 1) * wide + j]! >= same[i * wide + j + 1]!) out.push(['-', from[i++]!]);
    else out.push(['+', to[j++]!]);
  }
  return [...out, ...gone(from.slice(i)), ...come(to.slice(j))];
}

/** What changes, as in a unified diff. Of a new file only how long it is, because all of it is new. */
export function lineDiff(before: string | null, after: string): string {
  const to = linesOf(after);
  if (before === null) return `@@ -0,0 +1,${to.length} @@ a new file with ${to.length} lines`;
  const from = linesOf(before), least = Math.min(from.length, to.length);
  let head = 0, tail = 0;
  while (head < least && from[head] === to[head]) head++;
  while (tail < least - head && from.at(-1 - tail) === to.at(-1 - tail)) tail++;
  const all: Line[] = [...from.slice(0, head).map(line => [' ', line] as const), ...between(from.slice(head, from.length - tail), to.slice(head, to.length - tail)), ...from.slice(from.length - tail).map(line => [' ', line] as const)];
  const near = all.map((_, i) => all.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(([sign]) => sign !== ' ')), out: string[] = [];
  let old = 1, now = 1;
  for (let i = 0; i < all.length; i++) {
    if (near[i] && !near[i - 1]) {
      const end = near.indexOf(false, i), hunk = all.slice(i, end < 0 ? undefined : end), count = (not: string) => hunk.filter(([sign]) => sign !== not).length;
      out.push(`@@ -${old},${count('+')} +${now},${count('-')} @@`);
    }
    const [sign, line] = all[i]!;
    if (near[i]) out.push(sign + (line.length > WIDE ? `${line.slice(0, WIDE)}…` : line));
    if (sign !== '+') old++;
    if (sign !== '-') now++;
  }
  return out.length > MOST ? [...out.slice(0, MOST), `… ${out.length - MOST} more lines`].join('\n') : out.join('\n');
}
