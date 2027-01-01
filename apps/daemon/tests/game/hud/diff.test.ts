import { describe, expect, it } from 'vitest';
import { lineDiff } from '../../../src/game/hud/diff.js';

const numbered = (count: number, change: (i: number) => string = i => `line ${i}`) => `${Array.from({ length: count }, (_, i) => change(i + 1)).join('\n')}\n`;

describe('the diff of an apply', () => {
  it('is empty without a change and short for a new file', () => {
    expect(lineDiff(numbered(5), numbered(5))).toBe('');
    expect(lineDiff(null, numbered(300))).toBe('@@ -0,0 +1,300 @@ a new file with 300 lines');
  });

  it('shows two lines around each change, with the numbers that git gives them', () => {
    const after = numbered(20, i => i === 3 ? 'line three' : `line ${i}`).replace('line 15\n', '').replace('line 18\n', 'line 18\nnew\n');
    expect(lineDiff(numbered(20), after).split('\n')).toEqual([
      '@@ -1,5 +1,5 @@', ' line 1', ' line 2', '-line 3', '+line three', ' line 4', ' line 5',
      '@@ -13,8 +13,8 @@', ' line 13', ' line 14', '-line 15', ' line 16', ' line 17', ' line 18', '+new', ' line 19', ' line 20',
    ]);
  });

  it('cuts very long ones and stays quick', () => {
    const diff = lineDiff(numbered(9000), numbered(9000, i => `other ${i}`)).split('\n');
    expect(diff).toHaveLength(61);
    expect(diff.at(-1)).toBe('… 17941 more lines');
    expect(lineDiff('a\n', `${'x'.repeat(5000)}\n`).length).toBeLessThan(300);
  });
});
