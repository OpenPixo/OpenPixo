import { describe, expect, it } from 'vitest';
import { waitNoteForRuntime, workerNoteForRuntime } from '../../src/runtimes/agent-work-note.js';
import { AGENT_DEFS } from '../../src/runtimes/registry.js';

/** Each runtime starts and waits for a worker with other tools. A note for the wrong one sends the agent after tools it does not have. */
describe('how each runtime waits and starts a worker', () => {
  it.each([
    ['codex', 'spawn_agent', 'write_stdin'],
    ['claude', 'run_in_background: true', 'timeout: 300000'],
    ['opencode', 'subagent_type: "general"', 'timeout: 300000'],
    ['openpixo-agent', 'subagent_type: "general"', 'timeout: 300000'],
    ['byok-opencode', 'subagent_type: "general"', 'timeout: 300000'],
    ['antigravity', 'invoke_subagent', 'WaitMsBeforeAsync'],
  ])('%s', (id, worker, wait) => {
    const streamFormat = AGENT_DEFS.find((def) => def.id === id)?.streamFormat;
    expect(workerNoteForRuntime(id, streamFormat)).toContain(worker);
    expect(waitNoteForRuntime(id, streamFormat)).toContain(wait);
  });

  // 龙骨城, 2026-12-28: "agent path `/root/checker` already exists". The second round of changes got no checker.
  it('tells Codex how to name the next worker of a conversation', () => {
    expect(workerNoteForRuntime('codex', undefined)).toContain('`checker_2`');
  });

  it('leaves no shipped runtime without one', () => {
    expect(AGENT_DEFS.filter((def) => !workerNoteForRuntime(def.id, def.streamFormat)).map((def) => def.id)).toEqual([]);
  });

  it('says nothing for a runtime it does not know, or one that only writes text', () => {
    expect(workerNoteForRuntime('something-else', undefined)).toBeNull();
    expect(waitNoteForRuntime('codex', 'plain')).toBeNull();
    expect(workerNoteForRuntime(null, undefined)).toBeNull();
  });
});
