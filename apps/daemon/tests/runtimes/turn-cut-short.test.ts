import { describe, expect, it } from 'vitest';
import { isOpenCodeStepLimitRequest, resolveTurnCutShort } from '../../src/runtimes/turn-cut-short.js';

const NOTICE = 'CRITICAL - MAXIMUM STEPS REACHED\n\nThe maximum number of steps allowed for this task has been reached.';
const request = (messages: unknown[]) => Buffer.from(JSON.stringify({ model: 'auto', messages }));
const FORM = '<question-form id="look" title="Look">\n{"questions":[{"id":"style","label":"Which look?","type":"radio","options":["Ink","Pixel"]}]}\n</question-form>';

describe('isOpenCodeStepLimitRequest', () => {
  it('knows the last request of a turn that used up its steps', () => {
    expect(isOpenCodeStepLimitRequest(request([{ role: 'user', content: 'go' }, { role: 'assistant', content: NOTICE }]))).toBe(true);
  });

  it('ignores the same words in a file the agent read or in an earlier turn', () => {
    expect(isOpenCodeStepLimitRequest(request([{ role: 'user', content: 'go' }, { role: 'tool', content: NOTICE }]))).toBe(false);
    expect(isOpenCodeStepLimitRequest(request([{ role: 'assistant', content: NOTICE }, { role: 'user', content: 'go on' }]))).toBe(false);
    expect(isOpenCodeStepLimitRequest(request([{ role: 'user', content: NOTICE }]))).toBe(false);
  });

  it('ignores a body it cannot read', () => {
    expect(isOpenCodeStepLimitRequest(Buffer.from(`{"messages":[${NOTICE}`))).toBe(false);
    expect(isOpenCodeStepLimitRequest(Buffer.alloc(0))).toBe(false);
  });
});

describe('resolveTurnCutShort', () => {
  it('names the limit that ended the turn', () => {
    expect(resolveTurnCutShort({ truncatedMidTurn: true, atStepLimit: false })).toBe('output_limit');
    expect(resolveTurnCutShort({ atStepLimit: true, visibleText: 'The shop is half done.' })).toBe('step_limit');
  });

  it('lets a question to the user stand as the end of a turn at the step limit', () => {
    expect(resolveTurnCutShort({ atStepLimit: true, visibleText: FORM })).toBeNull();
  });

  it('says nothing about a turn that ended by itself', () => {
    expect(resolveTurnCutShort({ atStepLimit: false, visibleText: 'The jump height is 12.' })).toBeNull();
  });
});
