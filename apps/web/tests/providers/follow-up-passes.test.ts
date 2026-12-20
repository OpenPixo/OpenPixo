import { afterEach, describe, expect, it, vi } from 'vitest';
import { FOLLOW_UP_PASS_HEADER, FOLLOW_UP_PASS_INVALID, type NewGameFollowUpPasses } from '@openpixo/contracts';
import { withUserConfirmations } from '../../src/providers/host-approvals';
import { forgetFollowUpPassesForTests, holdFollowUpPasses } from '../../src/providers/follow-up-passes';
import { resetUserConfirmationsForTests } from '../../src/providers/user-confirmation';

// Outside the desktop app the browser transport sends each follow-up of a new
// game with the pass the daemon made for it, and nothing else.

const grant = (passes: NewGameFollowUpPasses['passes'], expiresAt = new Date(Date.now() + 180_000).toISOString()): NewGameFollowUpPasses =>
  ({ projectId: 'Reef', expiresAt, passes });

function browser(answer: (init: RequestInit) => Response = () => new Response('{}')) {
  const send = vi.fn<typeof fetch>(async (_input, init) => answer(init ?? {}));
  const fetch = withUserConfirmations(send, new URL('http://127.0.0.1:7456/'));
  const passOf = (call: number) => new Headers(send.mock.calls[call]![1]?.headers).get(FOLLOW_UP_PASS_HEADER);
  return { send, fetch, passOf };
}

const run = (projectId: string) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) });

afterEach(() => {
  forgetFollowUpPassesForTests();
  resetUserConfirmationsForTests();
});

describe('follow-up passes in the browser transport', () => {
  it('sends each pass once, with the request it was made for', async () => {
    holdFollowUpPasses(grant([
      { action: 'project-write', token: 'upload-1' },
      { action: 'store-install', item: 'openpixo/city-night', token: 'pack' },
      { action: 'motion-install', item: 'char_sora01', token: 'sora' },
      { action: 'agent-start', token: 'first-message' },
    ]));
    const { fetch, passOf } = browser();
    await fetch('/api/projects/Reef/files', { method: 'POST', body: new FormData() });
    await fetch('/api/projects/Reef/files', { method: 'POST', body: new FormData() });
    await fetch('/api/store/install', { method: 'POST', body: JSON.stringify({ name: 'OpenPixo/City-Night', projectId: 'Reef' }) });
    await fetch('/api/motion/characters/char_sora01/install', { method: 'POST', body: JSON.stringify({ projectId: 'Reef' }) });
    await fetch('/api/runs', run('Reef'));
    expect([0, 1, 2, 3, 4].map(passOf)).toEqual(['upload-1', null, 'pack', 'sora', 'first-message']);
  });

  it('gives no pass to another game, another item, another action or a delete', async () => {
    holdFollowUpPasses(grant([
      { action: 'project-write', token: 'upload' },
      { action: 'store-install', item: 'openpixo/city-night', token: 'pack' },
      { action: 'game-setup', token: 'setup' },
    ]));
    const { fetch, passOf } = browser();
    await fetch('/api/projects/Other/files', { method: 'POST', body: new FormData() });
    await fetch('/api/store/install', { method: 'POST', body: JSON.stringify({ name: 'openpixo/forest', projectId: 'Reef' }) });
    await fetch('/api/projects/Reef/files/art', { method: 'DELETE' });
    await fetch('/api/projects/Reef/raw/src/main.ts', { method: 'PUT', body: 'x' });
    await fetch('/api/store/purchase', { method: 'POST', body: JSON.stringify({ name: 'openpixo/city-night' }) });
    expect([0, 1, 2, 3, 4].map(passOf)).toEqual([null, null, null, null, null]);
  });

  it('ends the game’s other passes when the first message starts the agent', async () => {
    holdFollowUpPasses(grant([{ action: 'agent-start', token: 'first-message' }, { action: 'game-setup', token: 'setup' }]));
    const { fetch, passOf } = browser();
    await fetch('/api/runs', run('Reef'));
    await fetch('/api/projects/Reef/game-setup', { method: 'PUT', body: '{}' });
    await fetch('/api/runs', run('Reef'));
    expect([0, 1, 2].map(passOf)).toEqual(['first-message', null, null]);
  });

  it('drops passes once they expire', async () => {
    holdFollowUpPasses(grant([{ action: 'game-setup', token: 'setup' }], new Date(Date.now() - 1).toISOString()));
    const { fetch, passOf } = browser();
    await fetch('/api/projects/Reef/game-setup', { method: 'PUT', body: '{}' });
    expect(passOf(0)).toBeNull();
  });

  it('sends the request again without the pass when the daemon refuses it, so the system dialog asks', async () => {
    holdFollowUpPasses(grant([{ action: 'game-setup', token: 'setup' }]));
    const { fetch, send, passOf } = browser(init => new Headers(init.headers).has(FOLLOW_UP_PASS_HEADER)
      ? new Response(JSON.stringify({ error: { code: FOLLOW_UP_PASS_INVALID, message: 'expired' } }), { status: 403 })
      : new Response('{"setup":{}}'));
    const response = await fetch('/api/projects/Reef/game-setup', { method: 'PUT', body: '{}' });
    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect([passOf(0), passOf(1)]).toEqual(['setup', null]);
  });
});
