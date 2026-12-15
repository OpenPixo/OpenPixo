import type { ApiErrorCode } from '@openpixo/contracts';

export class ArtStyleError extends Error {
  constructor(message: string, readonly status = 400, readonly code: ApiErrorCode = 'BAD_REQUEST') { super(message); }
}
