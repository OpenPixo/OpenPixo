import { describe, expect, it } from 'vitest';

import { codexResolvedSandboxMode, withCodexTransport } from '../../src/runtimes/defs/codex.js';
import { openCodeRunExtraConfig } from '../../src/runtimes/opencode-permissions.js';
import { OPEN_CODE_PLAN_PERMISSIONS, READ_ONLY_TURN_TOOL_OPERATIONS, readOnlyTurnHasPlanTool } from '../../src/runtimes/read-only-turn.js';
import { SHIPPED_AGENT_DEFS } from '../../src/runtimes/registry.js';
import { resolveTurnApproval, resolveTurnPolicy, turnToolPrompt } from '../../src/runtimes/turn-policy.js';
import { CHAT_TOOL_OPERATIONS } from '../../src/tool-tokens.js';

const building = resolveTurnPolicy({ gamePlanPending: false, requestedMode: 'design' });
const planning = resolveTurnPolicy({ gamePlanPending: true, requestedMode: 'design' });
const review = resolveTurnPolicy({ gamePlanPending: false, requestedMode: 'plan' });

describe('what a turn may do', () => {
  it('builds with every tool on an ordinary turn', () => {
    expect(building).toEqual({
      kind: 'building', sessionMode: 'design', readOnly: false, toolOperations: CHAT_TOOL_OPERATIONS,
      externalTools: true, projectFolders: true, workNotes: true, planModel: false, toolPrompt: null, modeNote: null,
    });
  });

  it('keeps a new game read-only until its plan is approved', () => {
    expect(planning).toEqual({
      kind: 'planning', sessionMode: 'plan', readOnly: true, toolOperations: READ_ONLY_TURN_TOOL_OPERATIONS,
      externalTools: false, projectFolders: false, workNotes: true, planModel: true,
      toolPrompt: expect.stringContaining('concept images, style and look'), modeNote: null,
    });
  });

  it('only looks on a review turn', () => {
    expect(review).toEqual({
      kind: 'review', sessionMode: 'plan', readOnly: true, toolOperations: READ_ONLY_TURN_TOOL_OPERATIONS,
      externalTools: false, projectFolders: false, workNotes: false, planModel: false,
      toolPrompt: expect.stringMatching(/planEdit action is the one change this turn can make.*No shell, external tools or other project changes/u),
      modeNote: 'Plan mode: review only. Wait for the user to request execution.',
    });
  });

  it('gives a summary turn the same permissions as the turn it summarizes, without the planning model', () => {
    expect(resolveTurnPolicy({ gamePlanPending: true, purpose: 'compact' })).toEqual({ ...planning, planModel: false });
    expect(resolveTurnPolicy({ gamePlanPending: false, requestedMode: 'design', purpose: 'compact' })).toEqual(building);
    expect(resolveTurnPolicy({ gamePlanPending: false, requestedMode: 'plan', purpose: 'compact' })).toEqual(review);
  });

  it('lets no requested or saved mode loosen a turn before approval', () => {
    for (const requestedMode of ['design', 'chat', 'plan', 'build', '', null, undefined]) {
      for (const conversationMode of ['design', 'chat', 'plan', null, undefined]) {
        expect(resolveTurnPolicy({ gamePlanPending: true, requestedMode, conversationMode })).toEqual(planning);
      }
    }
  });

  it.each([
    ['chat', 'plan', 'chat'],
    ['plan', 'design', 'plan'],
    ['design', 'plan', 'design'],
    [undefined, 'plan', 'plan'],
    ['something else', 'chat', 'chat'],
    ['something else', 'something else', 'design'],
    [undefined, undefined, 'design'],
  ])('takes the mode of the request %s before the chat\'s own %s', (requestedMode, conversationMode, sessionMode) => {
    expect(resolveTurnPolicy({ gamePlanPending: false, requestedMode, conversationMode }).sessionMode).toBe(sessionMode);
  });
});

describe('who answers the agent\'s permission requests', () => {
  // [agent, tool token, user's setting] → [building turn, planning or review turn]
  it.each([
    ['claude', true, 'in-app', 'in-app', 'in-app'],
    ['claude', true, 'skip', 'skip', 'in-app'],
    ['claude', false, 'in-app', 'skip', 'skip'],
    ['codex', true, 'in-app', 'in-app', 'skip'],
    ['codex', false, 'in-app', 'in-app', 'skip'],
    ['codex', true, 'skip', 'skip', 'skip'],
    ['opencode', true, 'in-app', 'skip', 'skip'],
    ['byok-opencode', true, 'in-app', 'skip', 'skip'],
    ['openpixo-agent', true, 'in-app', 'skip', 'skip'],
    ['antigravity', true, 'in-app', 'skip', 'skip'],
  ] as const)('%s with tool token %s and setting %s', (agentId, hasToolToken, requested, onBuilding, onReadOnly) => {
    const approval = (turn: typeof building) => resolveTurnApproval(turn, { agentId, hasToolToken, requested });
    expect(approval(building).mode).toBe(onBuilding);
    expect(approval(planning).mode).toBe(onReadOnly);
    expect(approval(review)).toEqual(approval(planning));
    expect(approval(building).warnWhenUnsupported).toBe(agentId === 'claude' && requested === 'in-app');
    expect(approval(planning).warnWhenUnsupported).toBe(false);
    expect(approval(building).needsVerifiedSettings).toBe(false);
    expect(approval(planning).needsVerifiedSettings).toBe(agentId === 'antigravity');
  });
});

describe('how each agent is held to a read-only turn', () => {
  const defs = SHIPPED_AGENT_DEFS.map((def) => def.id === 'codex' ? withCodexTransport(def, 'app-server') : def);

  it('covers every agent OpenPixo ships', () => {
    expect(defs.map((def) => def.id).sort()).toEqual(['antigravity', 'byok-opencode', 'claude', 'codex', 'opencode', 'openpixo-agent']);
  });

  it.each(defs.map((def) => [def.id, def] as const))('%s gets the planning tool only where it can be supplied', (id, def) => {
    expect(readOnlyTurnHasPlanTool({ def, toolToken: 'token', cwd: 'D:/game', projectId: 'game' })).toBe(id !== 'antigravity');
    expect(readOnlyTurnHasPlanTool({ def, toolToken: null, cwd: 'D:/game', projectId: 'game' })).toBe(false);
  });

  it('names the planning tool only to a turn that has it, and reports nothing as missing (G6)', () => {
    expect(turnToolPrompt(planning, true)).toBe(planning.toolPrompt);
    const without = turnToolPrompt(planning, false);
    expect(without).toMatch(/your own read-only tools.*No commands, no changes.*Art step for samples/u);
    expect(without).not.toMatch(/pixo_plan|missing|unavailable/u);
    expect(turnToolPrompt(review, false)).toBe(review.toolPrompt);
    expect(turnToolPrompt(building, false)).toBeNull();
  });

  it('holds Codex in its read-only sandbox and OpenCode behind closed permissions', () => {
    for (const turn of [planning, review]) {
      expect(codexResolvedSandboxMode({ readOnlyTurn: turn.readOnly })).toBe('read-only');
      for (const id of ['opencode', 'byok-opencode', 'openpixo-agent']) {
        expect(openCodeRunExtraConfig(id, null, turn.readOnly)?.permission, id).toEqual(OPEN_CODE_PLAN_PERMISSIONS);
      }
    }
    expect(codexResolvedSandboxMode({ readOnlyTurn: building.readOnly })).not.toBe('read-only');
    expect(openCodeRunExtraConfig('opencode', null, building.readOnly)).toBeNull();
  });
});
