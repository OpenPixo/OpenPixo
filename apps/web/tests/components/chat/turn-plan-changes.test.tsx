// @vitest-environment jsdom

// The line under a reply that changed the plan.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GamePlanView } from '@openpixo/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TurnPlanChanges } from '../../../src/components/chat/TurnPlanChanges';
import { I18nProvider } from '../../../src/i18n';
import { planChange, planView } from '../../helpers/game-plan';

const shown = vi.hoisted(() => ({ view: null as unknown }));
vi.mock('../../../src/components/game-plan/useGamePlan', () => ({ useShownGamePlan: () => shown.view }));
afterEach(cleanup);

function show(changes: GamePlanView['changes'], locale: 'en' | 'zh-CN' = 'en', onSeePlan?: () => void) {
  shown.view = planView({ changes });
  return render(<I18nProvider initial={locale}><TurnPlanChanges projectId="p1" runId="turn" onSeePlan={onSeePlan} /></I18nProvider>);
}
const mine = (id: string, over: Partial<GamePlanView['changes'][number]> = {}) => planChange(id, { runId: 'turn', ...over });
// Newest first, as the daemon lists them.
const several = [
  mine('c5', { kind: 'drop', stageId: 's4', title: 'The ending', state: 'waiting' }),
  mine('c4', { kind: 'add', stageId: 's9', title: 'The whale', state: 'waiting' }),
  mine('c3', { kind: 'about', stageId: null, title: '', state: 'applied' }),
  mine('c2', { stageId: 's3', state: 'built' }),
  mine('c1', { stageId: 's2', state: 'applied' }),
];

describe('what a turn did to the plan', () => {
  it.each([
    ['en', [mine('c1')], 'Changed the plan: stage 3'],
    ['zh-CN', [mine('c1')], '改了计划：阶段 3'],
    ['en', [mine('c1', { stageId: 'gone', title: 'The fog' })], 'Changed the plan: stage “The fog”'],
    ['en', several.slice(0, 1), 'Waiting for your yes: “The ending” taken out'],
    ['en', several, 'Changed the plan: stage 2, stage 3, about this game. Waiting for your yes: new stage “The whale”, “The ending” taken out'],
    ['zh-CN', several, '改了计划：阶段 2、阶段 3、游戏介绍。等你同意：新阶段“The whale”、去掉“The ending”'],
  ] as const)('in %s', (locale, changes, words) => {
    show([...changes], locale);
    expect(screen.getByTestId('turn-plan-changes')).toHaveTextContent(words);
  });

  it('opens the plan', () => {
    const onSeePlan = vi.fn();
    show([mine('c1')], 'en', onSeePlan);
    fireEvent.click(screen.getByRole('button', { name: 'Changed the plan: stage 3' }));
    expect(onSeePlan).toHaveBeenCalledOnce();
  });

  it.each([
    ['another turn changed it', [planChange('c1')]],
    ['the change was taken back or undone', [mine('c2', { state: 'taken-back' }), mine('c1', { state: 'undone' })]],
    ['nothing changed', []],
  ])('is not there when %s', (_name, changes) => {
    show(changes);
    expect(screen.queryByTestId('turn-plan-changes')).toBeNull();
  });
});
