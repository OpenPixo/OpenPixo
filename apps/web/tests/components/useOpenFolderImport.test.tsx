// @vitest-environment jsdom

import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

vi.mock('@openpixo/host', () => ({
  isOpenPixoHostAvailable: () => true,
  pickAndImportHostProject: vi.fn(),
}));



import { pickAndImportHostProject } from '@openpixo/host';


afterEach(() => {
  cleanup();
  vi.mocked(pickAndImportHostProject).mockReset();
});



import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useOpenFolderImport } from '../../src/components/useOpenFolderImport';
import { en } from '../../src/i18n/locales/en';

it("says Godot's own folder is not a game instead of a bare failure", async () => {
  vi.mocked(pickAndImportHostProject).mockResolvedValue({
    ok: false, reason: 'import failed',
    details: { error: { code: 'ENGINE_INSTALL_FOLDER', message: 'this is the Godot program folder, not a game' } },
  });
  const { result } = renderHook(() => useOpenFolderImport({ onImportFolderResponse: vi.fn() }));
  await act(async () => { await result.current.openFolder(); });
  expect(result.current.error?.message).toBe(en['home.openFolderEngineInstall']);
});

it('keeps the generic message for other import failures', async () => {
  vi.mocked(pickAndImportHostProject).mockResolvedValue({ ok: false, reason: 'import failed', details: { error: { code: 'BAD_REQUEST', message: 'folder not found' } } });
  const { result } = renderHook(() => useOpenFolderImport({ onImportFolderResponse: vi.fn() }));
  await act(async () => { await result.current.openFolder(); });
  expect(result.current.error?.message).toBe(en['home.openFolderFailed']);
});

it('says why a hidden or system folder is refused and what to do', async () => {
  vi.mocked(pickAndImportHostProject).mockResolvedValue({ ok: false, reason: 'import failed', details: { error: { code: 'PROTECTED_FOLDER', message: 'cannot use a system or credential directory as a project root' } } });
  const { result } = renderHook(() => useOpenFolderImport({ onImportFolderResponse: vi.fn() }));
  await act(async () => { await result.current.openFolder(); });
  expect(result.current.error?.message).toBe(en['home.openFolderProtected']);
});
