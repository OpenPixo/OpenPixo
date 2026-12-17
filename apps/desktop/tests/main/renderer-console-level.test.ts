// renderer.log is where the desktop keeps the page's warnings and errors.
// Electron now reports a console message's level as a word ("warning"), not a
// number, so every renderer warning was dropped and only errors were kept
// (the 毒茶 run's renderer.log held errors only). D5's route-change warning
// needs warnings to reach the file.

import { describe, expect, test } from 'vitest';

import { persistsRendererConsoleLevel, rendererConsoleLevel } from '../../src/main/runtime.js';

describe('renderer console levels', () => {
  test('keeps warnings and errors whether Electron names the level or numbers it', () => {
    expect(rendererConsoleLevel('warning')).toBe('warn');
    expect(rendererConsoleLevel(2)).toBe('warn');
    expect(rendererConsoleLevel('error')).toBe('error');
    expect(rendererConsoleLevel(3)).toBe('error');
    expect(persistsRendererConsoleLevel(rendererConsoleLevel('warning'))).toBe(true);
    expect(persistsRendererConsoleLevel(rendererConsoleLevel('error'))).toBe(true);
  });

  test('leaves info and debug out of renderer.log', () => {
    expect(rendererConsoleLevel('info')).toBe('info');
    expect(rendererConsoleLevel('debug')).toBe('debug');
    expect(rendererConsoleLevel(undefined)).toBe('log');
    expect(persistsRendererConsoleLevel(rendererConsoleLevel('info'))).toBe(false);
    expect(persistsRendererConsoleLevel(rendererConsoleLevel(1))).toBe(false);
  });
});
