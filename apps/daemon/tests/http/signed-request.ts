import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach } from 'vitest';
import { USER_APPROVAL_HEADER, USER_APPROVAL_TTL_MS, type UserApprovalAction } from '@openpixo/contracts';
import { getDesktopAuthSecret, resetDesktopAuthForTests, setDesktopAuthSecret } from '../../src/desktop-auth.js';
import { signUserApproval } from '../../src/http/user-approval.js';

// Exercise real desktop verification for user actions during an active run.
// Leave unsigned requests and suites that own their own signing key alone.
let testSecret: Buffer | undefined;
function secret(): Buffer {
  const existing = getDesktopAuthSecret();
  if (existing) return existing;
  testSecret = randomBytes(32);
  setDesktopAuthSecret(testSecret);
  return testSecret;
}

afterEach(() => {
  if (testSecret && getDesktopAuthSecret() === testSecret) resetDesktopAuthForTests();
  testSecret = undefined;
});

function proof() {
  return { nonce: randomUUID(), exp: new Date(Date.now() + Math.min(USER_APPROVAL_TTL_MS, 30_000)).toISOString() };
}

export function signedHeaders(action: UserApprovalAction, projectId: string | null = null): Record<string, string> {
  return { [USER_APPROVAL_HEADER]: signUserApproval(secret(), action, projectId, proof()) };
}
