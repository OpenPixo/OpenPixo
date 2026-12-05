import { describe, expect, it } from 'vitest';
import { parseGameCompareTarget } from '../src/api/game-project.js';

describe('parseGameCompareTarget', () => {
  it('keeps a project-relative image path with forward slashes', () => {
    expect(parseGameCompareTarget('concept/screen-bag.png')).toBe('concept/screen-bag.png');
    expect(parseGameCompareTarget('.\\references\\layout-forge.JPG')).toBe('references/layout-forge.JPG');
    expect(parseGameCompareTarget(' art/target.webp ')).toBe('art/target.webp');
  });

  it('refuses paths that leave the project, absolute paths and non-images', () => {
    for (const value of ['../outside.png', 'concept/../../x.png', '/etc/x.png', 'C:/Users/x.png', 'c:x.png', 'concept//x.png',
      'notes.md', '', 'a'.repeat(401) + '.png', 42, undefined]) {
      expect(() => parseGameCompareTarget(value), String(value)).toThrow(/--compare/);
    }
  });
});
