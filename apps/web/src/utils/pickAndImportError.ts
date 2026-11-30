import type { OpenPixoHostProjectImportResult } from '@openpixo/host';

/**
 * Best-effort flattening of the `details` field that the
 * pickAndImport main-process handler attaches when the daemon returned
 * a structured error envelope (PR #974 round-4 mrcfps). Daemon errors
 * carry `error.message` and sometimes nested `error.details.reason`;
 * we surface the most operator-actionable string we can find without
 * over-coupling to any particular error code.
 */
export function formatPickAndImportErrorDetails(details: unknown): string | undefined {
  if (typeof details === 'string' && details.length > 0) return details;
  if (details == null || typeof details !== 'object') return undefined;
  const record = details as Record<string, unknown>;
  const error = record.error;
  if (error != null && typeof error === 'object') {
    const errRecord = error as Record<string, unknown>;
    const message = errRecord.message;
    const nestedDetails = errRecord.details;
    if (typeof message === 'string' && message.length > 0) {
      if (nestedDetails != null && typeof nestedDetails === 'object') {
        const nestedReason = (nestedDetails as Record<string, unknown>).reason;
        if (typeof nestedReason === 'string' && nestedReason.length > 0) {
          return `${message} (${nestedReason})`;
        }
      }
      return message;
    }
  }
  return undefined;
}

/** The daemon's error code inside a pickAndImport failure's `details`, when it sent one. */
export function pickAndImportErrorCode(result: OpenPixoHostProjectImportResult): string | undefined {
  const details = 'details' in result ? result.details : undefined;
  if (details == null || typeof details !== 'object') return undefined;
  const error = (details as Record<string, unknown>).error;
  const code = error != null && typeof error === 'object' ? (error as Record<string, unknown>).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/** The headline is the caller's translated sentence; the raw reason only ever reaches `details`. */
export function formatPickAndImportFailure(
  result: OpenPixoHostProjectImportResult,
  message: string,
): { message: string; details?: string } {
  const reason = 'reason' in result && typeof result.reason === 'string' ? result.reason : undefined;
  const details = ('details' in result && result.details != null
    ? formatPickAndImportErrorDetails(result.details)
    : undefined) ?? reason;
  return { message, ...(details ? { details } : {}) };
}
