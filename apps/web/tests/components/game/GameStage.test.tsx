// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameStage, gameStageContent } from '../../../src/components/game/GameStage';
import { previewUrl } from '../../../src/components/game/GameRun';
import { I18nProvider } from '../../../src/i18n';

function liveFrame(engine?: Parameters<typeof gameStageContent>[0]['engine']) {
  const content = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine });
  render(<I18nProvider initial="en"><GameStage content={content} /></I18nProvider>);
  return screen.getByTestId('panel-game-frame');
}

afterEach(cleanup);

describe('live game frame', () => {
  it('refuses the application origin even when the workbench runs on loopback', () => {
    expect(previewUrl(window.location.origin + '/api/projects/fixture/raw/game.html')).toBeNull();
    expect(liveFrame('phaser').getAttribute('allow')).toContain("camera 'none'");
  });
  it('lets the game use its own fullscreen button', () => {
    expect(liveFrame('phaser').getAttribute('allow')).toMatch(/^fullscreen; gamepad;/);
  });
  it.each(['phaser', 'threejs'] as const)('never shows page scrollbars for the canvas engine %s', (engine) => {
    expect(liveFrame(engine).getAttribute('scrolling')).toBe('no');
  });

  it.each(['web-generic', undefined] as const)('lets a page-based game (%s) scroll to reach its content', (engine) => {
    expect(liveFrame(engine).hasAttribute('scrolling')).toBe(false);
  });

  it('reloads the same game in place when its reload key changes', () => {
    const content = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine: 'phaser' });
    const view = render(<I18nProvider initial="en"><GameStage content={content} reloadKey={0} /></I18nProvider>);
    const first = screen.getByTestId('panel-game-frame');
    view.rerender(<I18nProvider initial="en"><GameStage content={content} reloadKey={1} /></I18nProvider>);
    expect(screen.getAllByTestId('panel-game-frame')).toHaveLength(1);
    expect(screen.getByTestId('panel-game-frame')).not.toBe(first);
  });
});

// Seen 2026-11-18: for the ~10 s a Phaser game takes to start, the toolbar said
// 「正在启动…」 while the stage still said 「还没有运行。点「运行」」 with a Run button.
describe('empty stage while the game starts', () => {
  it('says the game is starting and offers no second Run button', () => {
    const content = gameStageContent({ running: false, liveUrl: null, shot: null });
    render(<I18nProvider initial="zh-CN"><GameStage content={content} onRun={() => {}} startingLabel="正在启动…" /></I18nProvider>);
    const stage = screen.getByTestId('panel-game-stage');
    expect(stage.textContent).toContain('正在启动…');
    expect(stage.textContent).not.toContain('还没有运行');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the Run button when nothing is starting', () => {
    const content = gameStageContent({ running: false, liveUrl: null, shot: null });
    render(<I18nProvider initial="zh-CN"><GameStage content={content} onRun={() => {}} /></I18nProvider>);
    expect(screen.getByTestId('panel-game-stage').textContent).toContain('还没有运行');
    expect(screen.getByRole('button')).toBeTruthy();
  });
});

// First-time user, 2026-12-30: a picture of the game looks exactly like the game, so they clicked into it and it did not move.
describe('a picture of the game', () => {
  const shot = gameStageContent({ running: false, liveUrl: null, shot: { src: '/shot.png', alt: 'shot' } });
  const stage = (props: Partial<Parameters<typeof GameStage>[0]>) => <I18nProvider initial="zh-CN"><GameStage content={shot} onRun={() => {}} {...props} /></I18nProvider>;

  it('says that the game is starting, and offers to run it when nothing is', () => {
    const view = render(stage({ startingLabel: '正在启动…' }));
    expect(screen.getByTestId('panel-game-stage').textContent).toBe('正在启动…');
    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(stage({}));
    expect(screen.getByRole('button').textContent).toBe('运行');
  });
});

// 2026-12-31: the picture of the game went away as soon as its page was there, and for up to ten seconds they looked at a dark field.
describe('a game that is still loading', () => {
  afterEach(() => vi.useRealTimers());
  const live = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: { src: '/shot.png', alt: 'shot' } });
  const show = (props: Partial<Parameters<typeof GameStage>[0]> = {}) => {
    vi.useFakeTimers();
    return render(<I18nProvider initial="en"><GameStage content={live} loadingShot="/shot.png" {...props} /></I18nProvider>);
  };
  const loading = () => screen.queryByTestId('panel-game-loading');
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const says = (openpixo: string) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: { openpixo }, source: (screen.getByTestId('panel-game-frame') as HTMLIFrameElement).contentWindow })); });

  it('keeps its last picture and says that it starts, until there is something to see', () => {
    show();
    expect(loading()?.textContent).toBe('Starting…');
    expect(loading()?.querySelector('img')?.getAttribute('src')).toBe('/shot.png');
    says('loads'); fireEvent.load(screen.getByTestId('panel-game-frame'));
    wait(8000);
    expect(loading()).toBeTruthy();
    says('shows');
    expect(loading()).toBeNull();
  });

  it('says it without a picture too', () => {
    show({ loadingShot: undefined });
    expect(loading()?.textContent).toBe('Starting…');
    expect(loading()?.querySelector('img')).toBeNull();
  });

  it('never stands before a game whose page says nothing, that an error stopped, or that shows nothing for long', () => {
    show();
    fireEvent.load(screen.getByTestId('panel-game-frame')); wait(1000);
    expect(loading()).toBeNull();
    cleanup(); show();
    says('loads'); says('stopped');
    expect(loading()).toBeNull();
    cleanup(); show();
    says('loads'); wait(31_000);
    expect(loading()).toBeNull();
  });

  it('comes back when the game is loaded anew, and not when its page loads itself again', () => {
    const view = show({ reloadKey: 0 });
    says('loads'); says('shows'); says('loads');
    expect(loading()).toBeNull();
    view.rerender(<I18nProvider initial="en"><GameStage content={live} loadingShot="/shot.png" reloadKey={1} /></I18nProvider>);
    expect(loading()).toBeTruthy();
  });
});

// First-time user, 2026-12-30: "press Run and your game opens here" opened the empty starter, a green square.
describe('stage while the plan is still being made', () => {
  it('says that the game comes later instead of offering to run the empty starter', () => {
    render(<I18nProvider initial="zh-CN"><GameStage content={gameStageContent({ running: false, liveUrl: null, shot: null })} onRun={() => {}} notYet="planning" /></I18nProvider>);
    expect(screen.getByTestId('panel-game-stage').textContent).toContain('你批准计划以后，AI 才开始做');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is the plan that waits, also over a picture of the starter, but not over a game that runs or a picture they asked for', () => {
    const shown = (state: Parameters<typeof gameStageContent>[0], props: Partial<Parameters<typeof GameStage>[0]> = {}) => {
      cleanup();
      render(<I18nProvider initial="en"><GameStage content={gameStageContent(state)} notYet="planning" plan={<p>The plan</p>} {...props} /></I18nProvider>);
      return screen.queryByText('The plan') !== null;
    };
    const idle = { running: false, liveUrl: null, shot: null };
    expect(shown(idle)).toBe(true);
    expect(shown({ ...idle, shot: { src: '/shot.png', alt: 'shot' } })).toBe(true);
    expect(shown({ ...idle, shot: { src: '/shot.png', alt: 'shot', asked: true } })).toBe(false);
    expect(shown({ ...idle, running: true, liveUrl: 'http://127.0.0.1:5173/' })).toBe(false);
    expect(shown(idle, { startingLabel: 'Starting…' })).toBe(false);
    expect(shown(idle, { notYet: undefined })).toBe(false);
  });

  it.each([['building-notifies', true], ['building', false]] as const)('says how long the first build takes, and promises a notice only when one will come (%s)', (notYet, promised) => {
    const empty = gameStageContent({ running: false, liveUrl: null, shot: null });
    const view = render(<I18nProvider initial="zh-CN"><GameStage content={empty} onRun={() => {}} notYet={notYet} /></I18nProvider>);
    const stage = screen.getByTestId('panel-game-stage');
    expect(stage.textContent).toContain('半小时到一个半小时');
    expect(stage.textContent!.includes('都会提醒你')).toBe(promised);
    expect(screen.queryByRole('button')).toBeNull();
    // The first picture of the game takes its place, and says that this is not the finished game.
    const shot = gameStageContent({ running: false, liveUrl: null, shot: { src: '/shot.png', alt: 'shot' } });
    view.rerender(<I18nProvider initial="zh-CN"><GameStage content={shot} onRun={() => {}} notYet={notYet} /></I18nProvider>);
    expect(screen.getByTestId('panel-game-shot')).toBeTruthy();
    expect(stage.textContent).not.toContain('你的游戏会出现在这里');
    expect(screen.getByRole('note').textContent).toContain('还没做完');
  });

  // They were sent away, and two minutes later the work stood still over the question which pictures to make (2026-12-30).
  it('asks the user to stay while a question is about to come, and says so when the AI waits for the answer', () => {
    const empty = gameStageContent({ running: false, liveUrl: null, shot: null });
    const at = (notYet: 'building-asks-soon' | 'asks') => <I18nProvider initial="zh-CN"><GameStage content={empty} onRun={() => {}} notYet={notYet} lookSrc="/look.png" /></I18nProvider>;
    const view = render(at('building-asks-soon'));
    const stage = screen.getByTestId('panel-game-stage');
    expect(stage.textContent).toContain('先别走远');
    expect(stage.textContent).not.toContain('先去做别的');
    view.rerender(at('asks'));
    expect(stage.textContent).toContain('你回答以后它才会接着做');
    expect(stage.textContent).not.toMatch(/AI 正在做|先别走远/u);
    expect(screen.queryByRole('button')).toBeNull();
  });

  // Half an hour to an hour and a half in front of an empty panel, while the picture they had approved lay in the project (2026-12-30).
  it('shows the approved picture during the first build, says what it is, and falls back to the words', () => {
    const empty = gameStageContent({ running: false, liveUrl: null, shot: null });
    const stage = (props: Partial<Parameters<typeof GameStage>[0]>) => <I18nProvider initial="zh-CN"><GameStage content={empty} onRun={() => {}} notYet="building" lookSrc="/look.png" {...props} /></I18nProvider>;
    const view = render(stage({}));
    expect(screen.getByTestId('panel-game-look').getAttribute('src')).toBe('/look.png');
    expect(screen.getByTestId('panel-game-stage').textContent).toMatch(/这是你选的画面.*AI 正在做/u);
    // Not while the plan is still talked about, and not once there is a picture of the game itself.
    const shot = gameStageContent({ running: false, liveUrl: null, shot: { src: '/shot.png', alt: 'shot' } });
    for (const props of [{ notYet: 'planning' }, { notYet: undefined }, { content: shot }] as Partial<Parameters<typeof GameStage>[0]>[]) {
      view.rerender(stage(props));
      expect(screen.queryByTestId('panel-game-look')).toBeNull();
    }
    view.rerender(stage({}));
    fireEvent.error(screen.getByTestId('panel-game-look'));
    expect(screen.queryByTestId('panel-game-look')).toBeNull();
    expect(screen.getByTestId('panel-game-stage').textContent).toContain('你的游戏会出现在这里');
  });

  // They pressed Run during the build. While packages were installed the panel went white, and then a green square on black
  // stood there for ten minutes: the starter, which nobody had said was not their game (first-time user, 2026-12-30).
  it('keeps the approved picture while the game installs, starts, and is still the empty starter', () => {
    const empty = gameStageContent({ running: false, liveUrl: null, shot: null });
    const starter = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine: 'phaser', starterOnly: true });
    const stage = (props: Partial<Parameters<typeof GameStage>[0]>) => <I18nProvider initial="zh-CN"><GameStage content={empty} onRun={() => {}} notYet="building" lookSrc="/look.png" {...props} /></I18nProvider>;
    const view = render(stage({ startingLabel: '正在安装…' }));
    expect(screen.getByTestId('panel-game-look')).toBeTruthy();
    expect(screen.getByTestId('panel-game-stage').textContent).toBe('正在安装…');
    view.rerender(stage({ content: starter }));
    expect(screen.getByTestId('panel-game-look')).toBeTruthy();
    expect(screen.queryByTestId('panel-game-frame')).toBeNull();
    expect(screen.getByTestId('panel-game-stage').textContent).toMatch(/这是你选的画面.*自动换成你的游戏/u);
    // Without a picture the words stand alone, never the green square.
    view.rerender(stage({ content: starter, lookSrc: undefined }));
    expect(screen.queryByTestId('panel-game-frame')).toBeNull();
    expect(screen.getByTestId('panel-game-stage').textContent).toMatch(/你的游戏会出现在这里.*自动换成你的游戏/u);
    view.rerender(stage({ content: gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine: 'phaser' }) }));
    expect(screen.getByTestId('panel-game-frame')).toBeTruthy();
    expect(screen.queryByTestId('panel-game-look')).toBeNull();
  });

  it('takes the AI\'s own picture of the starter for no picture of the game, but shows one the user asked for', () => {
    const shot = (asked: boolean) => gameStageContent({ running: false, liveUrl: null, starterOnly: true, shot: { src: '/shot.png', alt: 'shot', asked } });
    expect(shot(false).kind).toBe('empty');
    expect(shot(true).kind).toBe('shot');
  });

  // The first build of 2026-12-30 took about 40 minutes. The game ran from about minute 20, and only the word Run above the panel hinted at it.
  it('says that a half finished game can be tried once the AI\'s own check passed', () => {
    const shot = gameStageContent({ running: false, liveUrl: null, shot: { src: '/shot.png', alt: 'shot' } });
    const stage = (props: Partial<Parameters<typeof GameStage>[0]>) => <I18nProvider initial="zh-CN"><GameStage content={shot} onRun={() => {}} notYet="building" {...props} /></I18nProvider>;
    const view = render(stage({ playable: true }));
    expect(screen.getByRole('note').textContent).toContain('已经可以试玩');
    expect(screen.getByRole('button').textContent).toContain('运行');
    // A picture from a check that failed, or from none, promises nothing.
    view.rerender(stage({ playable: false }));
    expect(screen.getByRole('note').textContent).toMatch(/还没做完.*可能缺东西或出错/u);
    // Not where nothing can run, not while it starts, not once the AI has stopped, and not once the stage is done.
    for (const props of [{ playable: true, onRun: undefined }, { playable: false, notYet: 'asks' }, { playable: true, startingLabel: '正在启动' }, { playable: true, notYet: undefined }]) {
      view.rerender(stage(props as Partial<Parameters<typeof GameStage>[0]>));
      expect(screen.queryByRole('note')).toBeNull();
    }
  });

  // First-time user, 2026-12-30: "from 17:53 the right side shows a game that looks finished". A pan grew over the whole screen, and the fox was a black box.
  it('says above a running game that the AI is still building it', () => {
    const content = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine: 'phaser' });
    const stage = (notYet?: 'building-notifies' | 'asks') => <I18nProvider initial="zh-CN"><GameStage content={content} notYet={notYet} /></I18nProvider>;
    const view = render(stage('building-notifies'));
    const note = screen.getByRole('note'), frame = screen.getByTestId('panel-game-frame');
    expect(note.textContent).toMatch(/还没做完.*可能缺东西或出错/u);
    expect(screen.getByTestId('panel-game-stage').contains(note)).toBe(false); // it covers nothing of the game
    for (const later of ['asks', undefined] as const) {
      view.rerender(stage(later));
      expect(screen.queryByRole('note')).toBeNull();
      expect(screen.getByTestId('panel-game-frame')).toBe(frame); // and its coming and going doesn't load the game again
    }
  });

  it('names a starter that runs anyway for what it is', () => {
    const content = gameStageContent({ running: true, liveUrl: 'http://127.0.0.1:5173/', shot: null, engine: 'phaser' });
    const view = render(<I18nProvider initial="en"><GameStage content={content} notYet="planning" /></I18nProvider>);
    expect(screen.getByRole('note').textContent).toContain('not your game yet');
    view.rerender(<I18nProvider initial="en"><GameStage content={content} /></I18nProvider>);
    expect(screen.queryByRole('note')).toBeNull();
  });
});
