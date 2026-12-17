// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserConfirmationHost } from '../../src/components/UserConfirmationHost';
import { confirmAsUser, resetUserConfirmationsForTests } from '../../src/providers/user-confirmation';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';

const localeState = vi.hoisted(() => ({ locale: 'en' as 'en' | 'zh-CN' }));
function translate(key: keyof typeof en, vars?: Record<string, string>) {
  const dict = localeState.locale === 'zh-CN' ? zhCN : en;
  return dict[key].replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? `{${name}}`);
}
vi.mock('../../src/i18n', () => ({ useT: () => translate, useI18n: () => ({ t: translate, locale: localeState.locale }) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const refused = (reason: string, message: string) =>
  Response.json({ error: { code: 'USER_APPROVAL_INVALID', message, details: { reason } } }, { status: 403 });

beforeEach(() => { localeState.locale = 'en'; resetUserConfirmationsForTests(); });
afterEach(() => { cleanup(); resetUserConfirmationsForTests(); });

describe('UserConfirmationHost', () => {
  it('tells the user to answer the OpenPixo system dialog while a request waits on it', async () => {
    localeState.locale = 'zh-CN';
    render(<UserConfirmationHost />);
    const answer = deferred<Response>();
    let result!: Promise<Response>;
    act(() => { result = confirmAsUser(() => answer.promise); });
    const notice = await screen.findByTestId('user-confirmation-waiting');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain(zhCN['approval.waiting.title']);
    expect(notice.textContent).toContain(zhCN['approval.waiting.body']);
    await act(async () => { answer.resolve(Response.json({ ok: true })); await result; });
    expect(screen.queryByTestId('user-confirmation-waiting')).toBeNull();
  });

  it('shows why a confirmation failed, with the daemon reason, and retries', async () => {
    render(<UserConfirmationHost />);
    const send = vi.fn<() => Promise<Response>>()
      .mockResolvedValueOnce(refused('timeout', 'The OpenPixo system dialog was not answered within 60 seconds.'))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    let result!: Promise<Response>;
    act(() => { result = confirmAsUser(send, { action: 'project-create' }); });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(en['approval.refused.timeout']);
    // The same words as the system dialog's own line for the request.
    expect(dialog.textContent).toContain('Request: project create');
    expect(dialog.textContent).toContain('The OpenPixo system dialog was not answered within 60 seconds.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['approval.refused.retry'] })); });
    expect((await result).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('gives the refusal back to the screen that asked when the user cancels', async () => {
    render(<UserConfirmationHost />);
    let result!: Promise<Response>;
    act(() => { result = confirmAsUser(async () => refused('denied', 'You chose No in the OpenPixo system dialog.')); });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(en['approval.refused.denied']);
    fireEvent.click(screen.getByRole('button', { name: en['common.cancel'] }));
    await waitFor(async () => expect((await result).status).toBe(403));
  });
});
