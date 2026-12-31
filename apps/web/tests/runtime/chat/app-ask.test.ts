import { describe, expect, it } from 'vitest';
import { renderFreshLookKickoff, renderNextStageKickoff } from '@openpixo/contracts';
import { tForLanguageTag } from '../../../src/i18n';
import { appAsk, translateForAsk, userMessageTitle } from '../../../src/runtime/chat/app-ask';

const en = tForLanguageTag('en')!, zh = tForLanguageTag('zh-CN')!;

describe('a message the app wrote', () => {
  // A Chinese window over a game planned in English, 2026-12-31.
  it('stands as the button the user pressed, in the language of the window', () => {
    expect(appAsk(renderNextStageKickoff({ stage: 1, total: 2, locale: 'en' }), zh)).toEqual({ title: '开始做阶段 1 / 共 2', note: '' });
    expect(appAsk(renderNextStageKickoff({ stage: 3, total: 4, locale: 'zh-CN' }), en)).toEqual({ title: 'Build stage 3 of 4', note: '' });
    expect(appAsk(renderNextStageKickoff({ stage: 1, total: null, locale: 'en' }), en)?.title).toBe('Build stage 1');
    expect(appAsk(en('chat.nextStage.startHereMessage', { stage: 2, total: 5 }), zh)?.title).toBe('开始做阶段 2 / 共 5');
    expect(appAsk(zh('chat.gamePlan.fixMessage', { problems: '- 阶段没有编号' }), en)?.title).toBe(en('chat.gamePlan.fix'));
    expect(appAsk(en('chat.resumeRunMessage'), zh)?.title).toBe(zh('chat.resumeRunCta'));
    expect(appAsk(en('chat.nextStage.askUnseen', { stage: 2, list: 'the storm, the bridge' }), en)?.title).toBe(en('chat.nextStage.makeSeen'));
    expect(appAsk(en('chat.freshLook.playMessage', { stage: 2 }), zh)?.title).toBe(zh('chat.freshLook.play'));
  });

  it('keeps what the user wrote beside the button as theirs', () => {
    const sent = `${renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })}\n\nPlease make the owl braver.`;
    expect(appAsk(sent, en)).toEqual({ title: 'Build stage 2 of 3', note: 'Please make the owl braver.' });
  });

  it.each([
    'Build stage 2 again, please, the bridge is broken',
    'The plan is approved by my daughter, go!',
    '请按已批准的计划，把桥修好',
    'Continue',
    'Play stage 1 once and tell me if it is too easy',
    renderFreshLookKickoff({ stage: 1, total: 3, locale: 'en' }),
  ])('is not made of what somebody typed, or of the message with its own card: %s', (typed) => {
    expect(appAsk(typed, en)).toBeNull();
  });
});

// The look beside the pictures runs by itself, so what it may do to the game is said here and not there (2027-01-01).
describe('a round the user asks the AI to play', () => {
  it('goes by the feeling the plan promises, and says what it changed', () => {
    expect(en('chat.freshLook.playMessage', { stage: 2 })).toMatch(/^Play stage 2 once[^\n]+`pixo game playtest --fast`[^\n]+feeling the plan promises, up to its last moment\?[^\n]+where it promises calm, it stays calm[^\n]+tell me at the end what plays differently/u);
    expect(zh('chat.freshLook.playMessage', { stage: 2 })).toMatch(/^把阶段 2 [^\n]+`pixo game playtest --fast`[^\n]+计划答应的感觉吗？[^\n]+计划要轻松的，就一直轻松[^\n]+玩起来哪里不一样/u);
  });
});

describe('the name of an undo point', () => {
  const kept = (message: string) => message.replace(/\s+/gu, ' ').trim().slice(0, 240);

  it('is what the user answered, not the note the app sends along', () => {
    const answers = '[form answers — stage2-art-approval]\n- Generate these 6 pictures?: Yes [value: approve]\n- Anything else?: (skipped)';
    expect(userMessageTitle(kept(answers), en)).toBe('Generate these 6 pictures? Yes · Anything else? (skipped)');
    expect(userMessageTitle(answers, en)).toBe('Generate these 6 pictures? Yes · Anything else? (skipped)');
  });

  it('is the button for a message the app wrote, also when only its start was kept', () => {
    expect(userMessageTitle(kept(en('chat.resumeRunMessage')), en)).toBe('Continue the run');
    expect(userMessageTitle(kept(en('chat.gamePlan.fixMessage', { problems: '- x' })), zh)).toBe(zh('chat.gamePlan.fix'));
  });

  it('stays what the user typed', () => {
    expect(userMessageTitle('Make the cat - the grey one - angrier', en)).toBe('Make the cat - the grey one - angrier');
  });
});

describe('the language the app asks in', () => {
  const said = (role: 'user' | 'assistant', content: string) => ({ role, content });

  it('is the one of the conversation, not of the window', () => {
    const ask = translateForAsk([said('user', 'A game about an owl'), said('assistant', 'Stage 1: The forest\n\nReady for approval.')], zh);
    expect(ask('chat.gamePlan.startMessage')).toBe(en('chat.gamePlan.startMessage'));
  });

  it('is the one of the window while no reply tells', () => {
    expect(translateForAsk([said('user', '猫头鹰')], zh)('chat.gamePlan.startMessage')).toBe(zh('chat.gamePlan.startMessage'));
    expect(translateForAsk([said('assistant', '')], en)('chat.gamePlan.startMessage')).toBe(en('chat.gamePlan.startMessage'));
  });
});
