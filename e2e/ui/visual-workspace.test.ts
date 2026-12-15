import { expect, test } from '@/playwright/suite';
import {
  captureVisual,
  captureVisualTarget,
  configureVisualPage,
  gotoVisualHome,
  gotoVisualWorkspace,
  prepareVisualAvatarMenu,
  prepareVisualWorkspaceFileList,
  prepareVisualWorkspacePreview,
  openSettingsDetailsFromHeader,
  VISUAL_CLI_AGENTS,
} from '@/playwright/visual';

// The shared fixture's codex entry, reused by the reasoning-readout capture
// with reasoning options bolted on (see the comment there for why they are not
// added to `VISUAL_CLI_AGENTS` itself).
const VISUAL_CODEX_AGENT = VISUAL_CLI_AGENTS.find((agent) => agent.id === 'codex')!;
const VISUAL_CODEX_REASONING_OPTIONS = [
  { id: 'default', label: 'Default' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
] as const;

test('[P2] captures the project workspace surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  await prepareVisualWorkspaceFileList(page);

  await captureVisual(page, 'visual-project-workspace');
});

test('[P1] keeps the project account action host anchored to the right edge', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await configureVisualPage(page);
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  const accountActionsRect = await page
    .getByTestId('workspace-chrome-account-actions')
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    });
  expect(accountActionsRect.left).toBeGreaterThan(1000);
  expect(1280 - accountActionsRect.right).toBeLessThanOrEqual(24);
});

test('[P2] captures the workspace staged attachments surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  await prepareVisualWorkspaceFileList(page);
  // Attachments use the composer tray; `staged-contexts` is reserved for
  // run context such as skills, MCP servers, connectors, and plugins. Keep the
  // visual witness on the surface the user actually sees after an upload.
  const uploadResponse = page.waitForResponse(
    (response) => response.url().includes('/upload') && response.request().method() === 'POST',
  );
  await page.getByTestId('chat-file-input').setInputFiles({
    name: 'visual-reference.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Visual staged-context fixture.\n', 'utf8'),
  });
  expect((await uploadResponse).ok()).toBeTruthy();

  const stagedAttachments = page.getByTestId('staged-attachments');
  await expect(stagedAttachments).toBeVisible();
  // Document cards may middle-truncate their visible basename. The full file
  // name remains the stable title contract on the card.
  await expect(stagedAttachments.getByTitle('visual-reference.txt', { exact: true })).toBeVisible();

  await captureVisual(page, 'visual-workspace-staged-attachments');
});

test('[P1] @critical captures CSS hotspot workspace, preview, and settings surfaces', async ({ page }) => {
  test.setTimeout(90_000);

  await configureVisualPage(page);
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  await prepareVisualWorkspaceFileList(page);
  await captureVisual(page, 'visual-critical-workspace');

  await prepareVisualWorkspacePreview(page);
  await captureVisual(page, 'visual-critical-workspace-preview');

  const dialog = await openSettingsDetailsFromHeader(page);
  // Assert the section nav, not a heading — same reason `prepareVisualSettingsDialog`
  // does: the surface's own <h2> is consumed as its accessible name via
  // aria-labelledby, and opening from a project lands on the execution section
  // whose heading reads "Agent & model", so a /Settings|General|Execution
  // mode/ probe can never match either presentation.
  await expect(dialog.getByTestId('settings-nav-execution')).toBeVisible();
  await captureVisual(page, 'visual-critical-settings');
});

test('[P2] captures the topbar execution switcher surface', async ({ page }) => {
  // The switcher lists supported local runtimes. Supply an installed fixture
  // runtime with an explicit selection so the checked option is deterministic.
  await configureVisualPage(page, {
    agents: [VISUAL_CODEX_AGENT],
    config: { agentId: 'codex', agentModels: { codex: { model: 'default' } } },
  });
  await gotoVisualHome(page);

  const chip = page.getByTestId('inline-model-switcher-chip');
  await expect(chip).toHaveAttribute('aria-label', /Codex CLI/);
  await chip.click();
  const popover = page.getByTestId('inline-model-switcher-popover');
  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute('role', 'menu');
  const local = popover.getByRole('group', { name: 'Codex CLI', exact: true });
  await expect(local.getByRole('menuitemradio', { name: /Default/i, checked: true })).toBeVisible();
  await expect(popover.getByTestId('inline-model-switcher-mode-daemon')).toHaveCount(0);
  await expect(popover.getByTestId('inline-model-switcher-open-settings')).toBeVisible();

  await captureVisual(page, 'visual-topbar-execution-switcher');
  await captureVisualTarget(
    page,
    'visual-topbar-execution-switcher-popover',
    page.getByTestId('inline-model-switcher-popover'),
  );
});

test('[P2] captures the topbar local CLI model list surface', async ({ page }) => {
  await configureVisualPage(page, {
    agents: VISUAL_CLI_AGENTS,
    config: {
      agentId: 'claude',
      agentModels: { claude: { model: 'default', reasoning: 'default' } },
    },
  });
  await gotoVisualHome(page);

  const chip = page.getByTestId('inline-model-switcher-chip');
  await chip.click();
  const popover = page.getByTestId('inline-model-switcher-popover');
  await expect(popover).toBeVisible();
  const modelList = popover.getByRole('group', { name: 'Claude Code', exact: true });
  await expect(modelList).toBeVisible();
  await expect(modelList.getByRole('menuitemradio', { name: /Sonnet \(alias\)/i })).toBeVisible();
  await expect(popover.getByTestId('inline-model-switcher-agent-model')).toHaveCount(0);
  await expect(popover.getByRole('menuitemradio', { checked: true })).toHaveCount(1);
  await expect(modelList.getByRole('menuitemradio', { checked: true })).toContainText(/Default/i);

  await captureVisual(page, 'visual-topbar-local-cli-model-list');
  await captureVisualTarget(page, 'visual-topbar-local-cli-model-list-popover', [chip, popover]);
});

test('[P2] captures the topbar BYOK execution switcher surface', async ({ page }) => {
  await configureVisualPage(page, {
    // No local agent, which is the premise the popover assertions below already
    // state ("a BYOK config has no local agent"). `configureVisualPage`
    // otherwise serves `[MOCK_AGENT]` from `/api/agents`; the popover body must
    // derive from `config.mode` either way, so the leanest fixture is the one
    // with nothing else to draw.
    agents: [],
    config: {
      mode: 'api',
      apiKey: 'sk-visual',
      apiProtocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o',
      agentId: null,
    },
  });
  // Deterministic BYOK catalogue: opening the popover warms the shared
  // provider-models cache through the daemon (`/api/provider/models`), which
  // would otherwise forward the fixture key to the real provider endpoint.
  // The fulfilled list is what the capture and the option assertions render.
  await page.route('**/api/provider/models', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        kind: 'success',
        latencyMs: 1,
        models: [
          { id: 'gpt-4o', label: 'gpt-4o' },
          { id: 'gpt-4o-mini', label: 'gpt-4o-mini' },
          { id: 'o3', label: 'o3' },
        ],
      }),
    });
  });
  await gotoVisualHome(page);

  const chip = page.getByTestId('inline-model-switcher-chip');
  // The key mark identifies the source. Its models are listed directly in the
  // shared menu, while provider setup remains in Settings.
  await expect(chip.locator('span[aria-hidden="true"] svg')).toBeVisible();
  await expect(chip).toHaveAttribute('aria-label', /OpenAI.*gpt-4o/i);
  await chip.click();
  const popover = page.getByTestId('inline-model-switcher-popover');
  await expect(popover).toBeVisible();
  await expect(popover.getByTestId('inline-model-switcher-mode-api')).toHaveCount(0);
  await expect(popover.getByTestId('inline-model-switcher-provider-openai')).toHaveCount(0);
  const selected = popover.getByTestId('inline-model-switcher-api-model-gpt-4o');
  await expect(selected).toBeVisible();
  await expect(selected).toHaveAttribute('aria-checked', 'true');
  await expect(selected).toContainText(/gpt-4o/i);
  await expect(popover.getByTestId('inline-model-switcher-open-settings')).toBeVisible();

  await captureVisual(page, 'visual-topbar-byok-switcher');
  await captureVisualTarget(
    page,
    'visual-topbar-byok-switcher-popover',
    page.getByTestId('inline-model-switcher-popover'),
  );

  const alternative = popover.getByTestId('inline-model-switcher-api-model-gpt-4o-mini');
  await expect(alternative).toHaveAttribute('role', 'menuitemradio');
  await expect(alternative).toBeEnabled();
  await alternative.click();
  await expect(chip).toHaveAttribute('aria-label', /gpt-4o-mini/i);
  await expect(chip).toHaveAttribute('aria-expanded', 'false');
});

test('[P2] captures the avatar menu surface', async ({ page }) => {
  await configureVisualPage(page);
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  const menu = await prepareVisualAvatarMenu(page);

  await captureVisual(page, 'visual-avatar-menu');
  await captureVisualTarget(page, 'visual-avatar-menu-panel', menu);
});

test('[P2] captures the avatar reasoning selector surface', async ({ page }) => {
  await configureVisualPage(page, {
    // Only the reasoning fixture needs the CLI effort catalogue.
    agents: [
      { ...VISUAL_CODEX_AGENT, reasoningOptions: VISUAL_CODEX_REASONING_OPTIONS },
      ...VISUAL_CLI_AGENTS.filter((agent) => agent.id !== 'codex'),
    ],
    config: {
      agentId: 'codex',
      agentModels: { codex: { model: 'default', reasoning: 'default' } },
    },
  });
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  await prepareVisualWorkspaceFileList(page);
  const trigger = page.getByTestId('chat-composer').getByTestId('inline-model-switcher-reasoning');
  await expect(trigger).toHaveCount(1);
  await expect(trigger).toContainText('Default');
  await trigger.click();
  const menu = page.getByTestId('inline-model-switcher-reasoning-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitemradio')).toHaveText(['Default', 'Medium', 'High']);
  await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveText('Default');

  await captureVisual(page, 'visual-avatar-local-agent-list');
  await captureVisualTarget(page, 'visual-avatar-local-agent-list-panel', menu);

  await menu.getByRole('menuitemradio', { name: 'High' }).click();
  await expect(menu).toBeHidden();
  await expect(trigger).toContainText('High');
});

test('[P2] captures the avatar local agent model list surface', async ({ page }) => {
  await configureVisualPage(page, {
    agents: VISUAL_CLI_AGENTS,
    config: {
      agentId: 'claude',
      agentModels: { claude: { model: 'default', reasoning: 'default' } },
    },
  });
  await gotoVisualHome(page);
  await gotoVisualWorkspace(page);

  const menu = await prepareVisualAvatarMenu(page);
  // Always-expanded list — no click-to-open dropdown, no search box.
  await expect(menu.getByRole('menuitemradio', { name: /Sonnet \(alias\)/i })).toBeVisible();
  await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveCount(1);

  await captureVisual(page, 'visual-project-avatar-model-dropdown');
  await captureVisualTarget(page, 'visual-project-avatar-model-dropdown-popover', menu);
});
