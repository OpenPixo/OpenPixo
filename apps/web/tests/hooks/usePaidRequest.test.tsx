// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPaidRequestsForTests, usePaidRequest, type PaidAnswers, type PaidOrder } from '../../src/hooks/usePaidRequest';

const refreshCredits = vi.hoisted(() => vi.fn(async () => null));
vi.mock('../../src/hooks/useOpenPixoAccount', () => ({ refreshOpenPixoCredits: refreshCredits }));

class Refusal extends Error { constructor(readonly code: string) { super(code); } }
const answers: PaidAnswers = {
  unanswered: error => !(error instanceof Refusal),
  numberRefused: error => error instanceof Refusal && error.code === 'CONFLICT',
};
const picture = (name = 'fox.png', lastModified = 1) => new File(['png'], name, { type: 'image/png', lastModified });
const order = (change: Record<string, unknown> = {}, price = 4): PaidOrder =>
  ({ what: { words: 'a fox', picture: picture(), options: { mode: 'bust', count: 1 }, projectId: 'p1', ...change }, price });
const HOUR = 3_600_000;
const quote = (quoteId: string, inMs = HOUR) => ({ quoteId, expiresAt: new Date(Date.now() + inMs).toISOString() });

const setup = () => renderHook(() => usePaidRequest(answers)).result;
type Paid = ReturnType<typeof setup>;
/** Presses the button once; the service answers with `reply`, or fails with it when it is an error. Gives the number it was asked with. */
async function press(paid: Paid, what: PaidOrder, reply: unknown, held?: ReturnType<typeof quote>) {
  const numbers: string[] = [];
  const result = await act(async () => paid.current.pay(what, async number => {
    numbers.push(number);
    if (reply instanceof Error) throw reply;
    return reply;
  }, held));
  return { number: numbers[0], result };
}
const lost = new TypeError('Failed to fetch');

beforeEach(() => { forgetPaidRequestsForTests(); refreshCredits.mockClear(); });
afterEach(cleanup);

describe('the order number', () => {
  it('stays the same until there is an answer, then the next press is a new order', async () => {
    const paid = setup();
    const first = await press(paid, order(), lost);
    expect(first.result).toEqual({ kind: 'unanswered', error: lost });
    expect(paid.current.unanswered(order())).toBeTruthy();
    expect((await press(paid, order(), lost)).number).toBe(first.number);
    const answered = await press(paid, order(), 'job');
    expect(answered).toEqual({ number: first.number, result: { kind: 'paid', value: 'job' } });
    expect(paid.current.unanswered(order())).toBeNull();
    expect((await press(paid, order(), 'job')).number).not.toBe(first.number);
  });

  it.each([
    ['words', order({ words: 'an owl' })],
    ['picture', order({ picture: picture('owl.png') })],
    ['picture saved again under its name', order({ picture: picture('fox.png', 2) })],
    ['options', order({ options: { mode: 'full', count: 1 } })],
    ['project', order({ projectId: 'p2' })],
  ])('is a new one when the %s changed, and the old one again when it is changed back', async (_what, changed) => {
    const paid = setup();
    const first = await press(paid, order(), lost);
    expect(paid.current.unanswered(changed)).toBeNull();
    const other = await press(paid, changed, 'job');
    expect(other.number).not.toBe(first.number);
    expect((await press(paid, order(), 'job')).number).toBe(first.number);
  });

  it('does not change with the order its fields are written in, or when the same file is chosen again', async () => {
    const paid = setup();
    const first = await press(paid, order(), lost);
    const same: PaidOrder = { price: 4, what: { projectId: 'p1', options: { count: 1, mode: 'bust' }, picture: picture(), words: 'a fox', style: undefined } };
    expect((await press(paid, same, 'job')).number).toBe(first.number);
  });

  it('is kept when a retry is refused, since that says nothing about the first press', async () => {
    const paid = setup();
    const first = await press(paid, order(), lost), refusal = new Refusal('RATE_LIMITED');
    const refused = await press(paid, order(), refusal);
    expect(refused).toEqual({ number: first.number, result: { kind: 'refused', error: refusal, earlier: 'open' } });
    expect((await press(paid, order(), 'job')).number).toBe(first.number);
  });

  it('is dropped when the order was refused outright, or the number itself is', async () => {
    const paid = setup();
    const refusal = new Refusal('PAUSED');
    const first = await press(paid, order(), refusal);
    expect(first.result).toEqual({ kind: 'refused', error: refusal, earlier: 'none' });
    const second = await press(paid, order(), lost);
    expect(second.number).not.toBe(first.number);
    const conflict = await press(paid, order(), new Refusal('CONFLICT'));
    expect(conflict).toMatchObject({ number: second.number, result: { kind: 'refused', earlier: 'lost' } });
    expect((await press(paid, order(), 'job')).number).not.toBe(second.number);
  });

  it('outlives the screen that sent it', async () => {
    const view = renderHook(() => usePaidRequest(answers));
    const first = await press(view.result, order(), lost);
    view.unmount();
    const again = setup();
    expect(again.current.unanswered(order())).toBeTruthy();
    expect((await press(again, order(), 'job')).number).toBe(first.number);
  });
});

it('is one order when it is asked for again from another screen before the answer', async () => {
  const closed = renderHook(() => usePaidRequest(answers)), numbers: string[] = [];
  let answer!: (value: string) => void;
  let first!: Promise<unknown>;
  act(() => { first = closed.result.current.pay(order(), number => { numbers.push(number); return new Promise<string>(resolve => { answer = resolve; }); }); });
  expect(closed.result.current.unanswered(order())).toBeNull();
  closed.unmount();
  const reopened = setup();
  expect(reopened.current.unanswered(order())).toBeTruthy();
  numbers.push((await press(reopened, order(), 'job')).number!);
  expect(new Set(numbers).size).toBe(1);
  await act(async () => { answer('job'); await first; });
  expect(reopened.current.unanswered(order())).toBeNull();
});

it('sends the price that was on the button with the order, a repeat included', async () => {
  const paid = setup(), sent: unknown[] = [];
  const send = async (number: string, price: number | null) => { sent.push([number, price]); if (sent.length === 1) throw lost; return 'job'; };
  await act(async () => { await paid.current.pay(order({}, 4), send); });
  await act(async () => { await paid.current.pay(order({}, 4), send); });
  await act(async () => { await paid.current.pay({ what: 'quoted', price: null }, send, quote('quote-1')); });
  expect(sent).toEqual([[(sent[0] as string[])[0], 4], [(sent[0] as string[])[0], 4], ['quote-1', null]]);
});

describe('a price that changed after a press that got no answer', () => {
  const sender = (reply: unknown, sent: unknown[][]) => async (number: string, price: number | null) => {
    sent.push([number, price]);
    if (reply instanceof Error) throw reply;
    return reply;
  };

  it('asks about the earlier order at its own price first, so a paid order is not paid again', async () => {
    const paid = setup(), sent: unknown[][] = [];
    await act(async () => { await paid.current.pay(order({}, 4), sender(lost, sent)); });
    expect(paid.current.unanswered(order({}, 5))).toBeTruthy();
    const result = await act(async () => paid.current.pay(order({}, 5), sender('job', sent)));
    expect(result).toEqual({ kind: 'paid', value: 'job' });
    expect(sent[1]).toEqual([sent[0]![0], 4]);
  });

  it('is a new order at the new price once the service says the earlier one was never placed', async () => {
    const paid = setup(), sent: unknown[][] = [], changed = new Refusal('CONFLICT');
    await act(async () => { await paid.current.pay(order({}, 4), sender(lost, sent)); });
    const refused = await act(async () => paid.current.pay(order({}, 5), sender(changed, sent)));
    expect(refused).toEqual({ kind: 'refused', error: changed, earlier: 'lost' });
    await act(async () => { await paid.current.pay(order({}, 5), sender('job', sent)); });
    expect(sent[2]![0]).not.toBe(sent[0]![0]);
    expect(sent[2]![1]).toBe(5);
  });
});

describe('a price held by a quote', () => {
  const quoted: PaidOrder = { what: { words: 'a fox' }, price: null };

  it('is the order number, and is not sent once it ran out', async () => {
    const paid = setup();
    expect((await press(paid, quoted, 'run', quote('quote-1'))).number).toBe('quote-1');
    refreshCredits.mockClear();
    const late = await press(paid, quoted, 'run', quote('quote-2', -1));
    expect(late).toEqual({ number: undefined, result: { kind: 'expired' } });
    expect(refreshCredits).not.toHaveBeenCalled();
  });

  it('is still asked about after it ran out when the first answer was lost, whatever newer price is offered', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const paid = setup(), first = quote('quote-1');
      await press(paid, quoted, lost, first);
      vi.setSystemTime(Date.now() + 2 * HOUR);
      expect(paid.current.unanswered(quoted)?.quote).toEqual(first);
      expect((await press(paid, quoted, 'run', quote('quote-2'))).number).toBe('quote-1');
    } finally { vi.useRealTimers(); }
  });
});

it('sends one order for two presses, and says it is busy until the answer', async () => {
  const paid = setup();
  let answer!: (value: string) => void;
  const send = vi.fn(() => new Promise<string>(resolve => { answer = resolve; }));
  let first!: Promise<unknown>, second!: Promise<unknown>;
  act(() => { first = paid.current.pay(order(), send); second = paid.current.pay(order({ words: 'an owl' }), send); });
  expect(await second).toEqual({ kind: 'running' });
  expect(paid.current.busy).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => { answer('job'); await first; });
  expect(paid.current.busy).toBe(false);
});

it.each([['answered', 'job'], ['refused', new Refusal('PAUSED')], ['left without an answer', lost]])(
  'reads the balance again when the order is %s', async (_how, reply) => {
    await press(setup(), order(), reply);
    expect(refreshCredits).toHaveBeenCalledTimes(1);
  });
