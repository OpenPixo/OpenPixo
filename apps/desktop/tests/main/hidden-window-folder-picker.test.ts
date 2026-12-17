// D5 in the 毒茶 run: the desktop window ended up on Home with its
// 「正在打开文件夹…」 button stuck. A folder picker opened as the modal of a
// window nobody can see is never answered, and the page waits for ever. A
// window that is not visible cannot have had the click that asks for a
// picker: answer it as cancelled instead.

import { afterEach, describe, expect, test, vi } from 'vitest';

import { showDirectoryPicker, type DirectoryPickerParent } from '../../src/main/runtime.js';

function windowStub(visible: boolean): DirectoryPickerParent {
  return { isDestroyed: () => false, isVisible: () => visible };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('showDirectoryPicker', () => {
  test('opens the picker on a window the user can see', async () => {
    const parent = windowStub(true);
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['C:\\Games\\Tea'] }));

    await expect(showDirectoryPicker(parent, { showOpenDialog })).resolves.toEqual({
      canceled: false,
      filePaths: ['C:\\Games\\Tea'],
    });
    expect(showOpenDialog).toHaveBeenCalledWith(parent, expect.objectContaining({
      properties: expect.arrayContaining(['openDirectory']),
    }));
  });

  test('never strands a picker on a hidden window', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const showOpenDialog = vi.fn(async () => new Promise<never>(() => undefined));

    await expect(showDirectoryPicker(windowStub(false), { showOpenDialog })).resolves.toEqual({
      canceled: true,
      filePaths: [],
    });
    expect(showOpenDialog).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      '[openpixo desktop] folder picker refused: window not visible',
      expect.objectContaining({ at: expect.any(String) }),
    );
  });

  test('keeps the parentless picker when no window owns the request', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    await showDirectoryPicker(null, { showOpenDialog });
    expect(showOpenDialog).toHaveBeenCalledWith(null, expect.any(Object));
  });
});
