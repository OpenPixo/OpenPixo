import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { confirmNativeAction, createProjectFixtureConfirmation } from '../../lib/playwright/preview-confirmation.ts';

it('limits unattended project seeds to the managed projects created by this worker', async () => {
  const approve = createProjectFixtureConfirmation();
  const create = { action: 'project-create', projectId: null };
  const project = { id: 'e2e-standard-1', name: 'Regular seed', metadata: { kind: 'prototype' } };
  const write = { action: 'project-write', projectId: project.id };
  expect(await confirmNativeAction(create, 'POST', project)).toBe(false);
  expect(await approve(create, 'POST', project)).toBe(true);
  expect(await approve(write, 'POST', { name: 'form.html', content: 'demo' })).toBe(true);
  expect(await createProjectFixtureConfirmation()(write, 'POST', { name: 'form.html' })).toBe(false);
  expect(await approve(create, 'POST', { id: 'import', metadata: { baseDir: 'external' } })).toBe(false);
  expect(await approve(create, 'POST', { id: 'moved', projectLocationId: 'external' })).toBe(false);
  for (const action of ['agent-start', 'game-run', 'account-checkout', 'terminal-open', 'media-generate']) {
    expect(await approve({ action, projectId: project.id }, 'POST', {})).toBe(false);
  }
});

it.each(['codex', 'claude', 'opencode'])('confirms only the configured worker-local %s fake in a managed project', async agentId => {
  const root = join(tmpdir(), 'runner', 'fake-agent-runtimes');
  const approve = createProjectFixtureConfirmation(root);
  const projectId = 'real-daemon-smoke';
  const agent = { action: 'agent-start', projectId };
  const input = { projectId, agentId };
  const configure = (bin: string) => approve({ action: 'settings-change', projectId: null }, 'PUT', {
    agentId, agentCliEnv: { [agentId]: { [agentId.toUpperCase() + '_BIN']: bin } },
  });
  const fake = agentId + '-e2e.' + (process.platform === 'win32' ? 'cmd' : 'cjs');
  await configure(join(root, fake));
  expect(await approve(agent, 'POST', input)).toBe(false);
  await approve({ action: 'project-create', projectId: null }, 'POST', { id: projectId });
  expect(await approve(agent, 'POST', input)).toBe(true);
  expect(await approve(agent, 'POST', { ...input, agentId: 'hosted-opencode' })).toBe(false);
  expect(await approve(agent, 'POST', { ...input, projectId: 'other' })).toBe(false);
  expect(await approve(agent, 'GET', input)).toBe(false);
  await configure(join(root, '..', 'other', fake));
  expect(await approve(agent, 'POST', input)).toBe(false);
  await configure(join(root, fake));
  await approve({ action: 'settings-change', projectId: null }, 'PUT', { agentCliEnv: {} });
  expect(await approve(agent, 'POST', input)).toBe(false);
});
