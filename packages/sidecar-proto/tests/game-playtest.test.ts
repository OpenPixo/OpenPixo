import { describe, expect, it } from 'vitest';
import { normalizeDesktopSidecarMessage, SIDECAR_MESSAGES } from '../src/index.js';
const input = { url: 'http://127.0.0.1:9001/', timeoutMs: 5000, waitMs: 0 };
describe('game playtest transport', () => {
  it('preserves the input script and duration through desktop IPC', () => {
    const playtest = { durationMs: 1000, script: [{ key: 'Space', press: true, holdMs: 120 }, { capture: 'after-jump' }] };
    expect(normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, playtest } })).toEqual({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, playtest } });
  });
  it('keeps legacy screenshot requests unchanged', () => {
    expect(normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input })).toEqual({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input });
  });
  it('carries the screenshot window size of a plain verify capture', () => {
    // `pixo game verify --screenshot --viewport 540x960` sends no playtest, so the size travels alone.
    const viewport = { width: 540, height: 960 };
    expect(normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, viewport } })).toEqual({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, viewport } });
  });
  it('carries a later capture: a longer delay and the game state to wait for', () => {
    // `pixo game verify --screenshot --wait-for phaseName=prepare --delay 2.5` for a game that opens on an intro.
    const later = { ...input, waitMs: 30_000, waitFor: { path: 'phaseName', equals: 'prepare' } };
    expect(normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: later })).toEqual({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: later });
    const normalize = (extra: object) => normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, ...extra } });
    expect(() => normalize({ waitMs: 30_001 })).toThrow(/capture input/);
    expect(() => normalize({ waitFor: 'phaseName' })).toThrow(/condition/);
    expect(() => normalize({ waitFor: { path: 'x'.repeat(2000) } })).toThrow(/condition/);
  });
  it('rejects a remote page and malformed or oversized script envelopes', () => {
    const normalize = (extra: object) => normalizeDesktopSidecarMessage({ type: SIDECAR_MESSAGES.CAPTURE_GAME, input: { ...input, ...extra } });
    expect(() => normalize({ url: 'https://example.com' })).toThrow(/loopback/);
    expect(() => normalize({ playtest: [] })).toThrow(/playtest/);
    expect(() => normalize({ playtest: { script: 'x'.repeat(32769) } })).toThrow(/playtest/);
  });
});
