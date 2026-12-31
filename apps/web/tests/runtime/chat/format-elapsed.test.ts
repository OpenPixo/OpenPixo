import { describe, expect, it } from 'vitest';
import { formatElapsed, formatShellElapsed } from '../../../src/runtime/chat/format';

describe('elapsed time in the chat', () => {
  it('never counts sixty seconds beside the minutes', () => {
    expect(formatShellElapsed(479_800)).toBe('8m 0s');
    expect(formatElapsed(479_800)).toBe('8m 0s');
    expect(formatShellElapsed(59_700)).toBe('1m 0s');
    expect(formatElapsed(59_990)).toBe('1m 0s');
  });

  it('keeps the short times as they were', () => {
    expect(formatShellElapsed(9_400)).toBe('9.4s');
    expect(formatShellElapsed(31_200)).toBe('31s');
    expect(formatShellElapsed(72_000)).toBe('1m 12s');
    expect(formatElapsed(6_140)).toBe('6.1s');
    expect(formatShellElapsed(400)).toBeNull();
  });
});
