import { randomUUID } from 'node:crypto';
import { insertConversation, upsertMessage } from '../../src/db.js';

export const proposalContent = 'Step 4 of 5: Plan\nStage 1: Jump\nStage 2: Fight\nStage 3: Win\nReady for approval.';
export const pendingTurn = { id: 'm1', content: proposalContent, role: 'assistant', runStatus: 'succeeded' };

export function seedPlanProposal(db: Parameters<typeof insertConversation>[0], projectId: string) {
  const now = Date.now();
  const conversationId = randomUUID();
  const messageId = randomUUID();
  insertConversation(db, { id: conversationId, projectId, createdAt: now, updatedAt: now });
  upsertMessage(db, conversationId, { id: messageId, role: 'assistant', runStatus: 'succeeded', content: proposalContent, createdAt: now });
  return { proposal: { messageId, content: proposalContent } };
}
