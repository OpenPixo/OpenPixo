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
