import type { OpenPixoUpgradePaymentRequest, OpenPixoUpgradePaymentResponse, UserApprovalSignRequest } from '@openpixo/contracts';
import type {
  ExchangeRatesResponse,
  OpenPixoAgentCatalogResponse,
  CreateOpenPixoCheckoutResponse,
  GoogleSignInAttemptResponse,
  OpenPixoAccountErrorCode,
  OpenPixoAccountStatus,
  OpenPixoBillingPortalResponse,
  OpenPixoCatalogResponse,
  OpenPixoCheckoutPaymentMethod,
  OpenPixoCreditsSummary,
  OpenPixoLedgerResponse,
  OpenPixoPlanChangeQuote,
  OpenPixoPlanChangeResponse,
  RedeemOpenPixoCodeResponse,
  StartEmailSignInResponse,
  StartGoogleSignInResponse,
} from '@openpixo/contracts';
import { OPENPIXO_ACCOUNT_ERROR_CODES } from '@openpixo/contracts';
import { fetchAsUser } from './user-approval';

/**
 * Daemon client for the OpenPixo account and credits routes. The daemon holds
 * the cloud session; this module only ever sees account status, balances and
 * one-shot URLs to open in the system browser.
 */
export class OpenPixoAccountRequestError extends Error {
  constructor(
    message: string,
    /** Known account error code, or null for transport/unknown failures. */
    readonly code: OpenPixoAccountErrorCode | null,
    readonly status: number,
    readonly retryAfterSec?: number,
    /** The cloud answered with a failure, so the connection is fine. */
    readonly reason?: 'service',
  ) {
    super(message);
    this.name = 'OpenPixoAccountRequestError';
  }
}

const KNOWN_CODES = new Set<string>(OPENPIXO_ACCOUNT_ERROR_CODES);

export function accountErrorCode(error: unknown): OpenPixoAccountErrorCode | null {
  return error instanceof OpenPixoAccountRequestError ? error.code : null;
}

/** `approval`: one of the user's own actions (`fetchAsUser`). */
async function request<T>(url: string, init?: RequestInit, approval?: UserApprovalSignRequest): Promise<T> {
  const sent: RequestInit = { cache: 'no-store', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : {} };
  const response = approval ? await fetchAsUser(approval, url, sent) : await fetch(url, sent);
  const body = await response.json().catch(() => null) as
    | { error?: { code?: unknown; message?: unknown; retryAfterSec?: unknown; reason?: unknown } }
    | null;
  if (!response.ok) {
    const error = body?.error;
    const code = typeof error?.code === 'string' && KNOWN_CODES.has(error.code)
      ? error.code as OpenPixoAccountErrorCode
      : null;
    const message = typeof error?.message === 'string' ? error.message : `HTTP ${response.status}`;
    const retryAfterSec = typeof error?.retryAfterSec === 'number' && Number.isFinite(error.retryAfterSec)
      ? Math.max(0, Math.ceil(error.retryAfterSec))
      : undefined;
    throw new OpenPixoAccountRequestError(message, code, response.status, retryAfterSec, error?.reason === 'service' ? 'service' : undefined);
  }
  if (body === null) throw new OpenPixoAccountRequestError('Invalid response', null, response.status);
  return body as T;
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body ?? {}),
});

/**
 * Reads account status. A daemon that answers the read itself with
 * `ACCOUNT_NOT_CONFIGURED` / `ACCOUNT_SECURE_STORAGE_UNAVAILABLE` is reporting
 * availability, not failing, so both map onto the status shape.
 */
export async function fetchOpenPixoAccount(signal?: AbortSignal): Promise<OpenPixoAccountStatus> {
  try {
    return await request<OpenPixoAccountStatus>('/api/openpixo/account', { signal });
  } catch (error) {
    const code = accountErrorCode(error);
    if (code === 'ACCOUNT_NOT_CONFIGURED') return { availability: 'not_configured', signedIn: false, user: null };
    if (code === 'ACCOUNT_SECURE_STORAGE_UNAVAILABLE') {
      return { availability: 'secure_storage_unavailable', signedIn: false, user: null };
    }
    throw error;
  }
}

export function startEmailSignIn(email: string) {
  return request<StartEmailSignInResponse>('/api/openpixo/account/email/start', post({ email }));
}

export function verifyEmailSignIn(email: string, code: string) {
  return request<OpenPixoAccountStatus>('/api/openpixo/account/email/verify', post({ email, code }));
}

export function startGoogleSignIn() {
  return request<StartGoogleSignInResponse>('/api/openpixo/account/google/start', post());
}

export function fetchGoogleSignInAttempt(attemptId: string, signal?: AbortSignal) {
  return request<GoogleSignInAttemptResponse>(
    `/api/openpixo/account/google/attempts/${encodeURIComponent(attemptId)}`,
    { signal },
  );
}

export function signOutOpenPixo() {
  return request<OpenPixoAccountStatus>('/api/openpixo/account/sign-out', post());
}

export function fetchOpenPixoCredits(signal?: AbortSignal) {
  return request<OpenPixoCreditsSummary>('/api/openpixo/credits', { signal });
}

export function fetchOpenPixoLedger(options: { limit?: number; cursor?: string | null } = {}, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.cursor) params.set('cursor', options.cursor);
  const query = params.toString();
  return request<OpenPixoLedgerResponse>(`/api/openpixo/credits/ledger${query ? `?${query}` : ''}`, { signal });
}

export function fetchOpenPixoCatalog(signal?: AbortSignal) {
  return request<OpenPixoCatalogResponse>('/api/openpixo/credits/catalog', { signal });
}

/** The hosted agent models and their prices; the cloud may refuse it before sign-in. */
export function fetchOpenPixoAgentModels(signal?: AbortSignal) {
  return request<OpenPixoAgentCatalogResponse>('/api/openpixo/agent/models', { signal });
}

/** Daily reference rates for local price estimates (display only). */
export function fetchExchangeRates(signal?: AbortSignal) {
  return request<ExchangeRatesResponse>('/api/exchange-rates', { signal });
}

export function createOpenPixoCheckout(sku: string, paymentMethod?: OpenPixoCheckoutPaymentMethod) {
  return request<CreateOpenPixoCheckoutResponse>('/api/openpixo/credits/checkout', post({
    sku,
    ...(paymentMethod ? { paymentMethod } : {}),
  }));
}

export async function redeemOpenPixoCode(code: string) {
  return request<RedeemOpenPixoCodeResponse>('/api/openpixo/credits/redeem', post({ code }), { action: 'account-redeem', projectId: null });
}

export function createOpenPixoBillingPortal() {
  return request<OpenPixoBillingPortalResponse>('/api/openpixo/credits/portal', post());
}

export function previewOpenPixoPlanChange(sku: string, signal?: AbortSignal) {
  return request<OpenPixoPlanChangeQuote>('/api/openpixo/credits/plan-change/preview', { ...post({ sku }), signal });
}

/** An upgrade can collect payment, so `expectedChargeMinor` must be what the user just agreed to. */
export async function applyOpenPixoPlanChange(sku: string, expectedChargeMinor: number) {
  return request<OpenPixoPlanChangeResponse>('/api/openpixo/credits/plan-change', post({ sku, expectedChargeMinor }),
    { action: 'account-plan-change', projectId: null });
}

/** Abandons an upgrade waiting for verification, or undoes a pending downgrade. */
export async function cancelOpenPixoPlanChange() {
  return request<OpenPixoPlanChangeResponse>('/api/openpixo/credits/plan-change/cancel', post(), { action: 'account-plan-change', projectId: null });
}

export async function fetchOpenPixoUpgradePayment(input: OpenPixoUpgradePaymentRequest) {
  const result = await request<OpenPixoUpgradePaymentResponse>('/api/openpixo/credits/plan-change/payment', post(input),
    { action: 'account-upgrade-payment', projectId: null });
  return result.url;
}
