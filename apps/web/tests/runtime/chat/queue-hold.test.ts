import type { GamePlanState } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';
import { queueHold, replyBeingAnswered, reportsStage } from '../../../src/runtime/chat/queue-hold';
import type { ChatMessage } from '../../../src/types';
import { planChange, planFile, planView, waitingPlanView } from '../../helpers/game-plan';

const user = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'u', role: 'user', content: 'go', createdAt: 1, ...extra });
const reply = (runStatus: ChatMessage['runStatus'], content = 'ok'): ChatMessage => ({ id: 'a', role: 'assistant', content, createdAt: 2, startedAt: 2, runId: 'r', runStatus });

const FORM = '<question-form id="look" title="Look">\n{"questions":[{"id":"q","label":"Which look?","type":"text"}]}\n</question-form>';
const ART = '<art-request credits="12">\n- Three samples\n</art-request>';
const PLAN = 'Step 4 of 5: Plan\nStage 1: Run\nStage 2: Race\nReady for approval.';
const STAGE_DONE = 'Stage 1 of 3: Run\nThe hero runs.\nStage complete.';
const PLANNING: GamePlanState = { status: 'planning', startedAt: 1 };
const APPROVED: GamePlanState = { status: 'approved', startedAt: 1, approvedAt: 5, approvedPlan: PLAN };

describe('reportsStage', () => {
  it.each([
    ['a finished stage', [user(), reply('succeeded', STAGE_DONE)], true],
    ['a finished stage with its question', [user(), reply('succeeded', `${STAGE_DONE}\n${FORM}`)], true],
    ['a finished stage and a message that is not out yet', [user(), reply('succeeded', STAGE_DONE), user({ id: 'u2', createdAt: 3 })], true],
    ['a plan', [user(), reply('succeeded', PLAN)], false],
    ['a chat about something else', [user(), reply('succeeded')], false],
    ['nothing', [], false],
  ])('%s', (_name, messages, reported) => {
    expect(reportsStage(messages as ChatMessage[])).toBe(reported);
  });
});

describe('queueHold', () => {
  it.each([
    ['a stopped turn', [user(), reply('canceled')], 'unfinished'],
    ['a failed turn', [user(), reply('failed')], 'unfinished'],
    ['a failed turn that had asked something', [user(), reply('failed', FORM)], 'unfinished'],
    ['a failed turn the user had steered', [user(), reply('failed'), user({ id: 's', steeredRunId: 'r' })], 'unfinished'],
    ['a failed turn with a notice saved under it', [user(), reply('failed'), { id: 'n', role: 'assistant', content: 'Saved.' }], 'unfinished'],
    ['a message that could not be sent', [user({ sendFailed: true })], 'unfinished'],
    // The daemon does not store that mark, so after a reload this is all there is of it.
    ['a message nobody answered', [user(), reply('succeeded'), user({ id: 'u2', createdAt: 3 })], 'unfinished'],
    ['a reply whose run was never started', [user(), { ...reply(undefined, ''), runId: undefined }], 'unfinished'],
    ['a finished reply without a run, from an older version', [user(), { ...reply(undefined), runId: undefined, endedAt: 3 }], null],
    ['a message nobody answered with an older one under it', [reply('succeeded'), user({ id: 'u2', createdAt: 3 }), user()], 'unfinished'],
    // Its save came through late, so it is stored below the reply to a newer message.
    ['a finished turn with an older message under it', [reply('succeeded'), user()], null],
    ['a question with an older message under it', [reply('succeeded', FORM), user()], 'asked'],
    ['a stopped turn with an older message under it', [reply('canceled'), user()], 'unfinished'],
    ['a finished turn', [user(), reply('succeeded')], null],
    ['a finished turn after a failed one', [user(), reply('failed'), user({ id: 'u2' }), reply('succeeded')], null],
    ['nothing, in a conversation whose first message is not out yet', [], 'unfinished'],
    ['a question', [user(), reply('succeeded', FORM)], 'asked'],
    ['a question in a turn the user had steered', [user(), reply('succeeded', FORM), user({ id: 's', steeredRunId: 'r' })], 'asked'],
    ['a question the user has answered', [user(), reply('succeeded', FORM), user({ id: 'u2' }), reply('succeeded')], null],
    ['a form the chat cannot draw', [user(), reply('succeeded', '<question-form id="f">{}</question-form>')], null],
    ['an art approval', [user(), reply('succeeded', ART)], 'asked'],
    // The queued message is the change this question asks about.
    ['a finished stage with its question', [user(), reply('succeeded', `${STAGE_DONE}\n${FORM}`)], null],
    ['a finished stage with an art approval', [user(), reply('succeeded', `${STAGE_DONE}\n${ART}`)], 'asked'],
    ['a finished stage with an art approval and a question', [user(), reply('succeeded', `${ART}\n${STAGE_DONE}\n${FORM}`)], 'asked'],
    ['a plan to approve', [user(), reply('succeeded', PLAN)], 'asked'],
    ['a plan that cannot be approved as it is', [user(), reply('succeeded', PLAN.replace('Stage 2', 'Stage 3'))], 'asked'],
    ['an answer after the plan', [user(), reply('succeeded', PLAN), user({ id: 'u2' }), reply('succeeded', 'Three rivals.')], null],
  ])('after %s', (_name, messages, hold) => {
    expect(queueHold(messages as ChatMessage[], PLANNING)).toBe(hold);
  });

  it('knows no plan to approve in a project that is built without one', () => {
    expect(queueHold([user(), reply('succeeded', PLAN)], undefined)).toBeNull();
  });

  it('waits behind the approved plan itself, because the message that starts the build comes after the approval', () => {
    expect(queueHold([user(), reply('succeeded', PLAN)], APPROVED)).toBe('asked');
    expect(queueHold([user(), reply('succeeded', `<pixo-title>Racer</pixo-title>\n\n\n${PLAN}`)], APPROVED)).toBe('asked');
  });

  it.each([
    ['its stages with their progress', 6, 'Step 4 of 5: Plan\nStage 1 of 3: Run\nStage 2 of 3: Race\nStage 3 of 3: Boss\nStage 1 is done, stage 2 is next.'],
    ['its stages with their progress, in Chinese', 6, '第 4 步 / 共 5 步：计划\n阶段 1/3：奔跑\n阶段 2/3：竞速\n阶段 3/3：首领\n第 1 阶段已完成，接下来是第 2 阶段。'],
    ['all of it, word for word', 6, PLAN],
    ['another plan than the approved one', 2, PLAN.replace('Race', 'Boss')],
  ])('waits for nothing when a plan is approved and the reply shows %s', (_name, createdAt, content) => {
    expect(queueHold([user(), { ...reply('succeeded', content), createdAt }], APPROVED)).toBeNull();
  });
});

describe('queueHold, with what the plan asks', () => {
  const edited = planView({ file: planFile({ status: 'changed' }) });
  const brokenByTheAi = planView({ file: planFile({ status: 'unreadable', problem: 'no-stages', byAgent: true }) });

  it.each([
    ['a change that waits for a yes', [user(), reply('succeeded')], waitingPlanView(), 'plan'],
    ['a plan file edited by hand', [user(), reply('succeeded')], edited, 'plan'],
    ['a change, under a finished stage with its question', [user(), reply('succeeded', `${STAGE_DONE}\n${FORM}`)], waitingPlanView(), 'plan'],
    ['nothing any more', [user(), reply('succeeded')], planView({ changes: [planChange('c1')] }), null],
    // The next message is what repairs it.
    ['nothing of the user about a file the AI broke itself', [user(), reply('succeeded')], brokenByTheAi, null],
    ['a change, after a question in the chat', [user(), reply('succeeded', FORM)], waitingPlanView(), 'asked'],
    ['a change, after a turn that was stopped', [user(), reply('canceled')], waitingPlanView(), 'unfinished'],
  ])('when the plan asks %s', (_name, messages, view, hold) => {
    expect(queueHold(messages as ChatMessage[], APPROVED, view)).toBe(hold);
  });
});

describe('replyBeingAnswered', () => {
  it.each([
    ['a running reply with a question', [user(), reply('running', FORM)], 'a'],
    ['a running reply with an art card', [user(), reply('running', ART)], 'a'],
    ['a running reply the user has steered since', [user(), reply('running', FORM), user({ id: 's', steeredRunId: 'r' })], 'a'],
    ['a question that is still being written', [user(), reply('running', FORM.slice(0, -20))], null],
    ['a reply that asks nothing so far', [user(), reply('running', 'Working on it.')], null],
    ['a question the user has answered', [user(), reply('succeeded', FORM), user({ id: 'u2', createdAt: 3 })], null],
    ['a running reply with a question and an older message under it', [reply('running', FORM), user()], 'a'],
    ['an empty conversation', [], null],
  ])('with %s', (_name, messages, id) => {
    expect(replyBeingAnswered(messages as ChatMessage[])).toBe(id);
  });
});
