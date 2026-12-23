import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isolateFromAgents } from '../../../packages/metatool/src/agent-isolation.ts';

const LIVE_GATE = /^OPENPIXO_LIVE_(?:CODEX|DEEPSEEK|OPENROUTER)$/u;

/**
 * Keeps the agent programs and provider keys of this machine out of every process the
 * harness starts. The Vitest and Playwright configs call it before any worker exists,
 * so workers inherit the result and a test can still put its own fake in front.
 *
 * The live gates of `tests/openpixo/live-codex.test.ts` ask for the real programs. While
 * one is open, nothing here is hidden from any test in that run.
 */
export function isolateFromMachine(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.CI && Object.keys(env).some((name) => LIVE_GATE.test(name) && env[name] === '1')) return;
  const scratch = mkdtempSync(join(tmpdir(), 'pixo-e2e-tools-'));
  process.once('exit', () => rmSync(scratch, { force: true, recursive: true }));
  isolateFromAgents(env, scratch);
}
