import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { ArtStyle, SkillSummary } from '@openpixo/contracts';
import type { Page } from '@playwright/test';
import { expect, test } from '@/playwright/suite';
import { ensureRailOpen } from '@/playwright/rail';
import { openSettingsDialog } from '@/playwright/local-project';
import {
  captureVisual,
  configureVisualPage,
  gotoVisualHome,
  waitForVisualFonts,
} from '@/playwright/visual';

test('[P2] captures the projects page surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);

  await ensureRailOpen(page);
  await page.getByTestId('entry-nav-drafts').click();
  await expect(page).toHaveURL(/\/drafts$/);
  const projects = page.getByTestId('entry-view-projects');
  await expect(projects.getByRole('heading', { name: 'My games' })).toBeVisible();
  await expect(projects.getByText('Launchpad dashboard').first()).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-projects');
});

test('[P2] captures the games list view', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);
  await ensureRailOpen(page);
  await page.getByTestId('entry-nav-drafts').click();
  const projects = page.getByTestId('entry-view-projects');
  await projects.getByRole('button', { name: /Sort projects/ }).click();
  await projects.getByRole('menuitemradio', { name: 'List view' }).click();
  await expect(projects.locator('.recent-projects__row--list')).toBeVisible();
  await waitForVisualFonts(page);
  await captureVisual(page, 'visual-projects-list');
});

test('[P2] captures the Studio art style catalog', async ({ page }) => {
  const studio = await openStudioStyles(page);
  const styles = studio.getByTestId('generate-styles');
  await expect(styles.getByTestId('generate-style-card')).toHaveCount(4);
  await expect(styles.getByRole('button', { name: 'Retro pixel · 16-bit' })).toBeVisible();
  await expect(styles.getByRole('button', { name: 'Watercolor storybook' })).toBeVisible();
  await styles.scrollIntoViewIfNeeded();
  await expect.poll(() => styles.locator('img').evaluateAll(images =>
    images.filter(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0).length)).toBe(4);
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-studio-styles');
});

test('[P2] previews the selected art style in Studio', async ({ page }) => {
  const studio = await openStudioStyles(page);
  const card = studio.getByTestId('generate-styles').getByRole('button', { name: 'Retro pixel · 16-bit' });
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  const style = studio.getByTestId('generate-style');
  await expect(style).toHaveAccessibleName('Style: Retro pixel · 16-bit');
  await style.click();
  const panel = studio.getByTestId('generate-style-panel');
  const selected = panel.getByRole('button', { name: 'Retro pixel · 16-bit' });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected.locator('img')).toHaveAttribute('src', '/api/styles/pixel-16-bit/previews/0');
  await expect(panel.getByRole('button', { name: 'Watercolor storybook' })).toHaveAttribute('aria-pressed', 'false');
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-studio-style-preview');
});

test('[P2] opens the installed plugins page from Advanced settings', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);
  const settings = await openSettingsSection(page, 'settings-nav-advanced');
  await settings.getByRole('button', { name: 'Browse plugins' }).click();
  await expect(page).toHaveURL(/\/marketplace$/);
  const plugins = page.getByTestId('marketplace-view');
  await expect(plugins.getByRole('heading', { name: 'Plugins marketplace' })).toBeVisible();
  await expect(plugins.getByRole('button', { name: /Prototype Starter/ })).toBeVisible();
  await expect(plugins.getByRole('button', { name: /Deck Writer/ })).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-plugins');
});

test('[P2] captures the integrations skills surface', async ({ page }) => {
  await configureVisualPage(page);
  const skills: SkillSummary[] = [
    { id: 'visual-sprites', name: 'Sprite layouts', description: 'Arrange frames on a sprite sheet.',
      mode: 'image', category: 'sprites', source: 'built-in', triggers: [], previewType: 'image',
      defaultFor: [], upstream: null, hasBody: true, examplePrompt: '', aggregatesExamples: false },
    { id: 'visual-audio', name: 'Game audio', description: 'Prepare looping audio for a game.',
      mode: 'audio', category: 'sound', source: 'user', triggers: [], previewType: 'audio',
      defaultFor: [], upstream: null, hasBody: true, examplePrompt: '', aggregatesExamples: false },
  ];
  await page.route('**/api/skills', route => route.fulfill({ json: { skills } }));
  await page.goto('/integrations', { waitUntil: 'domcontentloaded' });
  const tab = page.getByTestId('integrations-tab-skills');
  await tab.click();
  await expect(page).toHaveURL(/\/integrations$/);
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const list = page.getByTestId('skills-list');
  await expect(list.getByTestId('skill-row-visual-sprites')).toContainText('Sprite layouts');
  await expect(list.getByTestId('skill-row-visual-audio')).toContainText('Game audio');
  await expect(page.getByTestId('skills-category-filters')).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-integrations-skills');
});

test('[P2] captures the integrations use everywhere surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);

  const dialog = await openSettingsSection(page, 'settings-nav-execution');
  await expect(dialog.getByRole('tablist', { name: /Execution mode/i })).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-integrations-use-everywhere');
});

test('[P2] captures the integrations MCP surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);

  // Navigated directly: the composer "+" menu no longer carries an MCP row to
  // reach this page through.
  await page.goto('/integrations', { waitUntil: 'domcontentloaded' });
  await page.getByTestId('integrations-tab-mcp').click();
  await expect(page).toHaveURL(/\/integrations$/);
  await expect(page.getByTestId('integrations-tab-mcp')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'External MCP servers' })).toBeVisible();
  await waitForVisualFonts(page);

  await captureVisual(page, 'visual-integrations-mcp');
});

// Studio offers the installed game art styles. Serve the same bundled covers
// as the daemon, with an empty run history and no generation requests.
async function openStudioStyles(page: Page) {
  await configureVisualPage(page);
  const styles: ArtStyle[] = [];
  for (const id of ['pixel-16-bit', 'watercolor-storybook', 'ink-woodcut', 'low-poly-3d']) {
    const directory = new URL(`../../plugins/_official/styles/${id}/`, import.meta.url);
    const manifest = JSON.parse(await readFile(new URL('pixo.json', directory), 'utf8'));
    const preview = `/api/styles/${id}/previews/0`;
    const cover = fileURLToPath(new URL('previews/cover.webp', directory));
    await page.route(`**${preview}`, route => route.fulfill({ path: cover, contentType: 'image/webp' }));
    styles.push({ ...manifest.pixo.style, title: manifest.title, description: manifest.description,
      license: manifest.license, previews: [preview] });
  }
  await page.route('**/api/styles', route => route.fulfill({ json: { styles } }));
  await page.route('**/api/recipes', route => route.fulfill({ json: [] }));
  await page.route('**/api/media/capabilities', route => route.fulfill({ json: { capabilities: {} } }));
  await page.route('**/api/generate/runs', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { runs: [] } }) : route.fallback());
  await gotoVisualHome(page);
  await ensureRailOpen(page);
  await page.getByTestId('entry-nav-studio').click();
  await expect(page).toHaveURL(/\/generate$/);
  const studio = page.getByTestId('generate-page');
  await expect(studio.getByTestId('generate-style-wall')).toBeVisible();
  await expect(studio.getByTestId('generate-box')).toBeVisible();
  return studio;
}

async function openSettingsSection(page: Page, testId: string) {
  const dialog = await openSettingsDialog(page);
  await dialog.getByTestId(testId).click();
  return dialog;
}
