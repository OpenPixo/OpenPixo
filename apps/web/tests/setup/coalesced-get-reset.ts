// The client-side GET coalescer (`src/lib/coalesced-get.ts`) keeps a
// module-level cache that briefly shares a settled result across identical
// keys. Under Vitest that cache persists across tests within a file, so a
// settled workspace read from one test could leak into the next same-key call.
// Clear it before every test so coalescing never crosses a test boundary.
import { beforeEach } from 'vitest';

import { resetCoalescedGet } from '../../src/lib/coalesced-get';


import { resetHtmlSourceSnapshotCache } from '../../src/components/html-source-snapshot-cache';
import { resetHtmlThumbnailSourceCache } from '../../src/components/html-thumbnail-source-cache';
import { resetProjectCoverSnapshots } from '../../src/lib/project-cover-cache';
import { resetThumbnailLoadGateForTests } from '../../src/lib/thumbnail-load-gate';
import { resetSharedCancellableGet } from '../../src/lib/shared-cancellable-get';
import { resetProjectRunStatusStore } from '../../src/hooks/useProjectRunStatuses';

beforeEach(async () => {
  resetCoalescedGet();
  // useWorkspaceContext keeps the last resolved context at module scope so a
  // home-view remount does not flash the signed-out state; clear it too, or a
  // signed-in context from one test would seed the next test's initial render.


  resetHtmlSourceSnapshotCache();
  resetHtmlThumbnailSourceCache();
  // The project-cover LRU snapshot and the thumbnail load gate are
  // module-level for the same remount-survival reason; reset both so covers
  // resolved in one test never satisfy (or budget-starve) the next.
  resetProjectCoverSnapshots();
  resetThumbnailLoadGateForTests();
  resetSharedCancellableGet();
  // The project run-status feed is module-level so a remounting surface reads
  // its last answer at once; clear it so one test's statuses (or spent ✓s)
  // never seed the next.
  resetProjectRunStatusStore();
  // The settings store remembers that settings were read and which changes wait.
  // Imported here, so that a file that mocks `state/config` gives the store its mock.
  (await import('../../src/state/settings-store')).resetSettingsStoreForTests();
  // Which runs the user was told about is remembered for the whole app. Imported here for
  // the same reason: a file that mocks `utils/notifications` must reach this module.
  (await import('../../src/runtime/run-notices')).resetRunNoticesForTests();
});
