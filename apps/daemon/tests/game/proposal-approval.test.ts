import { describe, expect, it } from 'vitest';
import { reviewedProposal } from '../../src/routes/game-plan.js';
import { proposalContent } from './proposal-fixture.js';

describe('proposal revisions', () => {
  const turn = { id: 'm1', runStatus: 'succeeded', role: 'assistant', content: proposalContent };
  it('binds a complete proposal to the exact project, message and content', () => {
    const record = reviewedProposal('p1', turn);
    expect(record?.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(reviewedProposal('p1', turn)).toEqual(record);
    expect(reviewedProposal('p2', turn)?.revision).not.toBe(record?.revision);
    expect(reviewedProposal('p1', { ...turn, id: 'm2' })?.revision).not.toBe(record?.revision);
    expect(reviewedProposal('p1', { ...turn, content: proposalContent.replace('Jump', 'Run') })?.revision).not.toBe(record?.revision);
  });
  it('rejects partial, failed and missing deliveries', () => {
    expect(reviewedProposal('p1', null)).toBeUndefined();
    expect(reviewedProposal('p1', { ...turn, runStatus: 'failed' })).toBeUndefined();
    expect(reviewedProposal('p1', { ...turn, resultDeliveryState: 'delivery_failed' })).toBeUndefined();
  });
});
