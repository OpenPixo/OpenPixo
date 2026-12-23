import type {
  StoreCatalogQuery, StoreCatalogResponse, StoreInstallRequest, StoreInstallResponse, StoreItemDetail,
  StorePurchaseRequest, StorePurchaseResponse, UserApprovalSignRequest,
} from '@openpixo/contracts';
import { fetchAsUser } from '../providers/user-approval';
import { navigate } from '../router';

export const WORKSHOP_KINDS = ['skill', 'mcp', 'project-template', 'asset-pack'] as const;
export type WorkshopKind = typeof WORKSHOP_KINDS[number];

export function isWorkshopItem<T extends { kind: string }>(item: T): item is T & { kind: WorkshopKind } {
  return WORKSHOP_KINDS.some(kind => kind === item.kind);
}

export function isGenerateKind(kind: string): boolean {
  return kind === 'style' || kind === 'recipe' || kind === 'character-card';
}

interface WorkshopProject { id: string; name: string; updatedAt?: number | string; createdAt?: number | string }

export function mostRecentStoreProject<T extends WorkshopProject>(projects: T[]): T | undefined {
  return projects.reduce<T | undefined>((latest, project) => {
    if (!latest) return project;
    const updatedValue = project.updatedAt ?? project.createdAt;
    const updated = typeof updatedValue === 'number' ? updatedValue : Date.parse(updatedValue ?? '') || 0;
    const previousValue = latest.updatedAt ?? latest.createdAt;
    const previous = typeof previousValue === 'number' ? previousValue : Date.parse(previousValue ?? '') || 0;
    return updated > previous ? project : latest;
  }, undefined);
}

/** Opens 生成, with this game picked when one is given. */
export function openGenerate(projectId?: string, replace = false): void {
  navigate({ kind: 'home', view: 'generate', ...(projectId ? { generateProjectId: projectId } : {}) }, { replace });
}

/** A failed Workshop request, carrying the daemon's error code so the UI can pick a state instead of parsing text. */
export class StoreRequestError extends Error {
  /** `credits` is the item's price now, with STORE_PRICE_CHANGED. */
  constructor(message: string, readonly code: string | null, readonly status: number, readonly credits?: number) {
    super(message);
    this.name = 'StoreRequestError';
  }
}

export function storeErrorCode(error: unknown): string | null {
  return error instanceof StoreRequestError ? error.code : null;
}

async function storeRequest<T>(route: string, body?: StoreInstallRequest | StorePurchaseRequest, approval?: UserApprovalSignRequest, signal?: AbortSignal): Promise<T> {
  const init: RequestInit | undefined = body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : signal ? { signal } : undefined;
  const response = approval ? await fetchAsUser(approval, route, init) : await fetch(route, init);
  const result = await response.json().catch(() => null) as { error?: { code?: unknown; message?: unknown; details?: { credits?: unknown } } | string } | null;
  if (!response.ok) {
    const error = typeof result?.error === 'object' ? result.error : undefined;
    const message = typeof error?.message === 'string' ? error.message
      : typeof result?.error === 'string' ? result.error : 'Request failed (' + response.status + ')';
    const credits = error?.details?.credits;
    throw new StoreRequestError(message, typeof error?.code === 'string' ? error.code : null, response.status, typeof credits === 'number' ? credits : undefined);
  }
  return result as T;
}

export function fetchStoreCatalog(query: StoreCatalogQuery, locale?: string, signal?: AbortSignal): Promise<StoreCatalogResponse> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  if (locale) params.set('locale', locale);
  return storeRequest('/api/store/catalog' + (params.size ? '?' + params : ''), undefined, undefined, signal);
}

export function fetchStoreItem(name: string, locale?: string, signal?: AbortSignal): Promise<StoreItemDetail> {
  return storeRequest('/api/store/items/' + encodeURIComponent(name) + (locale ? '?locale=' + encodeURIComponent(locale) : ''), undefined, undefined, signal);
}

export function installStoreItem(body: StoreInstallRequest): Promise<StoreInstallResponse> {
  return storeRequest('/api/store/install', body);
}

/** Spends credits on a paid item: `expectedCredits`, the price the user saw, or nothing at all. */
export async function purchaseStoreItem(body: StorePurchaseRequest): Promise<StorePurchaseResponse> {
  return storeRequest('/api/store/purchase', body, { action: 'store-purchase', projectId: null });
}
