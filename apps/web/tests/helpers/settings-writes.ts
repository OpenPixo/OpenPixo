import { vi } from 'vitest';

/** The settings the page sent to the daemon, oldest first. The test stubs `fetch` with a `vi.fn()`. */
export function settingsWrites(): Record<string, unknown>[] {
  return vi.mocked(fetch).mock.calls
    .filter(([url, init]) => url === '/api/app-config' && init?.method === 'PUT')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}
