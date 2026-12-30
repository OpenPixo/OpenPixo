// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GamePlanView, GameStageView } from '@openpixo/contracts';
import { NextStageLine } from '../../../src/components/chat/NextStageLine';
import { en } from '../../../src/i18n/locales/en';
import { planFile, planView } from '../../helpers/game-plan';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const approved = { status: 'approved' as const, startedAt: 1, approvedAt: 2 };
const reply = '阶段 2 / 共 4：敌人与升级\n\n做好了，按方向键试试。\n阶段完成。';

function renderLine(props: Partial<Parameters<typeof NextStageLine>[0]> = {}) {
  const onStart = vi.fn(async () => true);
  const review = vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'ready' } }));
  vi.stubGlobal('fetch', review);
  render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={onStart} {...props} />);
  return { onStart };
}

describe('the next-stage offer', () => {
  it('offers the stage after the finished one and opens it on click', async () => {
    const { onStart } = renderLine();
    expect(screen.getByTestId('next-stage-line').className).toContain('open');
    const start = screen.getByTestId('next-stage-start');
    expect(start.textContent).toBe('Continue stage 3 of 4 in a new conversation');
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
  });

  it('shows a missing replay and keeps the stage unverified', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-replay' } })));
    const onStart = vi.fn(async () => true);
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={onStart} />);
    await screen.findByText(/has not played this version through without errors yet/);
    fireEvent.click(screen.getByTestId('next-stage-start'));
    expect(onStart).not.toHaveBeenCalled();
  });

  it('says that the AI still has to write down how the stage came out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-record' } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    await screen.findByText(/has not written down yet how this stage came out/);
    expect(screen.getByTestId('next-stage-start').hasAttribute('disabled')).toBe(true);
  });

  // 合兵守堤 run, 2026-12-21: the button stayed disabled with a generic line after a later stage changed the first screen.
  it('says which first screen went stale and what changed, so the user knows what to ask for', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-comparison',
      firstScreen: { status: 'stale', screen: 'prepare', changed: ['inventory'] } } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    expect(await screen.findByText('The first screen (prepare) was compared before its entry in src/visuals.json changed, so that check no longer counts. '
      + 'Ask the agent to compare it again and replay an action on it. If the game opens on an intro, ask it to wait for that screen before the screenshot.')).toBeTruthy();
    expect(screen.getByTestId('next-stage-start').hasAttribute('disabled')).toBe(true);
  });

  it('keeps the plain comparison hint for a first screen never compared', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-comparison', firstScreen: { status: 'pending' } } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    await screen.findByText(/has not compared the first screen with the picture you chose yet/);
  });

  it.each([
    ['while the agent works', { streaming: true }],
    ['for a viewer', { viewerOnly: true }],
    ['while planning', { plan: { status: 'planning' as const, startedAt: 1 } }],
    ['under a reply without a stage label', { latestReply: '剑光改亮了。' }],
    ['after the last stage', { latestReply: 'Stage 4 of 4: the boss' }],
    ['where the host cannot open a conversation', { onStart: undefined }],
  ])('stays closed %s', (_name, props) => {
    renderLine(props);
    expect(screen.getByTestId('next-stage-line').className).not.toContain(' open');
  });

  // 堕天, 2026-12-29: "start stage 1 in a new conversation" stood there while stage 1 was already built.
  it('offers no made-up stage while it is closed, and closes with the one it offered', () => {
    const line = (streaming: boolean, latestReply: string) => <NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={latestReply} streaming={streaming} onStart={vi.fn(async () => true)} />;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'ready' } })));
    const { rerender } = render(line(false, 'The rain is heavier now.'));
    expect(screen.queryByTestId('next-stage-start')).toBeNull();
    rerender(line(false, reply));
    expect(screen.getByTestId('next-stage-start').textContent).toBe('Continue stage 3 of 4 in a new conversation');
    rerender(line(true, ''));
    expect(screen.getByTestId('next-stage-line').className).not.toContain(' open');
    expect(screen.getByTestId('next-stage-start').textContent).toBe('Continue stage 3 of 4 in a new conversation');
  });

  it('says so when the conversation could not be opened', async () => {
    renderLine({ onStart: vi.fn(async () => false) });
    await waitFor(() => expect(screen.getByTestId('next-stage-start').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('next-stage-start'));
    await screen.findByRole('alert');
  });
});

describe('a stage that is not ready to go on from', () => {
  const lacks = (stageReview: Record<string, unknown>) => vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', ...stageReview } }));
  const show = (review: ReturnType<typeof vi.fn>, props: Partial<Parameters<typeof NextStageLine>[0]> = {}) => {
    const onAsk = vi.fn(async () => {});
    vi.stubGlobal('fetch', review);
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} onAsk={onAsk} {...props} />);
    return { onAsk };
  };

  it.each([
    ['a play test', { status: 'needs-replay' }, en['chat.nextStage.askReplay']],
    ['a comparison', { status: 'needs-comparison', firstScreen: { status: 'pending' } }, en['chat.nextStage.askCompare']],
    ['a note', { status: 'needs-record' }, en['chat.nextStage.askRecord']],
    ['a new comparison', { status: 'needs-comparison', firstScreen: { status: 'stale', screen: 'prepare', changed: ['inventory'] } },
      'Before the next stage, compare the first screen (prepare) with the picture I chose again, because its entry in src/visuals.json changed since. '
      + 'Play an action on it too. If the game opens on an intro, wait for that screen before the screenshot.'],
  ])('has the AI finish %s with one message', async (_name, review, message) => {
    const { onAsk } = show(lacks(review));
    const ask = await screen.findByRole('button', { name: en['chat.nextStage.finish'] });
    fireEvent.click(ask);
    fireEvent.click(ask);
    await waitFor(() => expect(ask).toBeEnabled());
    expect(onAsk.mock.calls).toEqual([[message]]);
    expect(screen.getByTestId('next-stage-start')).toBeDisabled();
  });

  it('checks again when the check could not be read, and sends the AI nothing', async () => {
    const review = vi.fn(async () => new Response(null, { status: 500 }));
    const { onAsk } = show(review);
    const again = await screen.findByRole('button', { name: en['chat.nextStage.checkAgain'] });
    expect(screen.queryByRole('button', { name: en['chat.nextStage.finish'] })).toBeNull();
    review.mockImplementation(async () => Response.json({ stageReview: { messageId: 'turn', status: 'ready' } }) as never);
    fireEvent.click(again);
    await waitFor(() => expect(screen.getByTestId('next-stage-start')).toBeEnabled());
    expect(review).toHaveBeenCalledTimes(2);
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('asks nothing of the AI while a turn runs or once the stage is ready', async () => {
    show(lacks({ status: 'needs-replay' }), { streaming: true });
    expect(screen.queryByRole('button', { name: en['chat.nextStage.finish'] })).toBeNull();
    cleanup();
    show(lacks({ status: 'ready' }));
    await waitFor(() => expect(screen.getByTestId('next-stage-start')).toBeEnabled());
    expect(screen.queryByRole('button', { name: en['chat.nextStage.finish'] })).toBeNull();
  });
});

describe('for a plan the app keeps', () => {
  /** The storm, stage 3 of 4, as far as the test says. */
  const at = (stage: Partial<GameStageView>, over: Partial<GamePlanView> = {}): GamePlanView => {
    const view = planView(over);
    return { ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, ...stage } : item)) };
  };
  const line = () => screen.getByTestId('next-stage-line');
  const start = () => screen.getByTestId('next-stage-start');

  it('takes the stage from the plan at once, whatever the reply is labelled', async () => {
    // The user had a stage added since: the reply still counts three stages, the plan four.
    const { onStart } = renderLine({ view: at({ state: 'ready' }), latestReply: 'Stage 3 of 3: The storm\n\nDone.\nStage complete.' });
    expect(line()).toHaveAttribute('aria-hidden', 'false');
    expect(start()).toHaveTextContent('Continue stage 4 of 4 in a new conversation');
    expect(start()).toBeEnabled();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(start());
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['built-note', 'has not written down yet how this stage came out'],
    ['playtest', 'has not played this version through without errors yet'],
  ] as const)('says in words what the stage still lacks: %s', (missing, words) => {
    renderLine({ view: at({ missing: [missing] }) });
    expect(line().textContent).toContain(words);
    expect(start()).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
  });

  // 堕天, 2026-12-29: the user could go on without ever hearing that the town had no wall, gate or trees.
  // Its first real lines filled the strip with the title screen's small differences and never reached the town.
  it('names the biggest gap in a line, and has the AI add what is missing on a click', async () => {
    const pair = { check: 'compared' as const, faults: 0 };
    const screens = [{ name: 'Town', target: 'concept/town.png', ...pair, lacks: 'the wall, a cart', gap: 2 }, { name: 'Bag', target: 'concept/bag.png', ...pair, lacks: '' }, { name: 'Shop', target: 'concept/shop.png', ...pair, lacks: 'the sign.', gap: 1 }];
    const onAsk = vi.fn(async () => {}), onSeeLacks = vi.fn();
    renderLine({ view: at({ state: 'ready', screens }), onAsk, onSeeLacks });
    expect(line().textContent).toContain('Beside your picture, Shop still lacks: the sign. One more screen lacks something.');
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(onSeeLacks).toHaveBeenCalledOnce();
    // The user may leave it as it is.
    expect(start()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: en['chat.nextStage.makeLacks'] }));
    await waitFor(() => expect(onAsk.mock.calls).toEqual([[en['chat.nextStage.askLacks'].replace('{stage}', '3')]]));
    cleanup();
    renderLine({ view: at({ state: 'ready', screens: screens.slice(1, 2) }), onAsk });
    expect(line().textContent).toContain(en['chat.nextStage.hint']);
    expect(screen.queryByTestId('next-stage-finish')).toBeNull();
  });

  // First-time user, 2026-12-30: "still missing: the bell" stood there long after a later turn had put the bell in.
  it('does not claim what the game may have by now', () => {
    const shop = { name: 'Shop', target: 'concept/shop.png', check: 'compared' as const, faults: 0, lacks: 'the bell', gap: 1 };
    renderLine({ view: at({ state: 'ready', screens: [{ ...shop, lacksOld: true }] }) });
    expect(line().textContent).not.toContain('the bell');
    expect(line().textContent).toContain(en['chat.nextStage.hint']);
  });

  it('stays closed while the question under the reply is the way on', () => {
    renderLine({ view: at({ state: 'ready' }), onCard: true });
    expect(line()).toHaveAttribute('aria-hidden', 'true');
  });

  // 夏令营 (r1, 2026-12-29): "everyone grows antlers", said the message. The game had none, and no check had played that evening.
  it('names what no playtest has seen, and has the AI play it on a click', async () => {
    const onAsk = vi.fn(async () => {}), unseen = ['The ritual', 'First snow', 'The pier', 'The lighthouse'];
    renderLine({ view: at({ state: 'ready' }), unseen, onAsk });
    expect(line().textContent).toContain('The AI has not shown these in a playtest yet: The ritual, First snow, The pier and 1 more.');
    expect(start()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: en['chat.nextStage.makeSeen'] }));
    await waitFor(() => expect(onAsk.mock.calls).toEqual([[en['chat.nextStage.askUnseen'].replace('{stage}', '3').replace('{list}', unseen.join(', '))]]));
    cleanup();
    // Beside what a screen lacks it is one more sentence, and one message asks for both.
    renderLine({ view: at({ state: 'ready', screens: [{ name: 'Shop', target: 'concept/shop.png', check: 'compared', faults: 0, lacks: 'the sign.', gap: 1 }] }), unseen: ['The ritual'], onAsk });
    expect(line().textContent).toContain('Beside your picture, Shop still lacks: the sign. The AI has not shown these in a playtest yet: The ritual.');
    fireEvent.click(screen.getByRole('button', { name: en['chat.nextStage.makeLacks'] }));
    await waitFor(() => expect(onAsk).toHaveBeenCalledTimes(2));
    expect(onAsk.mock.lastCall![0 as never]).toContain('the plan lists under “Still missing”');
    expect(onAsk.mock.lastCall![0 as never]).toContain('The ritual');
  });

  it('says what is missing at the end of the last stage too, with nothing to go on to', () => {
    const last = (state: GameStageView['state']) => { const view = planView(); return { ...view, currentStageId: 's4', stages: view.stages.map((item) => ({ ...item, state: item.id === 's4' ? state : 'done' as const })) }; };
    const done = 'Stage 4 of 4: The ending\n\nThe sun comes up.\nStage complete.';
    renderLine({ view: last('ready'), unseen: ['The sunrise'], latestReply: done, onAsk: vi.fn(async () => {}) });
    expect(line()).toHaveAttribute('aria-hidden', 'false');
    expect(line().textContent).toContain('The AI has not shown these in a playtest yet: The sunrise.');
    expect(screen.queryByTestId('next-stage-start')).toBeNull();
    for (const [view, props] of [[last('ready'), {}], [last('done'), { unseen: ['The sunrise'] }], [last('ready'), { unseen: ['The sunrise'], latestReply: 'The sky is redder now.' }]] as const) {
      cleanup();
      renderLine({ view, latestReply: done, onAsk: vi.fn(async () => {}), ...props });
      expect(line()).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('asks only which screen has to be compared again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-comparison',
      firstScreen: { status: 'stale', screen: 'prepare', changed: ['inventory'] } } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} view={at({ missing: ['comparison'] })} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    expect(line().textContent).toContain('has not compared the first screen with the picture you chose yet');
    await screen.findByText(/^The first screen \(prepare\) was compared before/);
    expect(start()).toBeDisabled();
  });

  it.each([
    ['once every stage is finished', planView({ currentStageId: null, stages: planView().stages.map((item) => ({ ...item, state: 'done' as const })) })],
    ['while the stage is only partly built', at({ state: 'doing' })],
    ['while the plan asks the user something', at({ state: 'ready' }, { file: planFile({ status: 'changed' }) })],
  ])('stays closed %s', (_name, view) => {
    renderLine({ view });
    expect(line()).toHaveAttribute('aria-hidden', 'true');
  });
});
