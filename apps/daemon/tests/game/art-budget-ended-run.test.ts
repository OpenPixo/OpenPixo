/**
 * An agent's request that is still being priced when its turn ends must not take a
 * charge or the art card for that dead turn: the card has already been carried over
 * to the next turn, and claiming it back would leave every later turn refused.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtBudgetLedger, migrateArtBudget } from '../../src/game/art-budget.js';
import { prepareAgentHostedRequest } from '../../src/game/art-budget-spend.js';

describe('a request priced while its turn ends', () => {
  let db: Database.Database;
  let ledger: ArtBudgetLedger;
  let projectDir = '';
  const live = new Set<string>();
  let quotes = 0;
  let openGate: () => void = () => {};
  let gate: Promise<void> | null = null;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p1'); CREATE TABLE openpixo_cloud_jobs(request_id TEXT)");
    migrateArtBudget(db);
    ledger = new ArtBudgetLedger(db);
    ledger.attachRunLiveness(runId => live.has(runId));
    projectDir = await mkdtemp(path.join(tmpdir(), 'art-budget-ended-run-'));
    live.clear();
    quotes = 0;
    gate = null;
  });
  afterEach(async () => { db.close(); await rm(projectDir, { recursive: true, force: true }); });

  const hosted = {
    services: async () => ({ generationPaused: false, services: [] }),
    quote: async () => {
      quotes += 1;
      if (gate) await gate;
      return { quoteId: `quote-${quotes}`, service: 'openpixo-image', credits: 4, priceVersion: 1, paramsDigest: 'a'.repeat(64),
        expiresAt: '2099-01-01T00:00:00.000Z', available: 1000, breakdown: { base: 4, longPrompt: 0, extraReferences: 0 } };
    },
  } as unknown as Parameters<typeof prepareAgentHostedRequest>[0]['hosted'];
  const prepare = (runId: string, prompt = 'a pixel slime') => prepareAgentHostedRequest({ ledger, hosted, grant: { projectId: 'p1', runId },
    projectId: 'p1', metadata: undefined, projectDir, service: 'openpixo-image', prompt, pixelArt: false, body: {} });

  it('takes nothing for the ended turn, and the next turn can still use the card', async () => {
    ledger.setLimit('p1', 100);
    ledger.approve('p1', 20);
    live.add('run-1');
    gate = new Promise(resolve => { openGate = resolve; });
    const late = prepare('run-1');
    await vi.waitFor(() => expect(quotes).toBe(1));
    // The turn fails while the quote is out; the registry ends it before the quote returns.
    live.delete('run-1');
    ledger.runEnded({ projectId: 'p1', runId: 'run-1', status: 'failed' });
    openGate();
    const decision = await late;
    expect(decision.ok).toBe(false);
    expect(ledger.read('p1')).toMatchObject({ reservedCredits: 0, usedCredits: 0 });
    expect(ledger.readApproval('p1')).toMatchObject({ runId: null, remainingCredits: 20 });

    gate = null;
    live.add('run-2');
    const next = await prepare('run-2', 'a pixel bat');
    expect(next.ok).toBe(true);
    expect(ledger.readApproval('p1')).toMatchObject({ runId: 'run-2', usedCredits: 4, remainingCredits: 16 });
  });

  it('refuses an ended turn even when an open charge for the same request exists', async () => {
    ledger.setLimit('p1', 100);
    ledger.setMode('p1', 'auto');
    live.add('run-1');
    expect((await prepare('run-1')).ok).toBe(true);
    live.delete('run-1');
    expect((await prepare('run-1')).ok).toBe(false);
  });
});
