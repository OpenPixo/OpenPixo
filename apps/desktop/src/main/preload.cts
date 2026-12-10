const { contextBridge, ipcRenderer } = require('electron');

import type {
  OpenPixoHostBridge,
  OpenPixoHostActionResult,
  OpenPixoHostDownloadResult,
  OpenPixoHostBrowserClearDataOptions,
  OpenPixoHostCaptureOptions,
  OpenPixoHostCaptureResult,
  OpenPixoHostFailure,
  OpenPixoHostProjectImportResult,
  OpenPixoHostProjectImportInit,
  OpenPixoHostProjectReplaceWorkingDirResult,
  OpenPixoHostPickWorkingDirResult,
  OpenPixoHostPreviewNavigationFailure,
  OpenPixoHostPreviewNavigationFailureListener,
  OpenPixoHostUpdaterActionOptions,
  OpenPixoHostUpdaterMenuLabels,
  OpenPixoHostUpdaterOpenDialogListener,
  OpenPixoHostUpdaterOpenDialogRequest,
  OpenPixoHostUpdaterStatusListener,
  OpenPixoHostUpdaterStatusSnapshot,
  OpenPixoHostUserApprovalRequest,
  OpenPixoHostUserApprovalResult,
} from '@openpixo/host';

const OPENPIXO_HOST_GLOBAL: typeof import('@openpixo/host').OPENPIXO_HOST_GLOBAL = '__pixo__';
const OPENPIXO_HOST_VERSION: typeof import('@openpixo/host').OPENPIXO_HOST_VERSION = 2;
const UPDATER_STATUS_EVENT = 'pixo:update:status-changed';
const UPDATER_OPEN_DIALOG_EVENT = 'pixo:update:open-dialog';
const APP_CONFIG_CHANGED_IPC_CHANNEL = 'pixo:app-config-changed';
const APP_CONFIG_CHANGED_EVENT = 'pixo:app-config-changed';
const PREVIEW_NAVIGATION_FAILURE_IPC_CHANNEL = 'pixo:preview-navigation-failed';

// Mirror of the argv prefix used by main's `applyOsLocaleSwitch` and
// runtime's `additionalArguments`. Duplicated literal on purpose: the
// preload bundle must not pull in `@openpixo/desktop/main` (it
// transitively requires non-electron node modules that the sandboxed
// preload can't load).
const OS_LOCALE_ARG_PREFIX = '--pixo-os-locale=';

function readOsLocaleFromArgv(): string | undefined {
  for (const arg of process.argv) {
    if (typeof arg === 'string' && arg.startsWith(OS_LOCALE_ARG_PREFIX)) {
      const value = arg.slice(OS_LOCALE_ARG_PREFIX.length);
      if (value.length === 0) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

type PrintPdfOptions = {
  deck?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null && !Array.isArray(value);
}

function reasonFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(reason: string, details?: unknown): OpenPixoHostFailure {
  return {
    ...(details === undefined ? {} : { details }),
    ok: false,
    reason,
  };
}

function actionFailure(reason: string, details?: unknown): OpenPixoHostActionResult {
  return failure(reason, details);
}

function importFailure(reason: string): OpenPixoHostProjectImportResult {
  return failure(reason);
}

function replaceWorkingDirFailure(reason: string): OpenPixoHostProjectReplaceWorkingDirResult {
  return failure(reason);
}

function normalizeProjectReplaceWorkingDirResult(input: unknown): OpenPixoHostProjectReplaceWorkingDirResult {
  if (!isRecord(input)) return failure('desktop working-dir replace returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }

  const response = input.response;
  if (!isRecord(response)) return failure('daemon working-dir response was not an object', response);
  const baseDir = typeof response.baseDir === 'string' ? response.baseDir : null;
  const entryFile =
    typeof response.entryFile === 'string' ? response.entryFile : null;
  if (baseDir == null) {
    return failure('daemon working-dir response did not include baseDir', response);
  }

  return { baseDir, entryFile, ok: true };
}

function pickWorkingDirFailure(reason: string): OpenPixoHostPickWorkingDirResult {
  return failure(reason);
}

function normalizePickWorkingDirResult(input: unknown): OpenPixoHostPickWorkingDirResult {
  if (!isRecord(input)) return failure('desktop working-dir pick returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }
  const baseDir = typeof input.baseDir === 'string' ? input.baseDir : null;
  const token = typeof input.token === 'string' ? input.token : null;
  if (baseDir == null || token == null) {
    return failure('desktop working-dir pick did not include baseDir and token', input);
  }
  return { baseDir, ok: true, token };
}

function normalizeProjectImportResult(input: unknown): OpenPixoHostProjectImportResult {
  if (!isRecord(input)) return failure('desktop import returned an invalid response', input);
  if (input.ok !== true) {
    if (input.canceled === true) return { canceled: true, ok: false };
    return failure(
      typeof input.reason === 'string' && input.reason.length > 0 ? input.reason : 'unknown failure',
      input.details,
    );
  }

  const response = input.response;
  if (!isRecord(response)) return failure('daemon import response was not an object', response);
  const project = response.project;
  const rawProjectId = isRecord(project) ? project.id : null;
  const projectId = typeof rawProjectId === 'string' ? rawProjectId : null;
  const conversationId = typeof response.conversationId === 'string' ? response.conversationId : null;
  const entryFile =
    typeof response.entryFile === 'string' || response.entryFile === null
      ? response.entryFile
      : undefined;
  if (projectId == null || conversationId == null || entryFile === undefined) {
    return failure('daemon import response did not include host project identifiers', response);
  }

  return {
    conversationId,
    entryFile,
    ok: true,
    projectId,
  };
}

// PR #974 trust boundary. The renderer no longer receives a raw
// filesystem path from the main process: `pickFolder` was deleted from
// this bridge and replaced with `pickAndImport`, which shows the
// folder picker, mints an HMAC token bound to the chosen path, and
// POSTs `/api/import/folder` from the main process — all atomically.
// The renderer only ever sees the host-owned project identifiers or a
// structured error envelope. A compromised renderer cannot name an
// arbitrary baseDir even indirectly because the picker dialog is the
// single source of paths crossing into the daemon, and it lives in the
// main process.

// Keep this file dependency-free at runtime: in sandbox: true preloads only
// the `electron` module is safe to require. The diagnostics channel name is
// duplicated from main/diagnostics.ts on purpose so the preload bundle does
// not pull in node-only modules transitively.
const DESKTOP_DIAGNOSTICS_IPC_CHANNEL = 'diagnostics:export-to-file';

type DesktopDiagnosticsExportResult =
  | { ok: true; path: string }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; message: string };

const project = {
  pickAndImport: (
    init?: OpenPixoHostProjectImportInit,
  ): Promise<OpenPixoHostProjectImportResult> =>
    ipcRenderer.invoke('dialog:pick-and-import', init ?? null)
      .then(normalizeProjectImportResult)
      .catch((error: unknown) => importFailure(reasonFromError(error))),
  pickAndReplaceWorkingDir: (projectId: string): Promise<OpenPixoHostProjectReplaceWorkingDirResult> =>
    ipcRenderer.invoke('dialog:pick-and-replace-working-dir', { projectId })
      .then(normalizeProjectReplaceWorkingDirResult)
      .catch((error: unknown) => replaceWorkingDirFailure(reasonFromError(error))),
  authorizeGameParent: (input: { baseDir: string; createParent: true }): Promise<OpenPixoHostPickWorkingDirResult> =>
    ipcRenderer.invoke('dialog:authorize-game-parent', input)
      .then(normalizePickWorkingDirResult)
      .catch((error: unknown) => pickWorkingDirFailure(reasonFromError(error))),
  pickWorkingDir: (): Promise<OpenPixoHostPickWorkingDirResult> =>
    ipcRenderer.invoke('dialog:pick-working-dir')
      .then(normalizePickWorkingDirResult)
      .catch((error: unknown) => pickWorkingDirFailure(reasonFromError(error))),
};

// The user's own money and account actions. Main signs one action for one
// project with the desktop auth secret, which never reaches the renderer.
const approval = {
  sign: async (input: OpenPixoHostUserApprovalRequest): Promise<OpenPixoHostUserApprovalResult> => {
    try {
      const result: unknown = await ipcRenderer.invoke('pixo:user-approval:sign', input);
      if (isRecord(result) && result.ok === true && typeof result.token === 'string') return { ok: true, token: result.token };
      return failure(isRecord(result) && typeof result.reason === 'string' ? result.reason : 'the approval was not signed');
    } catch (error) {
      return failure(reasonFromError(error));
    }
  },
};

const shell = {
  openExternal: async (url: string): Promise<OpenPixoHostActionResult> => {
    try {
      const opened = await ipcRenderer.invoke('shell:open-external', url);
      return opened === true
        ? { ok: true }
        : actionFailure('external URL was not opened');
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  // Reveals the named project's working directory in the OS file
  // manager. The renderer passes a project ID; the main process asks
  // the daemon for the canonical resolvedDir and forwards that path
  // (validated) to shell.openPath. For folder-imported projects, the
  // main process additionally requires `metadata.fromTrustedPicker`
  // to be true (set by the HMAC-gated import flow), so renderer code
  // cannot ask the bridge to open arbitrary local paths even
  // indirectly through legacy or future project-creation routes.
  openPath: async (projectId: string): Promise<OpenPixoHostActionResult> => {
    try {
      const result = await ipcRenderer.invoke('shell:open-path', projectId);
      if (typeof result === 'string' && result.length > 0) return actionFailure(result);
      return { ok: true };
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  // Selects one file of a project in the OS file manager. Same trust
  // boundary as openPath: the renderer names the project and a path inside
  // it; the main process resolves both and refuses paths that leave it.
  showItemInFolder: async (projectId: string, relPath: string): Promise<OpenPixoHostActionResult> => {
    try {
      const result = await ipcRenderer.invoke('shell:show-item-in-folder', projectId, relPath);
      if (typeof result === 'string' && result.length > 0) return actionFailure(result);
      return { ok: true };
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
};

const browser = {
  clearData: async (options?: OpenPixoHostBrowserClearDataOptions): Promise<OpenPixoHostActionResult> => {
    try {
      return await ipcRenderer.invoke('browser:clear-data', options ?? null);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
};

const capture = {
  page: async (options?: OpenPixoHostCaptureOptions): Promise<OpenPixoHostCaptureResult> => {
    try {
      return await ipcRenderer.invoke('pixo:capture-page', options ?? null);
    } catch (error) {
      return failure(reasonFromError(error));
    }
  },
};

let latestPreviewNavigationFailure: OpenPixoHostPreviewNavigationFailure | null = null;
const previewNavigationFailureListeners = new Set<OpenPixoHostPreviewNavigationFailureListener>();

ipcRenderer.on(PREVIEW_NAVIGATION_FAILURE_IPC_CHANNEL, (
  _event: unknown,
  failure: OpenPixoHostPreviewNavigationFailure,
): void => {
  if (
    failure == null
    || typeof failure !== 'object'
    || !Number.isSafeInteger(failure.eventId)
    || typeof failure.errorCode !== 'number'
    || !Number.isFinite(failure.occurredAtMs)
    || typeof failure.validatedUrl !== 'string'
    || (failure.frameName !== undefined && typeof failure.frameName !== 'string')
  ) return;
  latestPreviewNavigationFailure = failure;
  for (const listener of previewNavigationFailureListeners) {
    try {
      listener(failure);
    } catch {
      // A renderer listener must not prevent other active viewers from
      // receiving the same host-owned failure signal.
    }
  }
});

const preview = {
  getLatestNavigationFailure: (): OpenPixoHostPreviewNavigationFailure | null =>
    latestPreviewNavigationFailure,
  subscribeNavigationFailure: (
    listener: OpenPixoHostPreviewNavigationFailureListener,
  ): (() => void) => {
    previewNavigationFailureListeners.add(listener);
    return () => {
      previewNavigationFailureListeners.delete(listener);
    };
  },
};

function invokeUpdater(
  action: 'check' | 'clear-cache' | 'download' | 'install' | 'status',
  options?: OpenPixoHostUpdaterActionOptions,
): Promise<OpenPixoHostUpdaterStatusSnapshot> {
  return ipcRenderer.invoke(`pixo:update:${action}`, options ?? null);
}

const updater = {
  check: (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostUpdaterStatusSnapshot> =>
    invokeUpdater('check', options),
  'clear-cache': (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostUpdaterStatusSnapshot> =>
    invokeUpdater('clear-cache', options),
  download: (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostUpdaterStatusSnapshot> =>
    invokeUpdater('download', options),
  install: (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostUpdaterStatusSnapshot> =>
    invokeUpdater('install', options),
  quit: async (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostActionResult> => {
    try {
      return await ipcRenderer.invoke('pixo:update:quit', options ?? null);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  restartSafety: async (): Promise<OpenPixoHostActionResult> => {
    try {
      return await ipcRenderer.invoke('pixo:update:restart-safety');
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  setMenuLabels: async (labels: OpenPixoHostUpdaterMenuLabels): Promise<OpenPixoHostActionResult> => {
    try {
      return await ipcRenderer.invoke('pixo:update:set-menu-labels', labels);
    } catch (error) {
      return actionFailure(reasonFromError(error));
    }
  },
  status: (options?: OpenPixoHostUpdaterActionOptions): Promise<OpenPixoHostUpdaterStatusSnapshot> =>
    invokeUpdater('status', options),
  subscribe: (listener: OpenPixoHostUpdaterStatusListener): (() => void) => {
    const handler = (_event: unknown, status: OpenPixoHostUpdaterStatusSnapshot): void => {
      listener(status);
    };
    ipcRenderer.on(UPDATER_STATUS_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(UPDATER_STATUS_EVENT, handler);
    };
  },
  subscribeOpenDialog: (listener: OpenPixoHostUpdaterOpenDialogListener): (() => void) => {
    const handler = (_event: unknown, request: OpenPixoHostUpdaterOpenDialogRequest): void => {
      if (request == null || typeof request !== 'object' || typeof request.source !== 'string') return;
      listener({ source: request.source });
    };
    ipcRenderer.on(UPDATER_OPEN_DIALOG_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(UPDATER_OPEN_DIALOG_EVENT, handler);
    };
  },
};

const osLocale = readOsLocaleFromArgv();

ipcRenderer.on(APP_CONFIG_CHANGED_IPC_CHANNEL, () => {
  window.dispatchEvent(new CustomEvent(APP_CONFIG_CHANGED_EVENT));
});

const hostBridge = {
  version: OPENPIXO_HOST_VERSION,
  startup: {
    context: () => ipcRenderer.invoke('pixo:startup:context'),
    signal: (value: Parameters<NonNullable<OpenPixoHostBridge['startup']>['signal']>[0]) =>
      ipcRenderer.invoke('pixo:startup:business-ready', value),
  },
  client: {
    type: 'desktop',
    platform: process.platform,
    ...(osLocale !== undefined ? { osLocale } : {}),
  },
  appearance: {
    // Pin the native window appearance (macOS vibrancy glass material) to the
    // app theme. Fire-and-forget: the main process validates the value.
    setTheme: (theme: 'light' | 'dark' | 'system'): void =>
      ipcRenderer.send('pixo:appearance:set-theme', theme),
    // Light caption-button glyphs over the dark studio pages (Windows only).
    setWindowControlsGround: (ground: 'light' | 'dark'): void =>
      ipcRenderer.send('pixo:appearance:window-controls-ground', ground),
  },
  attention: {
    setRunning: (running: boolean): void => ipcRenderer.send('pixo:attention:set-running', running),
    request: (): void => ipcRenderer.send('pixo:attention:request'),
  },
  downloads: {
    subscribe: (listener: (result: OpenPixoHostDownloadResult) => void): (() => void) => {
      const handler = (_event: unknown, result: OpenPixoHostDownloadResult): void => {
        if (result == null || typeof result.url !== "string"
          || !["completed", "cancelled", "interrupted"].includes(result.state)) return;
        listener({ url: result.url, state: result.state });
      };
      ipcRenderer.on("pixo:download-finished", handler);
      return () => { ipcRenderer.removeListener("pixo:download-finished", handler); };
    },
  },
  approval,
  shell,
  browser,
  capture,
  preview,
  project,
  pdf: {
    print: async (html: string, nonce?: string, options?: PrintPdfOptions): Promise<OpenPixoHostActionResult> => {
      try {
        await ipcRenderer.invoke('pixo:print-pdf', html, nonce, options ?? null);
        return { ok: true };
      } catch (error) {
        return actionFailure(reasonFromError(error));
      }
    },
  },
  updater,
} satisfies OpenPixoHostBridge;

contextBridge.exposeInMainWorld(OPENPIXO_HOST_GLOBAL, hostBridge);

contextBridge.exposeInMainWorld('openPixoDesktop', {
  exportDiagnostics: (): Promise<DesktopDiagnosticsExportResult> =>
    ipcRenderer.invoke(DESKTOP_DIAGNOSTICS_IPC_CHANNEL) as Promise<DesktopDiagnosticsExportResult>,
});
