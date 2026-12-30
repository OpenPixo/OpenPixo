// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RUNTIME_CAPABILITY_MATRIX } from '@openpixo/contracts';
import { ChatComposer } from '../../src/components/ChatComposer';
import { I18nProvider } from '../../src/i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('shows the approval hint inside the composer only for unsupported runtimes and reuses the session fetch', async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => Response.json(
    input === '/api/agents/capabilities'
      ? { matrix: RUNTIME_CAPABILITY_MATRIX, runtimes: {} }
      : {},
  ));
  vi.stubGlobal('fetch', fetchMock);
  const hint = "This AI won't ask first. It changes files and runs commands right away.";
  const composer = (agentId: string, locale: 'en' | 'zh-CN' = 'en', planning = false) => (
    <I18nProvider initial={locale}>
      <ChatComposer
        agentId={agentId}
        planning={planning}
        projectId="project-1"
        projectFiles={[]}
        streaming={false}
        onEnsureProject={async () => 'project-1'}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />
    </I18nProvider>
  );
  const { rerender, unmount } = render(composer('opencode'));
  expect(await within(screen.getByTestId('chat-composer')).findByText(hint)).toBeTruthy();
  // The line says it. No greyed-out "Approvals unavailable" beside the send button as well.
  expect(screen.queryByTestId('approval-mode-picker')).toBeNull();
  // Until the plan is approved the AI cannot change anything, and all it does is ask.
  rerender(composer('opencode', 'en', true));
  expect(screen.queryByText(hint)).toBeNull();
  rerender(composer('codex'));
  expect(screen.queryByText(hint)).toBeNull();
  expect(screen.getByTestId('approval-mode-picker')).toBeTruthy();
  rerender(composer('unknown-runtime'));
  expect(screen.queryByText(hint)).toBeNull();
  unmount();
  render(composer('opencode', 'zh-CN'));
  expect(await screen.findByText('这个 AI 不会先问你，会直接修改文件、运行命令。')).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([input]) => input === '/api/agents/capabilities')).toHaveLength(1);
});
