import { describe, expect, it } from 'vitest';
import { asksFor3d, engineAskedFor } from '../../src/components/new-game/idea-view';

describe('whether the idea asks for a 3D game', () => {
  it.each([
    // 2026-12-25: both of these real ideas started on the 2D engine.
    'A small cosy 3D exploration game about a gull and eight islanders.',
    '2.5D lantern adventure: hand-painted 2D characters standing in a real 3D world, ten rooms, two mini bosses.',
    'A 3D kart racer: I drive a banana kart through a jungle, seen from behind',
    'a cozy farm in full 3D',
    'something like a 3D Zelda',
    'Make it 3D like the old Zelda games',
    'A 3D game with 2D anime-style characters',
    'not 2D but 3D',
    "I don't want a flat game, I want 3D",
    "I've never made a 3D game before, help me start",
    'a first-person dungeon crawler',
    'third-person shooter on a space station',
    'You explore an old house in first person.',
    'three.js 3D world with islands',
    '我想做一个 3D 的赛车游戏',
    '3D视角的跑酷',
    '第一人称恐怖游戏',
    '第三人称动作冒险',
    '2.5D，手绘人物站在真正的 3D 场景里',
    '不是 2D 而是 3D',
    '不要 2D，要 3D',
    '特别想做 3D 游戏',
    '三维的海岛探索',
    'something like 3D Pinball',
    'A not-too-hard 3D runner',
    '2D characters, and the world is 3D',
    '角色是 2D 的，场景是 3D 的',
    '一款不错的 3D 游戏',
    '不要太难的 3D 解谜',
    '类似 3D 塞尔达的冒险',
    '我不会编程，想做 3D 游戏',
    '第一人称写实恐怖游戏',
  ])('yes: %s', idea => expect(asksFor3d(idea)).toBe(true));

  it.each([
    '',
    'A cozy night-city visual novel',
    'a pixel platformer about a fox',
    'not 3D',
    'No 3D please, a flat puzzle',
    "I don't want it to be 3D",
    'please do not make it a 3D game',
    'simple shapes instead of 3D',
    'no pixel art or 3D',
    'not 2D or 3D, only text',
    "a puzzle where 3D isn't needed",
    "It doesn't have to be 3D",
    'not necessarily 3D',
    'no fancy 3D graphics',
    "my laptop can't run 3D games",
    'my computer is too slow for 3D',
    '3D is too hard for me, keep it flat',
    "I don't like 3D",
    '2D platformer with 3D-looking art',
    'a 2D platformer with 3D models as enemies',
    'a 2D game with pre-rendered 3D sprites',
    'fake 3D racing on a flat road',
    'It looks like a 3D game but is 2D',
    '看起来像 3D 游戏，其实是 2D',
    '2.5D brawler',
    '2D or 3D, you decide',
    'a shop that sells 3D printers',
    'Roll 3d6 to hit, a dice game',
    'You have 3 days to escape',
    'The first person to reach the flag wins',
    'a first-person story told in letters',
    'a first-person visual novel',
    'a mystery told in first person',
    'a third-person side-scroller',
    '2D first-person dungeon crawler',
    '不要 3D',
    '不想做成 3D 的',
    '这不是一个 3D 游戏',
    '不要像素或 3D',
    '用平面画风，别做 3D',
    '不一定要 3D',
    '没必要做成 3D',
    '电脑配置低，跑不动 3D 游戏',
    '我不喜欢 3D 游戏',
    '画面简单就好，3D 不需要',
    '3D 太难了，做平面的吧',
    '2D 横版，画面有 3D 效果',
    '伪3D 赛车',
    '2D 还是 3D 都行',
    '开一家 3D 打印店',
    '第一人称叙述的故事',
    '用第一人称讲一个故事',
    '第一人称视角的视觉小说',
  ])('no: %s', idea => expect(asksFor3d(idea)).toBe(false));

  it('stays quick on a very long paste', () => {
    const started = performance.now();
    expect(asksFor3d('a cat in a garden, not in 2D or on a flat board. '.repeat(400))).toBe(false);
    expect(asksFor3d(`${'no need to '.repeat(1000)}3D world`)).toBe(false);
    expect(asksFor3d(`不${'真的'.repeat(38)}好看，3D`)).toBe(true);
    expect(asksFor3d(`不${'真的'.repeat(38)}好3D`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('which engine the idea names', () => {
  it.each([
    // 堕天, 2026-12-29: this idea started on Phaser.
    ['照着附件的设计用 Godot 4 做这个游戏', 'godot'],
    ['A dark action RPG, made with Godot.', 'godot'],
    ['不要 Phaser，用 Godot', 'godot'],
    ['用 Phaser3 做一个弹幕游戏', 'phaser'],
    ['a small island in three.js', 'threejs'],
    ['a small island in ThreeJS', 'threejs'],
    ['Godot 的 2D 横版，Godot 4.7', 'godot'],
    ['不用 Godot，太难装了', null],
    ['anything but not Godot please', null],
    ['Godot 或者 Phaser 都行', null],
    ['等待戈多：两个流浪汉的游戏', null],
    ['A 3D space shooter where I fire phasers at raiders', null],
    ['my ship has one phaser gun and two shields', null],
    ['Port my old Godot game to the browser', null],
    ['Port my game from Phaser to Godot', 'godot'],
    ['make it from scratch in Godot', 'godot'],
    ['', null],
  ] as const)('%s → %s', (idea, engine) => expect(engineAskedFor(idea)).toBe(engine));
});
