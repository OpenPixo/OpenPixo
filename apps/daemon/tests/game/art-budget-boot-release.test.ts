/**
 * A reservation the daemon made and never sent (it was quit or crashed while the
 * request was still uploading its references) is given back on the next start. One
 * whose job was recorded may have reached the cloud, so it stays counted.
 * Real SQLite and the real hosted module over a fake cloud that never answers.
 */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtBudgetLedger, migrateArtBudget } from '../../src/game/art-budget.js';
import { migrateOpenPixoCloudJobs, OpenPixoHostedMedia, type HostedCloud } from '../../src/media/openpixo-hosted.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const never = () => new Promise<never>(() => {});

describe('reservations left by a quit or a crash', () => {
  let db: Database.Database;
  let ledger: ArtBudgetLedger;
  const sent: string[] = [];

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec("CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p1')");
    migrateArtBudget(db);
    migrateOpenPixoCloudJobs(db);
    ledger = new ArtBudgetLedger(db);
    sent.length = 0;
  });
  afterEach(() => db.close());

  /** The cloud takes nothing: a reference upload or a submit simply never comes back. */
  function hosted(): OpenPixoHostedMedia {
    const cloud: Partial<HostedCloud> = {
      cloudOrigin: () => 'https://cloud.test',
      generationReference: () => never(),
      generationSubmit: async input => { sent.push(input.idempotencyKey); return never(); },
    };
    return new OpenPixoHostedMedia({ db, cloud: cloud as HostedCloud, projectsRoot: '/nowhere', getProjectMetadata: () => null, sleep: async () => {} });
  }
  const reserve = (requestId: string, fingerprint: string, runId = 'run-1') => ledger.reserve({ projectId: 'p1', runId, fingerprint,
    quoteId: `quote-${requestId}`, service: 'openpixo-image', credits: 4, requestId, requireApproval: true });
  const generate = (media: OpenPixoHostedMedia, requestId: string, references: Buffer[]) => void media.generate({ taskId: `task-${requestId}`, projectId: 'p1',
    service: 'openpixo-image', params: { prompt: requestId }, quoteId: `quote-${requestId}`, cloudRequestId: requestId, output: `${requestId}.png`,
    references: references.map(bytes => ({ bytes, mime: 'image/png' })) }).catch(() => {});

  it('gives back what never reached the cloud and keeps what may have, with the approval it used', async () => {
    ledger.setLimit('p1', 100);
    ledger.approve('p1', 20);
    expect(reserve('uploading', 'f1').ok).toBe(true);
    expect(reserve('submitted', 'f2').ok).toBe(true);
    const media = hosted();
    generate(media, 'uploading', [PNG]);
    generate(media, 'submitted', []);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(sent).toEqual(['submitted']);
    // The daemon stops here; its run ends under it.
    media.close();
    ledger.runEnded({ projectId: 'p1', runId: 'run-1', status: 'canceled', cancelOrigin: 'daemon_shutdown' });
    expect(ledger.read('p1')).toMatchObject({ reservedCredits: 8, remainingCredits: 92 });

    const restarted = new ArtBudgetLedger(db);
    expect(restarted.releaseUnsentAtBoot()).toBe(1);
    expect(restarted.read('p1')).toMatchObject({ reservedCredits: 4, usedCredits: 4, remainingCredits: 96 });
    expect(restarted.readApproval('p1')).toMatchObject({ approvedCredits: 20, usedCredits: 4, remainingCredits: 16, runId: null });
    // Nothing left to give back on the next start.
    expect(restarted.releaseUnsentAtBoot()).toBe(0);
  });

  it('never gives back a charge the cloud settled', () => {
    ledger.setLimit('p1', 100);
    ledger.approve('p1', 20);
    expect(reserve('paid', 'f1').ok).toBe(true);
    ledger.charged('paid', 4);
    expect(new ArtBudgetLedger(db).releaseUnsentAtBoot()).toBe(0);
    expect(ledger.read('p1')).toMatchObject({ spentCredits: 4, usedCredits: 4 });
  });

  it('writes the job record through to the disk before the first submit', async () => {
    // In WAL mode better-sqlite3 commits with synchronous = NORMAL, which a power cut can undo.
    // A record lost that way would let the boot reconcile give back a charge the cloud kept.
    db.pragma('synchronous = NORMAL');
    const levels: unknown[] = [];
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      const statement = prepare(sql);
      if (!/INSERT INTO openpixo_cloud_jobs/u.test(sql)) return statement;
      const run = statement.run.bind(statement);
      statement.run = ((...args: unknown[]) => { levels.push(db.pragma('synchronous', { simple: true })); return run(...(args as [])); }) as typeof statement.run;
      return statement;
    }) as typeof db.prepare;
    const media = hosted();
    generate(media, 'durable', []);
    await new Promise(resolve => setTimeout(resolve, 20));
    media.close();
    expect(sent).toEqual(['durable']);
    expect(levels).toEqual([2]);
    expect(db.pragma('synchronous', { simple: true })).toBe(1);
  });
});
