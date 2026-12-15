// @vitest-environment jsdom
//
// 动态角色 (Pixo Motion) lives under 工具: the rail has no entry of its own for it, even when the
// service is available, and its pages light the Asset studio entry.

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryNavRail } from '../../src/components/EntryNavRail';
import { resetProjectRunStatusStore } from '../../src/hooks/useProjectRunStatuses';
import { I18nProvider } from '../../src/i18n';
import { refreshMotionStatus } from '../../src/providers/motion';

vi.mock('../../src/hooks/useOpenPixoAccount', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/hooks/useOpenPixoAccount')>(),
  useOpenPixoAccount: () => ({ status: { availability: 'available', signedIn: true, user: null }, loading: false, failed: false }),
  isCloudAccountAvailable: () => true,
}));

const originalFetch = globalThis.fetch;
beforeEach(async () => {
  resetProjectRunStatusStore();
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/api/motion/service') return Response.json({ available: true, signedIn: true, service: null });
    if (url.includes('/messages?')) return Response.json({ messages: [], nextCursor: null, unreadCount: 0 });
    return Response.json({ runs: [], awaitingInputProjectIds: [] });
  }) as unknown as typeof fetch;
  await refreshMotionStatus();
});
afterEach(() => {
  cleanup();
  resetProjectRunStatusStore();
  globalThis.fetch = originalFetch;
});

function rail(view: 'tools' | 'motion' | 'home') {
  render(<I18nProvider initial="en">
    <EntryNavRail view={view} onViewChange={() => {}} onNewProject={() => {}} open onOpenSettings={() => {}} recentProjects={[]}
      onOpenRecentProject={() => {}} onRenameRecentProject={() => {}} onDeleteRecentProject={async () => true} onDuplicateRecentProject={async () => {}} />
  </I18nProvider>);
}

describe('the rail and 动态角色', () => {
  it('has no 动态角色 entry; its pages light Asset studio', () => {
    rail('motion');
    expect(screen.queryByTestId('entry-nav-motion')).toBeNull();
    expect(screen.getByTestId('entry-nav-studio').getAttribute('aria-current')).toBe('page');
    cleanup();
    rail('home');
    expect(screen.getByTestId('entry-nav-studio').hasAttribute('aria-current')).toBe(false);
  });
});
