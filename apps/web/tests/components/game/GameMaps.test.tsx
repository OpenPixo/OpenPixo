// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameMapReport } from '@openpixo/contracts';

import { callsTo, renderGameView, routeFetch } from './game-view-harness';

vi.mock('../../../src/components/tuning/tuning-api', async (original) => ({ ...await original<object>(), listGameTuning: vi.fn(async () => ({ parameters: [] })) }));

const town: GameMapReport = { id: 'town', file: 'maps/town.json', name: '圣辉城', ok: false, faults: [], size: [40, 40], walkable: 217, version: 'a1', findings: [
  { level: 'problem', kind: 'hidden', what: 'exit', id: 'south', by: 'tree_7', at: [26, 33] },
  { level: 'problem', kind: 'hidden', what: 'exit', id: 'north', at: [14, 5] },
  { level: 'note', kind: 'hidden-ground', cells: 9, by: 'statue', at: [16, 15] }] };
const road: GameMapReport = { id: 'old_road', file: 'maps/old_road.json', name: '旧路', ok: true, faults: [], findings: [], trips: 12 };
const short: GameMapReport = { ...road, id: 'pass', ok: false, trips: 3, findings: [{ level: 'problem', kind: 'few-trips', found: 3, wanted: 12, at: [0, 0] }] };

const crypt: GameMapReport = { ...town, id: 'crypt', name: '墓道', findings: [
  { level: 'problem', kind: 'open-room', far: 97, of: 99, near: 89.1, walls: false, at: [36, 31] },
  { level: 'problem', kind: 'off-wall', id: 'candle_2', at: [5, 5] },
  { level: 'note', kind: 'jagged-wall', turns: 65, cells: 119, at: [70, 16] },
  { level: 'note', kind: 'empty-view', share: 69, at: [44, 44] },
  { level: 'note', kind: 'unlike', than: 'hall', what: 'height', is: 1.5, wanted: 4, at: [2, 2] }] };

let maps: GameMapReport[];
beforeEach(() => {
  vi.stubGlobal('fetch', routeFetch(url => url.endsWith('/game/maps') ? Response.json({ maps }) : url.includes('/drawing') ? new Response(new Blob(['png'])) : undefined));
  URL.createObjectURL = vi.fn(() => 'blob:drawing');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows each place with its drawing and what to mend, in the user\'s language', async () => {
  maps = [road, short, town];
  renderGameView({}, 'zh-CN');
  const row = await screen.findByTestId('game-maps');
  expect(row.dataset.status).toBe('failed');
  expect(row.textContent).toContain('已布置 3 个');
  // Nothing is drawn before somebody opens the row.
  expect(callsTo(vi.mocked(fetch), '/drawing?v=a1')).toHaveLength(0);
  fireEvent.click(within(row).getByRole('button'));
  expect(await within(row).findByAltText('圣辉城 的布局图')).toBeTruthy();
  // Asked for by its version, so that a changed place is drawn anew.
  expect(callsTo(vi.mocked(fetch), '/maps/town/drawing?v=a1')).toHaveLength(1);
  expect(row.textContent).toContain('tree_7 挡住了 south，玩家看不见。');
  expect(row.textContent).toContain('镜头拍不到 north。');
  expect(row.textContent).toContain('12 条不同路线');
  expect(row.textContent).toContain('只能拼出 3 条不同路线，不够 12 条');
  expect(within(row).getByText('供参考（1）')).toBeTruthy();
});

it('says where a room is open, and how it differs from the one in the picture', async () => {
  maps = [crypt];
  renderGameView({}, 'zh-CN');
  const row = await screen.findByTestId('game-maps');
  fireEvent.click(within(row).getByRole('button'));
  expect(row.textContent).toContain('靠里的 99 格边上有 97 格没有墙，靠近玩家的一侧有 89.1 格是空的。');
  expect(row.textContent).toContain('candle_2 应该在墙上，但它后面没有墙。');
  expect(row.textContent).toContain('镜头里有 69% 是空的。');
  expect(row.textContent).toContain('墙高 1.5 格，照着图片布置的 hall 是 4 格。');
});

it('says that a floor ends in bare ground, and which field of the file nobody reads', async () => {
  maps = [{ ...crypt, findings: [{ level: 'problem', kind: 'open-room', far: 110, of: 124, near: 0, walls: false, ground: '古墓墙体', at: [36, 31] }, { level: 'note', kind: 'bare-ends', part: 'nearCorner', count: 4, at: [3, 2] }, { level: 'note', kind: 'stray-field', field: 'wallHeight', where: 'map', like: 'wall', at: [2, 2] }] }];
  renderGameView({}, 'zh-CN');
  const row = await screen.findByTestId('game-maps');
  fireEvent.click(within(row).getByRole('button'));
  expect(row.textContent).toContain('靠里的 124 格边上有 110 格没有墙，外面只有平平的“古墓墙体”，上面什么也没有。');
  expect(row.textContent).toContain('矮墙有 4 处转弯或断开，那里没有收头。');
  expect(row.textContent).toContain('OpenPixo 不会读取地图文件里的“wallHeight”，可能想写的是“wall”。');
});

it('says what is wrong with a place seen from the side', async () => {
  maps = [{ id: 'hollow', file: 'maps/hollow.json', name: '苔谷', ok: false, faults: [], size: [3840, 720], side: true, version: 'c3', findings: [
    { level: 'problem', kind: 'off-floor', id: 'lamp', gap: 40, at: [1040, 430] }, { level: 'problem', kind: 'off-floor', id: 'stone', gap: -30, at: [300, 590] }, { level: 'problem', kind: 'off-floor', id: 'barrel', gap: null, at: [1400, 500] },
    { level: 'problem', kind: 'steep', degrees: 58, at: [500, 560] }, { level: 'problem', kind: 'thin-ground', width: 60, least: 120, at: [900, 500] }, { level: 'problem', kind: 'low-ledge', id: 'root', room: 20, least: 70, at: [1660, 385] },
    { level: 'problem', kind: 'too-far', what: 'exit', id: 'east', at: [3800, 560] }, { level: 'problem', kind: 'old-pictures', at: [0, 0] }] }];
  renderGameView({}, 'zh-CN');
  const row = await screen.findByTestId('game-maps');
  expect(row.dataset.status).toBe('failed');
  fireEvent.click(within(row).getByRole('button'));
  for (const text of ['lamp 悬在地面上方 40 像素。', 'stone 陷进地面 30 像素。', 'barrel 下面没有地面。', '58 度', '只有 60 像素宽', '平台 root 离下面太近', '跳不到 east。', '图片还是旧的']) expect(row.textContent).toContain(text);
});

it('says why a file is no map, and draws nothing for it', async () => {
  maps = [{ ...town, findings: [], faults: ['"start" must be the cell [x, z] where the hero begins'] }];
  renderGameView();
  const row = await screen.findByTestId('game-maps');
  fireEvent.click(within(row).getByRole('button'));
  expect(row.textContent).toContain('This map file cannot be read:');
  expect(within(row).queryByRole('img', { name: /Plan of/u })).toBeNull();
});

it('does not call a game broken whose walls are only missing from the layout', async () => {
  // A game may draw its walls itself. The user sees them standing, right above this row.
  const bare: GameMapReport = { ...crypt, ok: false, findings: [{ level: 'problem', kind: 'open-room', far: 109, of: 110, near: 0, walls: false, ground: '古墓墙体', at: [36, 31] }] };
  maps = [road, bare];
  renderGameView({}, 'zh-CN');
  const row = await screen.findByTestId('game-maps');
  expect(row.dataset.status).toBe('passed');
  fireEvent.click(within(row).getByRole('button'));
  expect(within(row).getByText('供参考（1）')).toBeTruthy();
  expect(row.textContent).toContain('靠里的 110 格边上有 109 格没有墙');
  expect(row.textContent).toContain('这说的是布局图，游戏里看得到墙就不用管。');
});

it('stays away from a game without map files', async () => {
  maps = [];
  renderGameView();
  await waitFor(() => expect(callsTo(vi.mocked(fetch), '/game/maps')).toHaveLength(1));
  expect(screen.queryByTestId('game-maps')).toBeNull();
});
