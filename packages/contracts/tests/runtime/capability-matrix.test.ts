import { describe, expect, it } from 'vitest';
import { CAPABILITY_CELLS, RUNTIME_CAPABILITY_MATRIX } from '../../src/runtime/capability-matrix.js';

describe('runtime capability matrix', () => {
  it('fills every capability for every productized runtime with implementation evidence', () => {
    expect(Object.keys(RUNTIME_CAPABILITY_MATRIX)).toEqual(['codex', 'claude', 'opencode', 'antigravity']);
    expect(CAPABILITY_CELLS).toHaveLength(12);
    for (const cells of Object.values(RUNTIME_CAPABILITY_MATRIX)) {
      expect(Object.keys(cells).sort()).toEqual([...CAPABILITY_CELLS].sort());
      for (const cell of Object.values(cells)) {
        expect(['implemented', 'unsupported', 'unknown']).toContain(cell.state);
        if (cell.state === 'implemented') expect(cell.evidence).toBeTruthy();
      }
    }
  });

  it('says that runtimes run unattended cannot ask for approval', () => {
    // The daemon asks for approval only through Codex and Claude; every other runtime skips permissions.
    for (const id of ['opencode', 'antigravity'] as const) expect(RUNTIME_CAPABILITY_MATRIX[id].approvals.state).toBe('unsupported');
  });
});
