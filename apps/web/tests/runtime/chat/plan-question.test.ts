import { describe, expect, it } from 'vitest';
import { planQuestion } from '../../../src/runtime/chat/plan-question';
import { planChange, planFile, planStage, planView, waitingPlanView } from '../../helpers/game-plan';

const edited = { file: planFile({ status: 'changed' }) };

describe('what the plan asks the user', () => {
  it('asks about the change that has waited longest, and counts the rest', () => {
    const view = waitingPlanView();
    expect(planQuestion(view, false)).toMatchObject({ kind: 'change', change: { id: 'c1' }, waiting: 3 });
    const answered = { ...view, changes: view.changes.map((change) => (change.id === 'c1' ? { ...change, state: 'applied' as const } : change)) };
    expect(planQuestion(answered, false)).toMatchObject({ change: { id: 'c2' }, waiting: 2 });
  });

  it('asks about a file edited outside before any change', () => {
    expect(planQuestion({ ...waitingPlanView(), ...edited }, false)).toEqual({ kind: 'file', readable: true });
    expect(planQuestion(planView({ file: planFile({ status: 'unreadable', problem: 'no-stages' }) }), false)).toEqual({ kind: 'file', readable: false });
    expect(planQuestion(planView({ file: planFile({ status: 'unreadable', problem: 'no-stages', byAgent: true }) }), false)).toEqual({ kind: 'file', readable: false, byAgent: true });
  });

  // The daemon refuses a thirteenth stage, and a plan without one: the answer that makes room comes first.
  it.each([
    ['a full plan about the stage to drop before the one to add', 12, ['add', 'edit', 'drop'], 'drop'],
    ['a plan with room about the oldest', 11, ['add', 'edit', 'drop'], 'add'],
    ['a full plan about a bigger stage that waited longer', 12, ['edit', 'add', 'drop'], 'edit'],
    ['a full plan about the new stage when none is to be dropped', 12, ['add', 'edit'], 'add'],
    ['a plan of one stage about the one to add before the last to drop', 1, ['drop', 'edit', 'add'], 'add'],
    ['a plan of two stages about the oldest', 2, ['drop', 'edit', 'add'], 'drop'],
  ] as const)('asks %s', (_name, stages, oldestFirst, first) => {
    const changes = oldestFirst.map((kind, i) => planChange(`c${i}`, { kind, state: 'waiting' })).reverse();
    const view = planView({ stages: [...Array.from({ length: stages }, (_, i) => planStage(`s${i + 1}`)), planStage('s20', { number: null })], changes });
    expect(planQuestion(view, false)).toMatchObject({ change: { kind: first }, waiting: oldestFirst.length });
  });

  it('asks nothing during a turn, without a plan or with nothing to decide', () => {
    expect(planQuestion({ ...waitingPlanView(), ...edited }, true)).toBeNull();
    expect(planQuestion(null, false)).toBeNull();
    expect(planQuestion(planView({ changes: [planChange('c1')], file: planFile({ status: 'missing', hash: null }) }), false)).toBeNull();
  });
});
