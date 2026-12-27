// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

import { claimApprovalNotice } from '../../src/runtime/run-notices';

// In a browser, a click on a system notice loads the page again.
it('does not tell the same request again after the page was loaded again', async () => {
  expect(claimApprovalNotice('run-1', 1_000)).toBe(true);
  expect(claimApprovalNotice('run-1', 1_000)).toBe(false);
  vi.resetModules();
  const reloaded = await import('../../src/runtime/run-notices');
  expect(reloaded.claimApprovalNotice('run-1', 1_000)).toBe(false);
  expect(reloaded.claimApprovalNotice('run-1', 1_001)).toBe(true);
  expect(reloaded.claimApprovalNotice('run-2', 1_000)).toBe(true);
});
