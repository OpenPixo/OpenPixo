import { expect, test } from '@/playwright/suite';
import type { Locator, Page } from '@playwright/test';
import { T } from '@/timeouts';
import {
  captureVisual,
  captureVisualTarget,
  configureVisualPage,
  gotoVisualHome,
  VISUAL_CLI_AGENTS,
  waitForVisualFonts,
  waitForVisualProjects,
} from '@/playwright/visual';

test('[P2] captures the onboarding Local Agent CLI list surface', async ({ page }) => {
  test.setTimeout(T.xlong);

  await configureVisualPage(page, {
    projects: [],
    agents: [...VISUAL_CLI_AGENTS],
    config: {
      onboardingCompleted: false,
    },
  });

  await page.goto('/onboarding', { waitUntil: 'domcontentloaded' });
  await page.getByText('Loading OpenPixo…').waitFor({ state: 'hidden', timeout: T.long });

  await page.getByRole('button', { name: /^(Get started|开始使用)$/ }).click();

  // The image setup step precedes the agent list. No provider check is needed.
  await page.getByTestId('onboarding-skip').or(page.getByTestId('onboarding-step-continue')).click();

  const panel = page.getByRole('radiogroup', { name: /How OpenPixo runs tasks|OpenPixo 的运行方式/ });
  await expect(panel).toBeVisible({ timeout: T.medium });
  const chips = panel.getByTestId('onboarding-agent-card');
  await expect(chips).toHaveCount(VISUAL_CLI_AGENTS.length);
  for (const agent of VISUAL_CLI_AGENTS) {
    await expect(chips.filter({ hasText: agent.name })).toBeVisible();
  }
  await expect(panel.getByTestId('onboarding-byok-choice')).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-onboarding-local-agent');
  await captureVisualTarget(page, 'visual-onboarding-local-agent-panel', panel);
});

test('[P2] captures the visual home harness', async ({ page }) => {
  await configureVisualPage(page, { projects: [] });
  await gotoVisualHome(page);

  await expect(page.getByTestId('home-hero')).toBeVisible();
  await expect(page.getByTestId('home-hero-input')).toBeVisible();
  await waitForVisualProjects(page, []);

  await captureVisual(page, 'visual-home');
});

test('[P2] captures the installed plugin catalog surface', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const catalog = marketplace.getByTestId('marketplace-grid');
  await expect(catalog.getByRole('button', { name: /Prototype Starter/ })).toBeVisible();
  await expect(catalog.getByRole('button', { name: /Deck Writer/ })).toBeVisible();
  await expect(marketplace.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('data-active', 'true');
  await expect(marketplace.getByTestId('marketplace-catalogs')).toBeVisible();

  await captureVisual(page, 'visual-home-catalog');
});

test('[P2] captures the installed plugin trust filter', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const restricted = marketplace.getByRole('button', { name: 'Restricted', exact: true });
  await restricted.click();
  await expect(restricted).toHaveAttribute('data-active', 'true');
  const catalog = marketplace.getByTestId('marketplace-grid');
  await expect(catalog.getByRole('button')).toHaveCount(1);
  await expect(catalog.getByRole('button', { name: /Figma Importer/ })).toBeVisible();
  await expect(catalog.getByRole('button', { name: /Prototype Starter/ })).toHaveCount(0);

  await captureVisual(page, 'visual-home-plugin-filter');
});

test('[P2] captures plugin details and the sandboxed preview', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const detail = await openPluginDetail(page, marketplace, 'visual-deck-writer', 'Deck Writer');
  const preview = detail.getByTestId('plugin-detail-preview-iframe');
  await expect(preview).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(preview.contentFrame().getByRole('heading', { name: 'visual-deck-writer preview' })).toBeVisible();

  await captureVisual(page, 'visual-plugin-details');
});

test('[P2] captures the plugin detail share menu surface', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const chip = await stagePlugin(page, marketplace, 'visual-prototype-starter', 'Prototype Starter');
  await chip.getByRole('button', { name: 'Prototyp…' }).click();
  const share = page.getByTestId('plugin-details-modal').getByTestId('plugin-share-visual-prototype-starter');
  const trigger = share.getByRole('button');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const popover = share.getByRole('menu');
  await expect(popover.getByRole('menuitem', { name: 'Copy plugin ID' })).toBeVisible();
  await expect(popover.getByRole('menuitem', { name: 'Copy install command' })).toBeVisible();

  await captureVisual(page, 'visual-plugin-share-menu');
  await captureVisualTarget(page, 'visual-plugin-share-menu-popover', [trigger, popover]);
});

test('[P2] plugin detail owns vertical scrolling inside the fixed workspace shell', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const detail = await openPluginDetail(page, marketplace, 'visual-deck-writer', 'Deck Writer');
  // A preview makes the detail taller than this viewport even with short copy.
  await page.setViewportSize({ width: 960, height: 600 });
  await expect(detail.getByTestId('plugin-detail-preview-iframe')).toBeVisible();
  await expect(detail).toHaveCSS('overflow-y', 'auto');
  const before = await detail.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
  }));
  expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);
  expect(before.scrollTop).toBe(0);

  await detail.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await expect.poll(() => detail.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
});

test('[P2] captures the home context picker surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);

  await page.getByTestId('home-hero-input').fill('@visual');
  const input = page.getByTestId('home-hero-input');
  const picker = page.getByTestId('home-hero-plugin-picker');
  await expect(picker).toBeVisible();
  await expect(page.getByRole('option', { name: /Prototype Starter/i })).toBeVisible();

  await captureVisual(page, 'visual-home-context-picker');
  await captureVisualTarget(page, 'visual-home-context-picker-popover', [input, picker]);
});

test('[P2] captures the home staged attachment surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);

  await page.getByTestId('home-hero-file-input').setInputFiles({
    name: 'visual-brief.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Visual regression fixture for staged home attachments.\n', 'utf8'),
  });
  await expect(page.getByTestId('home-hero-staged-files')).toContainText('visual-brief.txt');

  await captureVisual(page, 'visual-home-staged-attachment');
});

test('[P2] captures the home plugin use staged surface', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  await marketplace.getByRole('button', { name: 'Trusted', exact: true }).click();
  await expect(marketplace.getByRole('button', { name: /Figma Importer/ })).toHaveCount(0);
  const chip = await stagePlugin(page, marketplace, 'visual-prototype-starter', 'Prototype Starter');
  await expect(chip).toContainText('Prototyp…');
  await expect(page.getByTestId('home-hero-input')).toHaveText('');

  await captureVisual(page, 'visual-home-plugin-use-staged');
});

test('[P2] captures the home plugin use with query surface', async ({ page }) => {
  const marketplace = await openVisualPluginsCatalog(page);
  const chip = await stagePlugin(page, marketplace, 'visual-deck-writer', 'Deck Writer');
  await chip.getByRole('button', { name: 'Deck Wri…' }).click();
  await page.getByTestId('plugin-details-use-visual-deck-writer').click();
  await expect(page.getByTestId('plugin-details-use-visual-deck-writer')).toBeHidden();
  await expect(chip).toContainText('Deck Wri…');
  await expect(page.getByTestId('home-hero-input')).toHaveText('Draft a topic deck.');

  await captureVisual(page, 'visual-home-plugin-use-with-query');
});

async function openVisualPluginsCatalog(page: Page) {
  await configureVisualPage(page);
  // The Settings entry point has its own navigation test. Each catalog test can
  // start at the canonical route without carrying state over from another one.
  await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/marketplace$/);
  const marketplace = page.getByTestId('marketplace-view');
  await expect(marketplace.getByRole('heading', { name: 'Plugins marketplace' })).toBeVisible();
  await expect(marketplace.getByTestId('marketplace-grid').getByRole('button')).toHaveCount(4);
  return marketplace;
}

async function openPluginDetail(page: Page, marketplace: Locator, id: string, title: string) {
  const card = marketplace.getByTestId('marketplace-grid').locator(`[data-plugin-id="${id}"]`);
  await expect(card).toContainText(title);
  await card.click();
  await expect(page).toHaveURL(`/marketplace/${id}`);
  const detail = page.getByTestId('plugin-detail');
  await expect(detail.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(detail.getByTestId('plugin-detail-use')).toBeEnabled();
  return detail;
}

async function stagePlugin(page: Page, marketplace: Locator, id: string, title: string) {
  const detail = await openPluginDetail(page, marketplace, id, title);
  // The detail applies by ID. Home binds the exact installed source before use.
  const apply = (path: 'apply' | 'apply-local') => page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/plugins/${id}/${path}`,
  { timeout: T.medium });
  const [applied, bound] = await Promise.all([
    apply('apply'),
    apply('apply-local'),
    detail.getByTestId('plugin-detail-use').click(),
  ]);
  expect(applied.ok()).toBe(true);
  expect(bound.ok()).toBe(true);
  await expect(page.getByTestId('home-hero-input')).toBeVisible();
  const chip = page.getByTestId('home-hero-active-plugin');
  await expect(chip).toBeVisible();
  return chip;
}
