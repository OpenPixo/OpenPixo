// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GAME_HUD_STYLES, gameHudEvidence, type GameHudApplyRequest, type GameHudApplyResponse, type GameHudInstalled, type GameHudPart, type GameHudPresetsResponse, type GameHudPreviewRequest, type GamePlaytestReport } from '@openpixo/contracts';

import { subscribeProjectComposerPrefill, takeProjectComposerPrefill } from '../../../src/state/composer-prefill';
import { callsTo, gameToolbar, renderGameView, routeFetch, type GameViewProps } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', async (original) => ({ ...await original<object>(), listGameTuning: vi.fn(async () => ({ parameters: [] })) }));

const text = (en: string, zh: string) => ({ en, zh });
const preset = (id: string, part: GameHudPart, scenario: string, name: ReturnType<typeof text>): GameHudPresetsResponse['presets'][number] => ({ id, part, scenario, name, engines: ['phaser'], style: {}, needs: ['accepted-hit-event', 'restart'],
  intent: text(`${name.en} in short.`, `${name.zh}的样子。`), tradeoff: text(`${name.en} is easy to read.`, `${name.zh}看得清。`), warning: text(`${name.en} can cover the enemy.`, `${name.zh}会挡住敌人。`) });
const presets = [preset('duel', 'damage-numbers', 'duel', text('Duel', '单挑')), preset('crowd', 'damage-numbers', 'flurry', text('Crowd', '混战')), preset('trail', 'health-bar', 'boss', text('Trail', '拖尾')), preset('hearts', 'hearts', 'hearts', text('Hearts', '爱心'))];
const scenarios = [{ id: 'duel', name: text('One hit', '单次命中') }, { id: 'flurry', name: text('Rapid hits', '连续命中') }, { id: 'boss', name: text('A boss', '首领') }, { id: 'hearts', name: text('Five hearts', '五颗心') }];
const PAGE = '<!doctype html><title>fight</title><script>parent.leaked = true</script>';
const duel: GameHudInstalled = { part: 'damage-numbers', preset: 'duel', faults: [], used: false, style: { file: 'public/hud/damage-numbers.json', state: 'current' }, code: { file: 'src/pixo-labels.ts', state: 'current' } };
const undo = { id: 'u1', preset: 'duel', atMs: Date.now(), files: [duel.code.file, duel.style.file] };

/** As the daemon keeps the newest playtest. */
const stored = (report: Partial<GamePlaytestReport>, changedSince = false): GameHudPresetsResponse['playtest'] => ({ atMs: Date.now(), changedSince, evidence: gameHudEvidence(report) });

let hud: GameHudPresetsResponse, asked: { previews: GameHudPreviewRequest[]; applies: GameHudApplyRequest[]; undos: unknown[] }, played: Partial<GamePlaytestReport>;
let refuse: 'preview' | 'apply' | 'undo' | null;
/** As the daemon answers: settings that somebody edited stay, unless they are to be replaced. */
function apply({ preset: id, dryRun = false, replaceStyle = false }: GameHudApplyRequest): GameHudApplyResponse {
  const { part } = presets.find(one => one.id === id)!, mine = hud.installed.find(one => one.part === part);
  const style = !mine ? 'added' : mine.style.state === 'edited' && !replaceStyle ? 'kept' : mine.preset === id && mine.style.state === 'current' ? 'unchanged' : 'updated';
  const answer: GameHudApplyResponse = { preset: id, part, version: 1, dryRun, used: mine?.used ?? false, undo: null, needs: ['accepted-hit-event', 'restart'], steps: ['Load the settings.'], example: 'phaserLabels(this)',
    files: [{ file: duel.code.file, role: 'code', change: mine ? 'unchanged' : 'added', diff: mine ? '' : '+export const code = 1;' }, { file: duel.style.file, role: 'style', change: style, diff: ['kept', 'unchanged'].includes(style) ? '' : `+  "preset": "${id}"` }] };
  if (!dryRun) hud = { ...hud, undo, installed: [{ ...duel, preset: id, used: answer.used }] };
  return answer;
}
beforeEach(() => {
  hud = { engine: 'phaser', version: 1, presets, scenarios, installed: [], limits: GAME_HUD_STYLES, undo: null, playtest: null };
  asked = { previews: [], applies: [], undos: [] }; played = {}; refuse = null;
  vi.stubGlobal('fetch', routeFetch((url, method, init) => {
    const what = /\/game\/hud\/(\w+)$/.exec(url)?.[1], body = () => JSON.parse(String(init?.body));
    if (url.endsWith('/game/playtest')) {
      const playtest: GamePlaytestReport = { completed: true, durationMs: 6000, inputSupported: true, frames: [], console: [], pageErrors: [], fps: null, ...played };
      hud = { ...hud, playtest: stored(playtest) };
      return Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest });
    }
    if (!what || method !== (what === 'presets' ? 'GET' : 'POST')) return undefined;
    if (what === refuse) return Response.json({ error: { code: 'CONFLICT', message: 'raw daemon words' } }, { status: 409 });
    if (what === 'presets') return Response.json(hud);
    if (what === 'preview') { asked.previews.push(body()); return Response.json({ page: PAGE }); }
    if (what === 'apply') { asked.applies.push(body()); return Response.json(apply(body())); }
    asked.undos.push(body()); hud = { ...hud, installed: [], undo: null };
    return Response.json({ preset: 'duel', files: [{ file: duel.code.file, change: 'removed' }, { file: duel.style.file, change: 'kept' }] });
  }));
});
afterEach(() => { cleanup(); takeProjectComposerPrefill('game'); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const press = (inside: HTMLElement, name: string | RegExp) => act(async () => { fireEvent.click(within(inside).getByRole('button', { name })); });
async function openRow(props: Partial<GameViewProps> = {}, locale: 'en' | 'zh-CN' = 'en') {
  renderGameView(props, locale);
  const row = await screen.findByTestId('game-hud');
  fireEvent.click(within(row).getAllByRole('button')[0]!);
  return row;
}
const treatment = (id: string) => screen.getByTestId(`game-hud-${id}`);

it('shows nothing for an engine without treatments', async () => {
  hud = { ...hud, engine: 'unity', presets: [] };
  renderGameView();
  await waitFor(() => expect(callsTo(vi.mocked(fetch), '/hud/presets')).toHaveLength(1));
  expect(screen.queryByTestId('game-hud')).toBeNull();
});

it('asks for nothing while the game is still planned or built for the first time', async () => {
  const { rerenderGame } = renderGameView({ notYet: 'building' });
  await waitFor(() => expect(callsTo(vi.mocked(fetch), '/game/maps')).toHaveLength(1));
  expect(callsTo(vi.mocked(fetch), '/hud/presets')).toHaveLength(0);
  rerenderGame({ notYet: undefined });
  expect(await screen.findByTestId('game-hud')).toBeTruthy();
});

it.each([['en', 'Good: Duel is easy to read.', 'Watch out: Duel can cover the enemy.', 'In your game', 'Edited', 'See it', 'Nothing added yet'],
  ['zh-CN', '好处：单挑看得清。', '留意：单挑会挡住敌人。', '已在游戏里', '改过', '看效果', '还没添加']] as const)('says what each treatment is good at, when it fails and which one is in the game (%s)', async (locale, good, risk, yours, edited, look, none) => {
  const row = await openRow({}, locale);
  expect(row.textContent).toContain(none);
  expect(within(row).getAllByRole('button', { name: new RegExp(`^${look}`, 'u') })).toHaveLength(presets.length);
  for (const one of presets) expect(treatment(one.id).textContent).toContain(one.intent[locale === 'en' ? 'en' : 'zh']);
  expect(treatment('duel').textContent).toContain(good);
  expect(treatment('duel').textContent).toContain(risk);
  expect(row.textContent).not.toContain(yours);
  cleanup();

  hud = { ...hud, installed: [{ ...duel, style: { ...duel.style, state: 'edited' } }] };
  await openRow({}, locale);
  expect(within(treatment('duel')).getByText(yours)).toBeTruthy();
  expect(within(treatment('duel')).getByText(edited)).toBeTruthy();
  expect(treatment('crowd').textContent).not.toContain(yours);
});

it('names the settings that the game cannot use, without the daemon\'s English', async () => {
  hud = { ...hud, installed: [{ ...duel, style: { ...duel.style, state: 'edited' }, faults: ['mergeMs must be a number from 0 to 1000.', 'popScale must be a number from 1 to 3.'] }] };
  const row = await openRow({}, 'zh-CN');
  expect(row.textContent).toContain('public/hud/damage-numbers.json 里有游戏用不了的设置：mergeMs、popScale。');
  expect(row.textContent).not.toContain('must be');
});

it('plays a fight only when somebody opens it, in a frame that only runs scripts', async () => {
  const row = await openRow();
  expect(asked.previews).toHaveLength(0);
  const look = within(treatment('duel')).getByRole('button', { name: 'See it Duel' });
  await act(async () => { fireEvent.click(look); });
  expect(asked.previews).toEqual([{ presets: ['duel'], scenario: 'duel', language: 'en' }]);
  const frame = await within(treatment('duel')).findByTitle<HTMLIFrameElement>('Made-up fight: Duel');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame.getAttribute('srcdoc')).toBe(PAGE);
  expect(treatment('duel').textContent).toContain('A made-up fight, not your game.');

  await act(async () => { fireEvent.change(within(row).getByLabelText('Compare with'), { target: { value: 'crowd' } }); });
  await act(async () => { fireEvent.change(within(row).getByLabelText('Fight'), { target: { value: 'flurry' } }); });
  expect(asked.previews.at(-1)).toEqual({ presets: ['duel', 'crowd'], scenario: 'flurry', language: 'en' });
  expect(within(row).getByTitle('Made-up fight: Duel, Crowd')).toBeTruthy();
  // The fight with a handful of hearts is for hearts.
  expect(within(row).queryByRole('option', { name: 'Five hearts' })).toBeNull();

  // One fight at a time, and none behind a closed row.
  await press(treatment('trail'), /^See it/);
  expect(row.querySelectorAll('iframe')).toHaveLength(1);
  fireEvent.click(within(row).getAllByRole('button')[0]!);
  expect(row.querySelectorAll('iframe')).toHaveLength(0);
});

it('puts what is in the game beside the other treatment', async () => {
  hud = { ...hud, installed: [duel] };
  await openRow({}, 'zh-CN');
  await press(treatment('crowd'), /^看效果/);
  expect(asked.previews).toEqual([{ presets: ['current', 'crowd'], scenario: 'flurry', language: 'zh' }]);
  // Beside itself it would show the same twice.
  await press(treatment('duel'), /^看效果/);
  expect(asked.previews.at(-1)?.presets).toEqual(['duel']);
  expect(within(treatment('duel')).queryByRole('option', { name: '游戏里现在的' })).toBeNull();
});

it('says in the creator\'s language that a fight did not open, and tries again', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  refuse = 'preview';
  const row = await openRow({}, 'zh-CN');
  await press(treatment('duel'), /^看效果/);
  expect((await within(row).findByRole('alert')).textContent).toBe('示例战斗没能打开。');
  expect(row.textContent).not.toContain('raw daemon words');
  expect(warned).toHaveBeenCalledWith('HUD treatment:', 'raw daemon words');
  refuse = null;
  await press(treatment('duel'), '重试');
  expect(await within(row).findByTitle('示例战斗：单挑')).toBeTruthy();
});

it('shows what would change, changes nothing before the yes, and then says that the game still has to be connected', async () => {
  const onRefreshFiles = vi.fn(async () => {}), row = await openRow({ onRefreshFiles });
  await press(treatment('duel'), /^Use this/);
  expect(asked.applies).toEqual([{ preset: 'duel', dryRun: true }]);
  const files = within(treatment('duel')).getAllByRole('listitem').map(one => one.textContent);
  expect(files).toEqual(['src/pixo-labels.ts new', 'public/hud/damage-numbers.json new']);
  expect(within(treatment('duel')).getByText('+export const code = 1;').closest('details')?.open).toBe(false);

  await press(treatment('duel'), 'Keep what I have');
  expect(asked.applies).toHaveLength(1);
  expect(document.activeElement).toBe(within(treatment('duel')).getByRole('button', { name: /^Use this/ }));

  await press(treatment('duel'), /^Use this/);
  await press(treatment('duel'), 'Put it in the game');
  expect(asked.applies.slice(-2)).toEqual([{ preset: 'duel', dryRun: true }, { preset: 'duel' }]);
  const done = await screen.findByTestId('game-hud-applied');
  expect(document.activeElement).toBe(done);
  expect(done.textContent).toContain('but it does not use them yet');
  expect(within(done).getByText('Clear everything when a new round starts.')).toBeTruthy();
  expect(onRefreshFiles).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(row.textContent).toContain('Not connected yet'));

  // The message waits in the message box. Nothing is sent from here.
  const queued = vi.fn(), stop = subscribeProjectComposerPrefill('game', queued);
  await press(done, 'Ask the AI to connect it');
  stop();
  expect(queued).toHaveBeenCalledTimes(1);
  const text = takeProjectComposerPrefill('game')?.text;
  expect(text).toContain('“Duel”');
  expect(text).toContain('src/pixo-labels.ts, public/hud/damage-numbers.json');
  expect(text).toContain('- Report every hit that counts once');

  await press(done, 'Close');
  expect(document.activeElement).toBe(within(treatment('duel')).getByRole('button', { name: /^See it/ }));
  expect(within(treatment('duel')).getByRole('button', { name: 'Ask the AI to connect it' })).toBeTruthy();
});

it('replaces edited settings only after the creator chose that', async () => {
  hud = { ...hud, installed: [{ ...duel, used: true, style: { ...duel.style, state: 'edited' } }] };
  await openRow({}, 'zh-CN');
  await press(treatment('crowd'), /^用这个/);
  const use = treatment('crowd');
  expect(within(use).getByRole('group', { name: 'public/hud/damage-numbers.json 被改过，用哪一份设置？' })).toBeTruthy();
  expect(within(use).getByRole<HTMLInputElement>('radio', { name: '保留改过的' }).checked).toBe(true);
  expect(use.textContent).toContain('没有要改的。');
  expect(within(use).getByRole<HTMLButtonElement>('button', { name: '放进游戏' }).disabled).toBe(true);

  await act(async () => { fireEvent.click(within(use).getByRole('radio', { name: '换成“混战”的' })); });
  expect(asked.applies).toEqual([{ preset: 'crowd', dryRun: true }, { preset: 'crowd', dryRun: true, replaceStyle: true }]);
  await press(use, '放进游戏');
  expect(asked.applies.at(-1)).toEqual({ preset: 'crowd', replaceStyle: true });
  expect((await screen.findByTestId('game-hud-applied')).textContent).toContain('游戏代码也在用');
});

it('takes the last one back and says what became of each file', async () => {
  hud = { ...hud, installed: [duel], undo };
  const onRefreshFiles = vi.fn(async () => {}), row = await openRow({ onRefreshFiles }, 'zh-CN');
  expect(row.textContent).toContain('上次放进游戏的是“单挑”');
  await press(row, '撤回');
  const back = await screen.findByTestId('game-hud-taken-back');
  expect(document.activeElement).toBe(back);
  expect(back.textContent).toContain('“单挑”已撤回：');
  expect(within(back).getAllByRole('listitem').map(one => one.textContent)).toEqual(['src/pixo-labels.ts 已删除', 'public/hud/damage-numbers.json 后来改过，保留']);
  // Only what the creator was looking at.
  expect(asked.undos).toEqual([{ id: 'u1' }]);
  expect(onRefreshFiles).toHaveBeenCalledTimes(1);
  expect(within(row).queryByRole('button', { name: '撤回' })).toBeNull();
});

it('warns before it takes files away that the game already uses', async () => {
  hud = { ...hud, installed: [{ ...duel, used: true }], undo };
  const row = await openRow();
  await press(row, 'Take it back');
  expect(asked.undos).toEqual([]);
  expect(within(row).getByRole('alert').textContent).toContain('the game may not start');
  await press(row, 'Keep what I have');
  expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Take it back' }));
  await press(row, 'Take it back');
  await press(row, 'Take it back anyway');
  expect(asked.undos).toHaveLength(1);
});

it('looks again when something else was put into the game in the meantime', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  hud = { ...hud, installed: [duel], undo };
  const row = await openRow({}, 'zh-CN');
  hud = { ...hud, undo: { ...undo, id: 'u2', preset: 'crowd' } }; refuse = 'undo';
  await press(row, '撤回');
  expect(within(row).getByRole('alert').textContent).toBe('没能撤回。');
  await waitFor(() => expect(row.textContent).toContain('上次放进游戏的是“混战”'));
});

it('lets a viewer look, and nothing else', async () => {
  hud = { ...hud, installed: [duel], undo };
  const row = await openRow({ viewerOnly: true });
  expect(within(row).getAllByRole('button', { name: /^See it/ })).toHaveLength(presets.length);
  for (const name of [/^Use this/, 'Take it back', 'Ask the AI to connect it']) expect(within(row).queryByRole('button', { name })).toBeNull();
});

const seen: NonNullable<GamePlaytestReport['watch']> = { looks: 90, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] };
const states = [{ atMs: 0, state: { hp: 100 } }, { atMs: 1200, state: { hp: 93 } }];
const frames = [{ ref: 'frame', width: 1280, height: 720, atMs: 1000 }];
async function play(report: Partial<GamePlaytestReport>, locale: 'en' | 'zh-CN') {
  played = report;
  const row = await openRow({}, locale);
  fireEvent.click(gameToolbar().getByRole('button', { name: locale === 'en' ? 'Playtest' : '试玩' }));
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: accessible => accessible.startsWith(locale === 'en' ? 'Observe' : '只观察') })); });
  return { row, evidence: within(row).getByTestId('game-hud-evidence') };
}
const groups = (evidence: HTMLElement) => within(evidence).getAllByRole('heading', { level: 5 }).map(one => one.textContent);

it('says when the numbers are not what was lost, and leads to the playtest and its films', async () => {
  const { row, evidence } = await play({ frames, states, bursts: [{ name: 'hit', atMs: 1000, durationMs: 600, pictures: 12, image: { ref: 'film-1', width: 640, height: 360 } }], watch: { ...seen, numbers: [{ field: 'hp', times: 4, wrong: 3, shown: 12, took: 7, atMs: 1200 }], told: { times: 4, fits: 1 } } } as never, 'zh-CN');
  expect(row.dataset.status).toBe('failed');
  expect(evidence.dataset.outcome).toBe('mismatch');
  expect(groups(evidence)).toEqual(['看到了', '可能有问题']);
  expect(evidence.textContent).toContain('hp：100 → 93（第 1.2 秒）');
  expect(evidence.textContent).toContain('4 个数字里有 3 个和 hp 掉的不一样。第 1.2 秒显示 12，实际掉了 7。');
  expect(within(evidence).getByRole('link', { name: '“hit”的近景（12 张）' }).getAttribute('href')).toBe('/api/projects/game/game/verify/film-1');
  const result = within(screen.getByTestId('game-playtest-summary')).getAllByRole('button')[0]!;
  fireEvent.click(result);
  expect(result.getAttribute('aria-expanded')).toBe('false');
  await press(evidence, '打开上次试玩');
  expect(result.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(result);
});

it('says that the numbers match only when some were seen', async () => {
  const { row, evidence } = await play({ frames, states: [{ atMs: 1500, state: { hud: 'active 1/24 peak 3 dropped 2 moved 0 lost 7 healed 0' } }], watch: { ...seen, told: { times: 5, fits: 5 } } } as never, 'en');
  expect(row.dataset.status).toBe('passed');
  expect(row.textContent).toContain('Numbers match');
  expect(groups(evidence)).toEqual(['Seen', 'May be wrong', 'Not seen']);
  expect(evidence.textContent).toContain('The numbers add up to 7 lost and 0 healed. At most 3 at once.');
  expect(evidence.textContent).toContain('left early because there were too many: 2');
  expect(evidence.textContent).toContain('No hit was filmed close up.');
  expect(evidence.textContent).not.toContain('active 1/24');
});

it('gives no tick for what nobody saw', async () => {
  const { row, evidence } = await play({ frames }, 'zh-CN');
  expect(row.dataset.status).toBe('skipped');
  expect(evidence.dataset.outcome).toBe('unobserved');
  expect(groups(evidence)).toEqual(['没看到']);
  expect(evidence.textContent).toContain('还不知道数字对不对。');
  // Nobody read the state in real time, so nobody knows whether the game reports its health.
  expect(evidence.textContent).toContain('这次试玩没有拿数字和血量对照。');
  expect(evidence.textContent).not.toContain('游戏没有报出血量');
  expect(evidence.textContent).not.toMatch(/分|✓/u);
});

it('says that a game keeps its health to itself when its state was read', async () => {
  const { evidence } = await play({ frames, fast: true, states: [{ atMs: 1000, state: { score: 3 } }], watch: seen }, 'zh-CN');
  expect(evidence.dataset.outcome).toBe('unobserved');
  expect(evidence.textContent).toContain('游戏没有报出血量');
});

it('shows what the playtest of an agent saw, and that it is out of date once the game changed', async () => {
  const wrong = { frames, states, fast: true, watch: { ...seen, numbers: [{ field: 'hp', times: 4, wrong: 4, shown: 12, took: 7, atMs: 1200 }], told: { times: 4, fits: 0 } } } as never;
  hud = { ...hud, playtest: stored(wrong) };
  const { rerenderGame } = renderGameView({ agentRunning: true }, 'zh-CN');
  const row = await screen.findByTestId('game-hud');
  expect(row.dataset.status).toBe('failed');
  expect(row.textContent).toContain('数字对不上');
  fireEvent.click(within(row).getAllByRole('button')[0]!);
  // This window did not play it, so there is nothing to open here.
  expect(within(row).queryByRole('button', { name: '打开上次试玩' })).toBeNull();

  hud = { ...hud, playtest: stored(wrong, true) };
  rerenderGame({ agentRunning: false });
  await waitFor(() => expect(row.dataset.status).toBe('skipped'));
  expect(row.textContent).toContain('之后游戏又改过');
  expect(row.textContent).not.toContain('数字对不上');
  expect(within(row).getByTestId('game-hud-evidence').textContent).toContain('下面说的是改动之前的游戏');
});
