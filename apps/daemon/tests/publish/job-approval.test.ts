import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EngineProfile } from '@openpixo/contracts';
import { expect, it, vi } from 'vitest';
import { PublishJobs } from '../../src/publish/jobs.js';
import { fakeAccount, writeGameFiles } from './harness.js';

it.each(['preparing', 'building'])('cancels a publish that loses authority while %s', async (stage) => {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), 'publish-auth-'));
  try {
    await writeGameFiles(projectDir);
    const account = fakeAccount('https://example.invalid');
    account.publishBegin.mockRejectedValue(new Error('unexpected publication'));
    const profile = { engine: 'phaser', commands: { build: { cwd: '.', argv: ['pnpm', 'run', 'build'] } } } as unknown as EngineProfile;
    let allowed = true;
    const build = vi.fn(async () => { allowed = false; });
    const jobs = new PublishJobs({
      account, build, saveShareId: vi.fn(),
      prepare: async () => {
        if (stage === 'preparing') allowed = false;
        return { projectDir, profile, title: 'Fixture' };
      },
    });
    jobs.start('game', { payExtraGame: true }, () => allowed);
    await jobs.settled('game');
    expect(build).toHaveBeenCalledTimes(stage === 'preparing' ? 0 : 1);
    expect(account.publishBegin).not.toHaveBeenCalled();
    expect(jobs.get('game')).toMatchObject({ phase: 'failed', error: { code: 'PUBLISH_REFUSED' } });
  } finally {
    await rm(projectDir, { recursive: true, force: true });
  }
});
