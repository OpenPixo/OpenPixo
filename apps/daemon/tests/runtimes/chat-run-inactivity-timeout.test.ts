import { afterEach, describe, expect, it } from 'vitest';
import { resolveChatRunInactivityTimeoutMs } from '../../src/server.js';

const INACTIVITY = 'PIXO_CHAT_RUN_INACTIVITY_TIMEOUT_MS';
const original = process.env[INACTIVITY];

afterEach(() => {
  if (original === undefined) delete process.env[INACTIVITY];
  else process.env[INACTIVITY] = original;
});

describe('operator chat watchdog configuration', () => {
  it('defaults to ten minutes of inactivity', () => {
    delete process.env[INACTIVITY];
    expect(resolveChatRunInactivityTimeoutMs()).toBe(600_000);
  });

  it('accepts an operator inactivity deadline', () => {
    process.env[INACTIVITY] = '900000';
    expect(resolveChatRunInactivityTimeoutMs()).toBe(900_000);
  });

  it('lets the operator disable the watchdog', () => {
    process.env[INACTIVITY] = '0';
    expect(resolveChatRunInactivityTimeoutMs()).toBe(0);
  });

  it('uses the default for an invalid operator value', () => {
    process.env[INACTIVITY] = 'not-a-number';
    expect(resolveChatRunInactivityTimeoutMs()).toBe(600_000);
  });

  it('clamps an oversized deadline to the Node timer-safe ceiling', () => {
    process.env[INACTIVITY] = String(24 * 60 * 60 * 1000 * 100);
    expect(resolveChatRunInactivityTimeoutMs()).toBe(24 * 60 * 60 * 1000);
  });
});
