import type { Page } from '@playwright/test';
import { expect } from './suite.js';
import { gotoEntryHome } from './local-project.js';
import { T } from '../timeouts.js';

// Plain game prompts open the launcher before creating a project. An image
// skill uses the direct hand-off. Select it through the actual Home editor,
// leaving the project, conversation and upload endpoints on the test daemon.
export async function gotoImageTaskHome(page: Page) {
  await page.route('**/api/skills', route => route.fulfill({ json: { skills: [{
    // Only the display name is synthetic. Project creation checks the bundled ID.
    id: 'game-key-image',
    name: 'HandoffIllustration',
    description: 'Illustrate one game screen.',
    triggers: [],
    mode: 'image',
    surface: 'image',
    platform: 'desktop',
    scenario: 'qa',
    previewType: 'image',
    defaultFor: [],
    hasBody: true,
    examplePrompt: '',
  }] } }));
  await gotoEntryHome(page);
}

export async function sendFromHome(page: Page, prompt: string) {
  const input = page.getByTestId('home-hero-input');
  await expect(input).toBeVisible({ timeout: T.medium });
  await input.click();
  await input.fill('@HandoffIllustration');
  await page.getByTestId('home-hero-plugin-picker').getByRole('option', { name: /HandoffIllustration/ }).click();
  await expect(page.getByTestId('home-hero-active-skill')).toBeVisible();
  await input.press('End');
  await page.keyboard.insertText(' ' + prompt);
  await expect(input).toContainText(prompt);
  const submit = page.getByTestId('home-hero-submit');
  await expect(submit).toBeEnabled();
  await submit.click();
}

/**
 * Hold POST /api/projects until released so the pending phase can be captured
 * at rest. Records the client-minted project id and every request the page
 * makes before the create answers.
 */
export async function holdProjectCreate(page: Page) {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  let projectId: string | null = null;
  let answered = false;
  const beforeAnswer: string[] = [];
  page.on('request', (request) => {
    if (answered) return;
    const url = new URL(request.url());
    beforeAnswer.push(`${request.method()} ${url.pathname}${url.search}`);
  });
  page.on('response', (response) => {
    const request = response.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') {
      answered = true;
    }
  });
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    requested = true;
    projectId = (route.request().postDataJSON() as { id?: string } | null)?.id ?? null;
    await pending;
    await route.continue();
  });
  return {
    release,
    requested: () => requested,
    projectId: () => projectId,
    requestsBeforeAnswer: () => [...beforeAnswer],
  };
}
