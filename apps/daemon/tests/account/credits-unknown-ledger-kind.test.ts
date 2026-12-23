import { describe, expect, it } from 'vitest';
import { creditsLedger } from '../../src/account/credits.js';
import { ledgerKindLabel } from '../../src/account/credits-cli.js';

const at = (minute: number) => `2026-12-20T10:0${minute}:00.000Z`;

// An installed app meets kinds of credit movement that were added to the cloud after it was built.
describe('credit history with a kind newer than this app', () => {
  it('keeps every row, with the amounts untouched, and calls the unknown one other', () => {
    const { entries, nextCursor } = creditsLedger({
      entries: [
        { id: 'entry-3', kind: 'usage', amount: -4, balanceAfter: 896, createdAt: at(3), reference: 'r1' },
        { id: 'entry-2', kind: 'a_later_kind', amount: -100, balanceAfter: 900, createdAt: at(2), reference: 'later:1' },
        { id: 'entry-1', kind: 'topup', amount: 1000, balanceAfter: 1000, createdAt: at(1), reference: null },
      ],
      nextCursor: 'more',
    });
    expect(entries).toEqual([
      { id: 'entry-3', kind: 'usage', amount: -4, balanceAfter: 896, createdAt: at(3), reference: 'r1' },
      { id: 'entry-2', kind: 'other', amount: -100, balanceAfter: 900, createdAt: at(2), reference: 'later:1' },
      { id: 'entry-1', kind: 'topup', amount: 1000, balanceAfter: 1000, createdAt: at(1), reference: null },
    ]);
    expect(nextCursor).toBe('more');
    expect(JSON.stringify(entries)).not.toContain('a_later_kind');
  });

  // A row is never dropped or repaired: a history that leaves out money would be worse than none.
  it.each([
    ['no kind', { kind: undefined }],
    ['an amount that is not a whole number', { amount: -1.5 }],
    ['no balance', { balanceAfter: undefined }],
  ])('still refuses a history whose row has %s', (_what, broken) => {
    const row = { id: 'entry-1', kind: 'a_later_kind', amount: -1, balanceAfter: 9, createdAt: at(1), reference: null };
    expect(() => creditsLedger({ entries: [{ ...row, ...broken }], nextCursor: null })).toThrow();
  });

  it('names it in plain words in pixo credits history', () => {
    expect(ledgerKindLabel('other')).toBe('Other change / 其他变动');
  });
});
