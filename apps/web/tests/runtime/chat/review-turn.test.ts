import { describe, expect, it } from 'vitest';
import { earlierPlanIn, latestReviewTurn, planApproval } from '../../../src/runtime/chat/review-turn';
import { lastAssistantTurnId } from '../../../src/runtime/chat/host-authored-message';
import type { ChatMessage } from '../../../src/types';

const PLAN = 'Step 4 of 5: Plan\nStage 1: Run\nStage 2: Race\nReady for approval.';
const user = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'user', content, ...over });
const reply = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'assistant', content, runStatus: 'succeeded', ...over });
/** Earlier versions stored this below a reply. No version shows it any more. */
const NOTE: ChatMessage = { id: 'n1', role: 'assistant', content: 'OpenPixo found reusable skill material that can become a plugin: Tower path',
  events: [{ kind: 'plugin_candidate', candidateId: 'c1', title: 'Tower path' }], createdAt: 5, endedAt: 5 };

describe('the turn the user is answering', () => {
  it.each([
    ['the last reply', [user('u1', 'plan it'), reply('a1', PLAN)], 'a1'],
    ['a message still on its way', [reply('a1', PLAN), user('u2', 'start')], 'u2'],
    ['the reply a message was passed into', [reply('a1', PLAN), user('s1', 'add a boat', { steeredRunId: 'run-1' })], 'a1'],
    ['the reply before /compact', [reply('a1', PLAN), user('u2', '/compact'), reply('a2', 'A racing game.', { compaction: true })], 'a1'],
    ['a /compact that failed', [reply('a1', PLAN), user('u2', '/compact'), reply('a2', '', { runStatus: 'failed' })], 'a2'],
    ['the reply above a note about plugin material', [reply('a1', PLAN), NOTE], 'a1'],
    ['nothing in an empty chat', [], undefined],
  ])('is %s', (_name, messages, id) => {
    expect(latestReviewTurn(messages)?.id).toBe(id);
  });
});

describe('what the chat offers about the plan', () => {
  const FAULTY = PLAN.replace('Stage 2', 'Stage 3');
  const after = (last: ChatMessage, plan = PLAN) => {
    const messages = [reply('a1', plan), user('u2', 'what is stage 2?'), last];
    return planApproval(last, earlierPlanIn(messages, last))?.kind ?? null;
  };
  it('is the plan itself while it is the latest reply', () => {
    const plan = reply('a1', PLAN);
    expect(planApproval(plan, null)).toMatchObject({ kind: 'ready', proposal: { messageId: 'a1' } });
    expect(earlierPlanIn([plan], plan)).toBeNull();
  });
  it.each([
    ['an answer', reply('a2', 'You race three rivals.')],
    ['an answer that opens like a plan', reply('a2', 'Step 4 of 5: Plan\n**Stage 2: Race** is three rivals on one track.')],
    ['a reply that failed', reply('a2', '', { runStatus: 'failed' })],
    ['a reply the user stopped', reply('a2', 'You ra', { runStatus: 'canceled' })],
    // Older versions stored a message passed into the turn without a mark, so it stands there unanswered.
    ['a message nothing answers any more', user('u3', 'and thunder')],
  ])('is an up-to-date plan after %s', (_name, last) => {
    expect(after(last)).toBe('outdated');
  });
  it('is the plan itself with a note about plugin material below it', () => {
    const messages = [reply('a1', PLAN), NOTE], latest = latestReviewTurn(messages);
    expect(planApproval(latest, earlierPlanIn(messages, latest))).toMatchObject({ kind: 'ready', proposal: { messageId: 'a1' } });
    expect(lastAssistantTurnId(messages)).toBe('a1');
  });
  it('is nothing while the next reply is on its way', () => {
    expect(after(reply('a2', 'Sta', { runStatus: 'running' }))).toBeNull();
    expect(after(reply('a2', '', { runStatus: 'queued' }))).toBeNull();
  });
  // Asking for the plan again would leave the question unanswered.
  it.each([
    ['a form', '<question-form id="look" title="Look">\n{"questions":[{"id":"q","label":"Which look?","type":"text"}]}\n</question-form>'],
    ['an art card', '<art-request credits="12">\n- Three samples\n</art-request>'],
  ])('is nothing while the reply waits for an answer to %s', (_name, ask) => {
    expect(after(reply('a2', `Step 2 of 5: Art\n${ask}`))).toBeNull();
  });
  it('is still a way to the plan after a question about one with faults', () => {
    expect(after(reply('a2', 'The numbers skip one.'), FAULTY)).toBe('outdated');
    // The same fault twice is named again, not taken for an answer.
    expect(after(reply('a2', 'Step 4 of 5: Plan\nStage 1: Run\nStage 2: Race'), 'Step 4 of 5: Plan\nStage 1: Run')).toBe('blocked');
  });
  it('is what is wrong with a new plan that waits for approval', () => {
    expect(after(reply('a2', FAULTY))).toBe('blocked');
  });
  it('is nothing for an answer in a chat that never had a plan', () => {
    const answer = reply('a1', 'A tide is the sea going up and down.');
    expect(planApproval(answer, earlierPlanIn([answer], answer))).toBeNull();
  });
});
