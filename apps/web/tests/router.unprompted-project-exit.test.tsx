// @vitest-environment jsdom

// D5 in the 毒茶 run: mid-run, the hidden desktop window left the running chat
// for Home with no input, and nothing recorded which code moved it. The
// desktop keeps the page's warnings in its renderer log, so a project exit
// without user input warns with the route change and the stack that made it.

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigate, useRoute } from '../src/router';

function RouteProbe() {
  const route = useRoute();
  return <div data-testid="route">{route.kind}</div>;
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

function setUserActivation(isActive: boolean): void {
  Object.defineProperty(window.navigator, 'userActivation', {
    configurable: true,
    value: { isActive, hasBeenActive: true },
  });
}

const PROJECT = { kind: 'project', projectId: 'tea', conversationId: 'chat', fileName: null } as const;

describe('a route change that leaves a project without user input', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setUserActivation(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(window.navigator, 'userActivation');
  });

  it('warns with both paths and the calling code when code navigates away', async () => {
    render(<RouteProbe />);
    navigate(PROJECT);
    await flushMicrotasks();

    setUserActivation(false);
    navigate({ kind: 'home', view: 'home' });
    await flushMicrotasks();

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('[openpixo] left a project without user input (navigate)');
    expect(message).toContain('/projects/tea/conversations/chat -> /');
    expect(message).toMatch(/\n\s+at /);
  });

  it('warns when the window history moves the page out of a project', async () => {
    render(<RouteProbe />);
    navigate({ kind: 'home', view: 'projects' });
    await flushMicrotasks();
    navigate(PROJECT);
    await flushMicrotasks();

    setUserActivation(false);
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('(history) /projects/tea/conversations/chat -> /projects');
  });

  it('stays quiet for a user who just clicked, and for moves inside the project', async () => {
    render(<RouteProbe />);
    navigate(PROJECT);
    await flushMicrotasks();
    navigate({ ...PROJECT, fileName: 'src/main.ts' }, { replace: true });
    await flushMicrotasks();
    navigate({ kind: 'home', view: 'home' });
    await flushMicrotasks();

    setUserActivation(false);
    navigate(PROJECT);
    await flushMicrotasks();
    navigate({ ...PROJECT, fileName: 'README.md' }, { replace: true });
    await flushMicrotasks();

    expect(warn).not.toHaveBeenCalled();
  });
});
