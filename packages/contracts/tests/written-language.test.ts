import { describe, expect, it } from 'vitest';
import { composeOpenPixoGamePrompt, writtenLanguage } from '../src/index.js';

const PLAN_EN = '# Plan\n\nA short climb up a tower.\n\nStage 1: The first floor\nStage 2: The roof\n\nReady for approval.';
const PLAN_ZH = '# 计划\n\n沿着一座塔往上爬。\n\n阶段 1：第一层\n阶段 2：屋顶\n\n等待批准。';

describe('writtenLanguage', () => {
  it.each([
    ['a Chinese text with English names in it', '用 Phaser 3 做，主角叫 Otto，图片放在 `assets/hero.png`。', 'zh-CN'],
    ['an English text with a Chinese name in it', 'The bakery is called 月亮面包店 and it opens at night.', 'en'],
    ['Japanese, which the app has no words in', 'ネコが走るゲームを作ってください。', null],
    ['Russian', 'Сделай игру про кота, который бежит по крышам', null],
    ['nothing to go by', '👍 3', null],
    ['no text', undefined, null],
  ] as const)('reads %s', (_name, text, language) => {
    expect(writtenLanguage(text)).toBe(language);
  });

  it('does not take code and file names for the language of a reply', () => {
    expect(writtenLanguage('已经改好了。\n```ts\nconst speed = player.speed * factor + boost; return clamp(speed, min, max);\n```\n[level.ts](src/game/level-one/platform-builder.ts)')).toBe('zh-CN');
  });
});

describe('the language of a build', () => {
  const rule = (locale: string, approvedPlan?: string, lean = false) => composeOpenPixoGamePrompt({
    locale, lean, ...(approvedPlan ? { gamePlan: { status: 'approved', approvedPlan } } : {}),
  }).split('\n').find((line) => line.includes("The user's language is the one they write in"));

  // The stage's first message is the app's, so the plan is all the AI has of the user's own language.
  it.each([false, true])('is the one of the approved plan, whatever the window speaks (lean %s)', (lean) => {
    expect(rule('zh-CN', PLAN_EN, lean)).toContain('until they write in another language it is English, the language of the plan they approved.');
    expect(rule('en', PLAN_ZH, lean)).toContain('until they write in another language it is Simplified Chinese, the language of the plan they approved.');
  });

  it('is the one of the window before there is a plan', () => {
    expect(rule('zh-CN')).toContain('it is Simplified Chinese (the UI locale is "zh-CN").');
  });
});
