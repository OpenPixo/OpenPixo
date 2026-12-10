/**
 * Two identical agent requests share one open charge (and so one cloud request id).
 * One of them failing before it sent anything must not give back the charge while the
 * other is still on its way to the cloud with it: that request would then be paid for
 * with credits the budget no longer counts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtBudgetLedger, migrateArtBudget } from '../../src/game/art-budget.js';
import { prepareAgentHostedRequest } from '../../src/game/art-budget-spend.js';

describe('a charge two requests share', () => {
  let db: Database.Database;
  let ledger: ArtBudgetLedger;
  let projectDir = '';
  let quotes = 0;
  let openGate: () => void = () => {};
  let gate: Promise<void> | null = null;

  beforeEach(async () => {
    db = new Database(':memory:');
    db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p1'); CREATE TABLE openpixo_cloud_jobs(request_id TEXT)");
    migrateArtBudget(db);
    ledger = new ArtBudgetLedger(db);
    ledger.setLimit('p1', 100);
    ledger.setMode('p1', 'auto');
    projectDir = await mkdtemp(path.join(tmpdir(), 'art-budget-shared-charge-'));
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
  const prepare = async () => {
    const decision = await prepareAgentHostedRequest({ ledger, hosted, grant: { projectId: 'p1', runId: 'run-1' },
      projectId: 'p1', metadata: undefined, projectDir, service: 'openpixo-image', prompt: 'a pixel slime', pixelArt: false, body: {} });
    if (!decision.ok) throw new Error(decision.message);
    return decision.hosted.cloudRequestId;
  };
  const reserved = () => ledger.read('p1')!.reservedCredits;

  it('keeps the charge while the request that reused it after the first fails', async () => {
    const first = await prepare();
    const second = await prepare();
    expect(second).toBe(first);
    // The retry fails while uploading its references; the first is still on its way.
    ledger.releaseIfNeverSubmitted(second);
    expect(reserved()).toBe(4);
    // The first fails too before sending anything: now nobody holds it.
    ledger.releaseIfNeverSubmitted(first);
    expect(reserved()).toBe(0);
  });

  it('keeps the charge while the reuser is on its way, when the first request fails', async () => {
    const first = await prepare();
    const second = await prepare();
    ledger.releaseIfNeverSubmitted(first);
    expect(reserved()).toBe(4);
    // The reuser reached the cloud: its job is recorded, and no release touches it.
    db.prepare('INSERT INTO openpixo_cloud_jobs (request_id) VALUES (?)').run(second);
    ledger.releaseIfNeverSubmitted(second);
    expect(reserved()).toBe(4);
  });

  it('counts a charge both requests reserved at once as shared too', async () => {
    gate = new Promise(resolve => { openGate = resolve; });
    const both = Promise.all([prepare(), prepare()]);
    await vi.waitFor(() => expect(quotes).toBe(2));
    openGate();
    const [first, second] = await both;
    expect(second).toBe(first);
    ledger.releaseIfNeverSubmitted(first);
    expect(reserved()).toBe(4);
    ledger.releaseIfNeverSubmitted(second);
    expect(reserved()).toBe(0);
  });
});
