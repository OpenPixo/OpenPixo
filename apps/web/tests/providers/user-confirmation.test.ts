import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMockOpenPixoHost } from '@openpixo/host/testing';
import {
  BUSY_RETRY_MS,
  answerUserConfirmationRefusal,
  confirmAsUser,
  getUserConfirmationState,
  resetUserConfirmationsForTests,
} from '../../src/providers/user-confirmation';
import { withUserConfirmations } from '../../src/providers/host-approvals';
import { fetchAsUser } from '../../src/providers/user-approval';

/**
 * Outside the desktop app a protected request waits on a native Yes/No box the
 * daemon opens. The page says so while it waits, and a refusal shows the daemon's
 * reason with a retry, for every screen through this one helper.
 */
const refused = (reason = 'timeout', message = 'The OpenPixo system dialog was not answered within 60 seconds.') =>
  Response.json({ error: { code: 'USER_APPROVAL_INVALID', message, details: { reason } } }, { status: 403 });
const ok = () => Response.json({ ok: true });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => resetUserConfirmationsForTests());
afterEach(() => { vi.unstubAllGlobals(); resetUserConfirmationsForTests(); });

describe('confirmAsUser', () => {
  it('says it is waiting for the system dialog until the daemon answers', async () => {
    const answer = deferred<Response>();
    const result = confirmAsUser(() => answer.promise);
    await settle();
    expect(getUserConfirmationState().waiting).toBe(true);
    answer.resolve(ok());
    expect((await result).status).toBe(200);
    expect(getUserConfirmationState()).toEqual({ waiting: false, refusal: null });
  });

  it('shows the daemon reason on a refusal and sends again on retry', async () => {
    const send = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(refused()).mockResolvedValueOnce(ok());
    const result = confirmAsUser(send);
    await vi.waitFor(() => expect(getUserConfirmationState().refusal).toMatchObject({
      reason: 'timeout', message: 'The OpenPixo system dialog was not answered within 60 seconds.',
    }));
    expect(getUserConfirmationState().waiting).toBe(false);
    answerUserConfirmationRefusal(true);
    expect((await result).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect(getUserConfirmationState().refusal).toBeNull();
  });

  it('hands the refusal to the caller when the user cancels', async () => {
    const result = confirmAsUser(async () => refused('denied', 'You chose No in the OpenPixo system dialog.'));
    await vi.waitFor(() => expect(getUserConfirmationState().refusal?.reason).toBe('denied'));
    answerUserConfirmationRefusal(false);
    const response = await result;
    expect(response.status).toBe(403);
    expect((await response.json()).error.message).toBe('You chose No in the OpenPixo system dialog.');
  });

  it('keeps a refusal from an older daemon readable without a reason code', async () => {
    const result = confirmAsUser(async () => Response.json({ error: { code: 'USER_APPROVAL_INVALID', message: 'Confirm this action in the OpenPixo system dialog, or use the desktop app.' } }, { status: 403 }));
    await vi.waitFor(() => expect(getUserConfirmationState().refusal).toMatchObject({
      reason: null, message: 'Confirm this action in the OpenPixo system dialog, or use the desktop app.',
    }));
    answerUserConfirmationRefusal(false);
    await result;
  });

  it('leaves other errors to the caller', async () => {
    const response = await confirmAsUser(async () => Response.json({ error: { code: 'RUN_ACTIVE', message: 'busy' } }, { status: 409 }));
    expect(response.status).toBe(409);
    expect(getUserConfirmationState().refusal).toBeNull();
  });

  it('never holds one request behind another that is slow to answer', async () => {
    const slow = deferred<Response>();
    void confirmAsUser(() => slow.promise);
    const quick = vi.fn(async () => ok());
    expect((await confirmAsUser(quick)).status).toBe(200);
    expect(getUserConfirmationState().waiting).toBe(true);
    slow.resolve(ok());
    await settle();
    expect(getUserConfirmationState().waiting).toBe(false);
  });

  it('sends again by itself while another system dialog is open, without asking the user', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn<() => Promise<Response>>()
        .mockResolvedValueOnce(refused('busy', 'Another OpenPixo system dialog is still waiting for an answer.'))
        .mockResolvedValueOnce(refused('busy', 'Another OpenPixo system dialog is still waiting for an answer.'))
        .mockResolvedValueOnce(ok());
      const result = confirmAsUser(send);
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenCalledTimes(1);
      expect(getUserConfirmationState()).toEqual({ waiting: true, refusal: null });
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
      expect((await result).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(3);
      expect(getUserConfirmationState()).toEqual({ waiting: false, refusal: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the user once the other dialog has stayed open longer than any dialog can', async () => {
    vi.useFakeTimers();
    try {
      const result = confirmAsUser(async () => refused('busy', 'Another OpenPixo system dialog is still waiting for an answer.'));
      await vi.advanceTimersByTimeAsync(70_000);
      expect(getUserConfirmationState().refusal?.reason).toBe('busy');
      answerUserConfirmationRefusal(false);
      expect((await result).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks about two refusals one after the other, and answers each its own', async () => {
    const first = confirmAsUser(async () => refused('denied', 'first'));
    const second = confirmAsUser(async () => refused('timeout', 'second'));
    await vi.waitFor(() => expect(getUserConfirmationState().refusal?.message).toBe('first'));
    answerUserConfirmationRefusal(false);
    expect((await first).status).toBe(403);
    await vi.waitFor(() => expect(getUserConfirmationState().refusal?.message).toBe('second'));
    answerUserConfirmationRefusal(false);
    expect((await second).status).toBe(403);
    expect(getUserConfirmationState().refusal).toBeNull();
  });

  it('drops a refusal prompt when the caller gives up', async () => {
    const controller = new AbortController();
    const result = confirmAsUser(async () => refused(), { signal: controller.signal });
    await vi.waitFor(() => expect(getUserConfirmationState().refusal).not.toBeNull());
    controller.abort();
    expect((await result).status).toBe(403);
    expect(getUserConfirmationState().refusal).toBeNull();
  });
});

describe('the browser transport', () => {
  const app = new URL('http://127.0.0.1:4000/');

  it('tracks a protected route and re-sends the same body on retry', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(refused()).mockResolvedValueOnce(ok());
    const wrapped = withUserConfirmations(send, app);
    const body = JSON.stringify({ templateId: 'phaser3-vite' });
    const result = wrapped('/api/projects/game-from-template', { method: 'POST', body });
    await vi.waitFor(() => expect(getUserConfirmationState().refusal?.action).toBe('project-create'));
    answerUserConfirmationRefusal(true);
    expect((await result).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![1]).toMatchObject({ method: 'POST', body });
  });

  it('leaves reads, other routes and other origins alone', async () => {
    const send = vi.fn<typeof fetch>(async () => refused());
    const wrapped = withUserConfirmations(send, app);
    await wrapped('/api/projects/Reef/files');
    await wrapped('/api/game-templates');
    await wrapped('https://example.com/api/projects', { method: 'POST' });
    expect(getUserConfirmationState().refusal).toBeNull();
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('fetchAsUser', () => {
  it('waits on the system dialog in a browser, once, even through the browser transport', async () => {
    const answer = deferred<Response>();
    const send = vi.fn<typeof fetch>(() => answer.promise);
    vi.stubGlobal('fetch', withUserConfirmations(send, new URL('http://localhost/')));
    const result = fetchAsUser({ action: 'game-plan-approve', projectId: 'p1' }, '/api/projects/p1/game-plan/approve', { method: 'POST', body: '{}' });
    await settle();
    expect(getUserConfirmationState().waiting).toBe(true);
    answer.resolve(refused());
    await vi.waitFor(() => expect(getUserConfirmationState().refusal?.action).toBe('game-plan-approve'));
    answerUserConfirmationRefusal(false);
    expect((await result).status).toBe(403);
    expect(send).toHaveBeenCalledOnce();
  });

  it('signs in the desktop app and does not wait on a system dialog', async () => {
    vi.stubGlobal('window', new EventTarget());
    const restore = installMockOpenPixoHost({ host: { approval: { sign: async () => ({ ok: true as const, token: 'proof' }) } } });
    try {
      const send = vi.fn<typeof fetch>(async () => refused());
      vi.stubGlobal('fetch', send);
      const response = await fetchAsUser({ action: 'art-approve', projectId: 'p1' }, '/api/projects/p1/art-budget/approve', { method: 'POST' });
      expect(response.status).toBe(403);
      expect(new Headers(send.mock.calls[0]![1]?.headers).get('x-pixo-user-approval')).toBe('proof');
      expect(getUserConfirmationState()).toEqual({ waiting: false, refusal: null });
    } finally {
      restore();
    }
  });
});
