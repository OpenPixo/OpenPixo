import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Both are copied into games as they are, so they are loaded here from where they ship. */
const FILES = ['game-sdk/openpixo-picture/phaser/letters.ts', 'game-templates/phaser3-vite/files/src/letters.ts'];
/** A text as Phaser measures it at 100 pixels: the baseline lies `ascent` below the top of the line, `descent` above its end. */
function written(value: string, { ascent, descent, lines = 1, top = 0, bottom = 0 }: { ascent: number; descent: number; lines?: number; top?: number; bottom?: number }) {
  const sizes: Record<string, [number, number]> = { 国: [86, 8], H: [72, 0] };
  const text = {
    text: value, originX: 0, originY: 0.5, height: (ascent + descent) * lines + top + bottom, padding: { top, bottom }, canvas: {},
    context: { measureText: (of: string) => ({ actualBoundingBoxAscent: sizes[of]![0], actualBoundingBoxDescent: sizes[of]![1] }) },
    style: { syncFont() {}, getTextMetrics: () => ({ ascent, descent, fontSize: ascent + descent }) },
    setOrigin(x: number, y: number) { text.originX = x; text.originY = y; return text; },
  };
  return text;
}

// 带上双龙同归 stood visibly above the middle of its painted button (last-light, 2026-12-31). In 13 fonts the letters were up to 11 percent off.
describe.each(FILES)('words on something painted, %s', file => {
  const load = async () => (await import(pathToFileURL(path.resolve(import.meta.dirname, '../../..', file)).href) as { onLetters(text: unknown): ReturnType<typeof written> }).onLetters;

  it.each([
    ['Chinese', '带上铜钟', 88 - (86 - 8) / 2],
    ['Latin', 'START', 88 - 72 / 2],
    ['a number', '14/60', 88 - 72 / 2],
  ])('has the middle of its letters where the middle of the line would be: %s', async (_name, value, middle) => {
    const text = (await load())(written(value, { ascent: 88, descent: 32 }));
    expect(text.originY * text.height).toBeCloseTo(middle, 6);
    expect(text.originX).toBe(0);
  });

  it('counts a padding of the text, and several lines', async () => {
    const onLetters = await load(), padded = onLetters(written('START', { ascent: 88, descent: 32, top: 6, bottom: 20 })), two = onLetters(written('A\nB', { ascent: 88, descent: 32, lines: 2 }));
    expect(padded.originY * padded.height).toBeCloseTo(6 + 88 - 36, 6);
    expect(two.originY * two.height).toBeCloseTo((88 - 36 + 120 + 88 - 36) / 2, 6);
  });
});
