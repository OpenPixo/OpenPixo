import { describe, expect, it, vi } from 'vitest';
import { assessBatch, assessGame, qualityMarkdown, type QualityEvidence } from '../lib/batch/quality.ts';
import { captureQuality, parseQualityPlan } from '../lib/batch/quality-live.ts';
import * as driver from '../lib/batch/driver.ts';

const sold = { day: 2, coins: 5, harvested: 1, inventory: [{ id: 'herb', harvest: 1, goods: 0 }], fields: [] };
const farm: QualityEvidence = {
  brief: 'Harvest', genre: 'life-sim', agent: 'local A', engine: 'phaser', seed: 123, firstPlayable: true,
  snapshots: [
    { step: 'plant', state: { planted: 1, day: 1 } },
    { step: 'sleep', state: { day: 2 } },
    { step: 'harvest', state: { harvested: 2, coins: 2 } },
    { step: 'sell', state: { ...sold, saves: 0 } },
    { step: 'save', state: { ...sold, saves: 1, loads: 0 } },
    { step: 'reset', state: { day: 1, loads: 0 } },
    { step: 'reload', state: { ...sold, loads: 1 } },
  ],
};

const story: QualityEvidence = {
  ...farm, genre: 'visual-novel', snapshots: [
    { step: 'choose', state: { choice: 1 } }, { step: 'branch', state: { branch: 1 } },
    { step: 'save', state: { branch: 1, reloads: 0 } }, { step: 'reload', state: { branch: 1, reloads: 1 } },
    { step: 'ending', state: { ended: true } },
  ],
};

describe('genre quality from game evidence', () => {
  it('does not certify the old in-memory sale rollback as a saved game', () => {
    const rollback = [
      ...farm.snapshots!.slice(0, 3),
      { step: 'sell', state: { day: 2, coins: 5, harvested: 1, inventory: [{ id: 'herb', harvest: 1 }], reloads: 0 } },
      { step: 'reload', state: { day: 99, coins: 5, harvested: 0, inventory: [], reloads: 1 } },
    ];
    const result = assessGame({ ...farm, snapshots: rollback });
    expect(result.outcomes).toMatchObject({ coreLoop: false, saveReload: false });
  });

  it('does not infer persistence from an arbitrary capture named reload', () => {
    const result = assessGame({ ...farm, loopChecks: [{ step: 'reload', path: 'coins', op: 'gt', value: 0 }] });
    expect(result.outcomes.saveReload).toBeNull();
  });

  it.each([{ day: 99 }, { inventory: [] }, { inventory: [{ id: 'berry', harvest: 1, goods: 0 }] },
    { fields: [{ id: 'herb', daysLeft: 1 }] }])('rejects a complete trace with a damaged farm %j', damage => {
    const snapshots = farm.snapshots!.map(s => s.step === 'reload' ? { ...s, state: { ...s.state, ...damage } } : s);
    expect(assessGame({ ...farm, snapshots }).outcomes).toMatchObject({ coreLoop: false, saveReload: false });
  });

  const plan = {
    brief: farm.brief, genre: farm.genre,
    playtest: { durationMs: 5000, script: farm.snapshots!.map(s => ({ capture: s.step })) },
    firstPlaytest: {
      durationMs: 2000,
      script: [{ capture: 'before' }, { key: 'Enter', press: true }, { wait: 200 }, { capture: 'plant' }],
      assertions: [{ step: 'plant', path: 'planted', op: 'increased', from: 'before' }],
    },
  };

  it('rejects a plan missing a required step before starting an agent', () => {
    expect(() => parseQualityPlan({ ...plan, playtest: { script: [{ capture: 'plant' }] } })).toThrow(/sleep/);
    expect(() => parseQualityPlan({ ...plan, modificationChecks: [{ step: 'bonus', path: 'coins', op: 'eq', value: 12 }] })).toThrow(/bonus/);
  });

  it('captures real host results and settled credits independently of agent messages', async () => {
    const row: QualityEvidence = { brief: farm.brief, genre: farm.genre, agent: farm.agent, engine: farm.engine };
    const probe = { status: 'passed', playtest: { completed: true, inputSupported: true, frames: [{}], pageErrors: [] } };
    const request = vi.spyOn(driver, 'api')
      .mockResolvedValueOnce({ ...probe, playtest: { ...probe.playtest, snapshots: [
        { step: 'before', state: { planted: 0 } }, { step: 'plant', state: { planted: 1 } },
      ] } })
      .mockResolvedValueOnce({ ...probe, playtest: { ...probe.playtest, snapshots: farm.snapshots } })
      .mockResolvedValueOnce({ budget: { spentCredits: 5, reservedCredits: 17 } });
    try {
      await captureQuality('local', 'demo', parseQualityPlan(plan), row, 'first');
      expect(request.mock.calls[0]?.[2]?.body).toMatchObject({ durationMs: 2000, assertions: plan.firstPlaytest.assertions });
      expect(row.firstPlayable).toBe(true);
      expect(assessGame(row).outcomes.coreLoop).toBeNull();
      await captureQuality('local', 'demo', parseQualityPlan(plan), row, 'final');
      expect(request.mock.calls[1]).toMatchObject(['local', '/api/projects/demo/game/playtest', { body: { assertGenre: 'life-sim' } }]);
      expect(assessGame(row).outcomes.coreLoop).toBe(true);
      expect(row.generationCredits).toBe(5);
    } finally { request.mockRestore(); }
  });

  it('keeps missing interaction evidence unknown and fails a measured action with no effect', async () => {
    const row: QualityEvidence = { brief: farm.brief, genre: farm.genre, agent: farm.agent, engine: farm.engine };
    const playtest = { completed: true, inputSupported: true, frames: [{}], pageErrors: [] };
    const request = vi.spyOn(driver, 'api')
      .mockResolvedValueOnce({ status: 'passed', playtest })
      .mockResolvedValueOnce({ status: 'passed', playtest: { ...playtest, snapshots: [
        { step: 'before', state: { planted: 0 } }, { step: 'plant', state: { planted: 0 } },
      ] } });
    try {
      await captureQuality('local', 'demo', parseQualityPlan(plan), row, 'first');
      expect(assessGame(row).outcomes.firstPlayable).toBeNull();
      await captureQuality('local', 'demo', parseQualityPlan(plan), row, 'first');
      expect(row.firstPlayable).toBe(false);
    } finally { request.mockRestore(); }
  });

  it('rejects a dedicated first probe with no action between its observations', () => {
    const firstPlaytest = { ...plan.firstPlaytest, script: [{ capture: 'before' }, { wait: 200 }, { capture: 'plant' }] };
    expect(() => parseQualityPlan({ ...plan, firstPlaytest })).toThrow(/input/i);
  });

  it('evaluates ordered gameplay and reload separately from the requested change and human review', () => {
    const judgement = assessGame({
      ...farm, modificationChecks: [{ step: 'sell', path: 'coins', op: 'eq', value: 7 }],
    });
    expect(judgement.outcomes).toEqual({
      firstPlayable: true, coreLoop: true, saveReload: true, modification: false, manualRepair: null, artConsistent: null,
    });
    expect(judgement.failures.join(' ')).toContain('Change sell coins');
    const missingReload = assessGame({ ...farm, snapshots: farm.snapshots!.slice(0, -1) });
    expect(missingReload.outcomes.coreLoop).toBe(false);
    expect(missingReload.outcomes.saveReload).toBe(false);
  });

  it('compares trials without crediting completed conversations or hiding missing evidence', () => {
    const report = assessBatch([farm,
      { brief: 'Harvest', genre: 'life-sim', agent: 'local B', engine: 'godot', seed: 123, ok: true, stagesDone: 5 },
      { ...farm, genre: 'survivors', snapshots: [], generationCredits: 2, repairAttempts: 0, elapsedMs: 1500 },
    ]);
    expect(report.genres).toHaveLength(2);
    expect(report.genres[0]!.metrics.find(m => m.metric === 'coreLoop')).toMatchObject({
      count: 1, measured: 1, missing: 1, rate: 1, meetsTarget: null,
    });
    expect(report.genres[1]!.metrics.find(m => m.metric === 'coreLoop')).toMatchObject({ count: 0, rate: 0, meetsTarget: false });
    expect(report.games[1]!.outcomes.coreLoop).toBeNull();
    expect(qualityMarkdown(report)).toContain('local A | phaser | 123 | 1.5 | 2 | 0');
  });

  it('does not pass after a runtime exception even if earlier states looked right', () => {
    expect(assessGame({ ...farm, runtimeFailure: 'game crashed' }).outcomes.coreLoop).toBe(false);
  });

  it('requires the saved branch to match the chosen branch as well as the reload', () => {
    const snapshots = story.snapshots!.map(s => s.step === 'branch' ? { ...s, state: { branch: 2 } } : s);
    expect(assessGame({ ...story, snapshots }).outcomes.saveReload).toBe(false);
    expect(assessGame(story).outcomes.saveReload).toBe(true);
  });

  it.each([farm, story])('requires a completed reload in $genre even when the values match', evidence => {
    const snapshots = evidence.snapshots!.map(s => s.step === 'reload' ? { ...s, state: { ...s.state, reloads: 0, loads: 0 } } : s);
    expect(assessGame({ ...evidence, snapshots }).outcomes).toMatchObject({ coreLoop: false, saveReload: false });
  });

  it.each([
    { inputSupported: false, console: [], status: 'passed' },
    { inputSupported: true, console: [{ level: 'error', text: 'broken' }], status: 'failed' },
    { inputSupported: true, console: [], status: 'failed' },
  ])('does not award gameplay metrics when the host failed a run ($status)', async ({ status, ...fields }) => {
    const row: QualityEvidence = { brief: farm.brief, genre: farm.genre, agent: farm.agent, engine: farm.engine };
    const request = vi.spyOn(driver, 'api')
      .mockResolvedValueOnce({ status, playtest: { ...fields, completed: true, frames: [{}], pageErrors: [],
        snapshots: farm.snapshots, assertions: { ok: status === 'passed' } } })
      .mockResolvedValueOnce({ budget: null });
    try {
      await captureQuality('local', 'demo', parseQualityPlan(plan), row, 'final');
      expect(assessGame(row).outcomes).toMatchObject({ coreLoop: false, saveReload: false });
    } finally { request.mockRestore(); }
  });

  it('checks the strict manual repair target, including its boundary', () => {
    const report = assessBatch(Array.from({ length: 10 }, (_, seed) => ({ ...farm, seed, manualRepair: seed === 0 })));
    expect(report.genres[0]!.metrics.find(m => m.metric === 'manualRepair')).toMatchObject({ rate: 0.1, meetsTarget: false });
  });

  it('refuses invalid scores or malformed observations', () => {
    for (const bad of [{ snapshots: 'ok' }, { manualRepair: 1 }, { seed: -1 }, { loopChecks: [] }, { repairAttempts: 0.5 }]) {
      expect(() => assessBatch([{ ...farm, ...bad }])).toThrow();
    }
  });
});
