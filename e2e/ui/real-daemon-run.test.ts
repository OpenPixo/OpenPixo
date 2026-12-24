import {
  panelFileLabel,
  openPanelFile,
  selectPanelView,
  openAllProjectFiles,
} from '@/playwright/workspace';
import { expect, test } from '@/playwright/suite';
import { ACTIVE_ARTIFACT_PREVIEW_SELECTOR } from '@/playwright/artifact-preview';
import { join } from 'node:path';
import { createProjectViaApi } from '@/playwright/local-project';
import { runErrorCard } from '@/playwright/chat';
import type { Locator, Page, Request, Response } from '@playwright/test';
import {
  createFakeAgentRuntimes,
  FAKE_AGENT_RUNTIME_IDS,
} from '@/playwright/fake-agents';
import { trackRunRequests } from '@/playwright/mock-factory';
import type { FakeAgentId } from '@/playwright/fake-agents';
import { T } from '@/timeouts';

const STORAGE_KEY = 'pixo:config';
const EXPERIENCE_SURVEY_RETIRED_KEY = 'pixo:experience-survey:v1:retired';
const EXPERIENCE_SURVEY_DELIVERIES_KEY = 'pixo:experience-survey:v1:deliveries';
const GENERATED_FILE = 'real-daemon-smoke.html';
const GENERATED_HEADING = 'Real Daemon Smoke';
const EDITED_GENERATED_HEADING = 'Real Daemon Smoke Edited';
const CHUNKED_FILE = 'chunked-daemon-smoke.html';
const CHUNKED_HEADING = 'Chunked Daemon Smoke';
const DELAYED_FILE = 'delayed-daemon-smoke.html';
const DELAYED_HEADING = 'Delayed Daemon Smoke';
const SLOW_RELOAD_FILE = 'slow-reload-daemon-smoke.html';
const SLOW_RELOAD_HEADING = 'Slow Reload Daemon Smoke';
const FOLLOW_UP_FILE = 'follow-up-daemon-smoke.html';
const DECK_DIRECT_NAVIGATION_BUDGET_MS = 2_500;
const MEDIA_ONLY_FILE = 'media-only.png';
let fakeRuntimes: Awaited<ReturnType<typeof createFakeAgentRuntimes>>;

function artifactPreview(page: Page) {
  return page.locator(ACTIVE_ARTIFACT_PREVIEW_SELECTOR).first();
}

function artifactPreviewFrame(page: Page) {
  return page.frameLocator(ACTIVE_ARTIFACT_PREVIEW_SELECTOR);
}

// No serial mode: every test performs its full setup in beforeEach (config
// reset, localStorage seed, fake agent config) and creates its own project,
// so tests hold order-independent. Keeping the file splittable matters for
// the CI shard matrix — a serial group is atomic within one shard and this
// file's chain alone would floor the UI wall time.

test.beforeAll(async ({ toolsDev }) => {
  fakeRuntimes = await createFakeAgentRuntimes({
    root: join(toolsDev.root, 'scratch', 'fake-agent-runtimes'),
  });
});

test.beforeEach(async ({ page }) => {
  test.setTimeout(T.xlong);

  await resetDaemonAppConfig(page);

  await page.addInitScript(({ key, codexEnv }) => {
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        mode: 'daemon',
        apiKey: '',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-4-5',
        agentId: 'codex',
        skillId: null,
        onboardingCompleted: true,
        agentModels: { codex: { model: 'default', reasoning: 'default' } },
        agentCliEnv: { codex: codexEnv },
      }),
    );
  }, { key: STORAGE_KEY, codexEnv: fakeRuntimes.codex.env });

  await configureFakeAgent(page, 'codex');
});

test.afterEach(async ({ page }) => {
  await resetDaemonAppConfig(page);
});

test('[P0] real daemon run streams, persists, and previews an artifact', async ({ page }) => {
  await createProject(page, 'Real daemon run smoke');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic smoke artifact');

  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [GENERATED_FILE]);
  await expect(artifactPreview(page)).toBeVisible();
  const frame = artifactPreviewFrame(page);
  await expect(frame.getByRole('heading', { name: GENERATED_HEADING })).toBeVisible();
  await expectGeneratedPreviewToRemainStable(page, GENERATED_HEADING);

  const rawResponse = await page.request.get(`/api/projects/${projectId}/raw/${GENERATED_FILE}`, {
    headers: { Origin: 'null' },
  });
  expect(rawResponse.ok(), await rawResponse.text()).toBeTruthy();
  expect(rawResponse.headers()['access-control-allow-origin']).toBe('*');
  expect(rawResponse.headers()['content-type']).toContain('text/html');
  expect(await rawResponse.text()).toContain(GENERATED_HEADING);

  await expectProjectFileToContain(page, projectId, GENERATED_FILE, GENERATED_HEADING);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await expect(artifactPreview(page)).toBeVisible();
  await expect(artifactPreviewFrame(page).getByRole('heading', { name: GENERATED_HEADING })).toBeVisible();
  await expectProjectFileToContain(page, projectId, GENERATED_FILE, GENERATED_HEADING);
});

test('[P1] execution plan connector stops before completed status markers', async ({ page }) => {
  await createProject(page, 'Execution plan connector geometry', 'claude');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Emit an unfinished-todo run');

  const completedSummary = page.locator('summary').filter({ hasText: 'Draft layout' });
  await expect(completedSummary).toBeVisible({ timeout: 15_000 });
  await expect(completedSummary.getByRole('img', { name: 'Done' })).toBeVisible();

  const geometry = await completedSummary.evaluate((summary) => {
    const row = summary.parentElement;
    const marker = summary.querySelector<HTMLElement>('[role="img"]');
    if (!row || !marker) throw new Error('execution-plan row or marker is missing');

    const rowRect = row.getBoundingClientRect();
    const markerRect = marker.getBoundingClientRect();
    const connector = window.getComputedStyle(row, '::before');
    const connectorTop = Number.parseFloat(connector.top);

    return {
      connectorContent: connector.content,
      connectorStart: rowRect.top + connectorTop,
      markerBottom: markerRect.bottom,
    };
  });

  expect(geometry.connectorContent).not.toBe('none');
  expect(geometry.connectorStart).toBeGreaterThanOrEqual(geometry.markerBottom);
});

test('[P1] delivered artifact opens the one-time experience survey and accepts an Other response', async ({ page }) => {
  await enableExperienceSurvey(page);
  await createProject(page, 'Delivered artifact survey smoke');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic smoke artifact');

  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [GENERATED_FILE]);
  await expect(artifactPreviewFrame(page).getByRole('heading', { name: GENERATED_HEADING })).toBeVisible();

  const survey = page.getByRole('dialog', {
    name: /We'd love your feedback — help improve Open ?Design/,
  });
  const recommendation = survey.getByText(
    /How likely are you to recommend Open ?Design to a colleague or friend\?/,
  );
  await expect(recommendation).toBeVisible({ timeout: T.medium });
  await survey.getByRole('button', { name: '8', exact: true }).click();
  await expect(survey.getByText('Which one should we improve first?')).toBeVisible();
  await survey.getByRole('button', { name: 'Something else', exact: true }).click();
  const other = survey.getByRole('textbox', { name: 'Tell us in your own words' });
  await expect(other).toBeFocused();
  await other.fill('Keep generated artifact previews visible after delivery.');
  await survey.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(survey.getByText('Thank you!')).toBeVisible();

  await expect
    .poll(() => page.evaluate((key) => window.localStorage.getItem(key), EXPERIENCE_SURVEY_RETIRED_KEY))
    .toBe('1');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await expect(survey).toHaveCount(0);
});

test('[P0] local project raw previews load without identity parameters', async ({ page }) => {
  const projectId = `server-derived-raw-${Date.now()}`;
  const { conversationId } = await createProjectViaApi(
    page,
    projectId,
    'Server-derived raw authority',
    undefined,
  );

  expect(conversationId).toBeTruthy();
  const conversationsResponse = await page.request.get(
    `/api/projects/${projectId}/conversations`,
  );
  expect(
    conversationsResponse.ok(),
    await conversationsResponse.text(),
  ).toBeTruthy();
  const messagesResponse = await page.request.get(
    `/api/projects/${projectId}/conversations/${conversationId}/messages`,
  );
  expect(messagesResponse.ok(), await messagesResponse.text()).toBeTruthy();

  const writeResponse = await page.request.post(`/api/projects/${projectId}/files`, {
    data: {
      name: GENERATED_FILE,
      content: `<!doctype html><html><body><h1>${GENERATED_HEADING}</h1></body></html>`,
    },
  });
  expect(writeResponse.ok(), await writeResponse.text()).toBeTruthy();

  const rawPath = `/api/projects/${projectId}/raw/${GENERATED_FILE}`;
  const response = await page.goto(rawPath, { waitUntil: 'domcontentloaded' });
  expect(response?.ok(), await response?.text()).toBeTruthy();
  expect(new URL(page.url()).searchParams.has('workspaceId')).toBe(false);
  expect(new URL(page.url()).searchParams.has('workspaceMemberId')).toBe(false);
  await expect(page.getByRole('heading', { name: GENERATED_HEADING })).toBeVisible();
});

test('[P0] real daemon run persists an artifact streamed across multiple chunks', async ({ page }) => {
  await createProject(page, 'Chunked daemon run smoke');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a chunked deterministic smoke artifact');

  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [CHUNKED_FILE]);
  const frame = artifactPreviewFrame(page);
  await expect(frame.getByRole('heading', { name: CHUNKED_HEADING })).toBeVisible();

  await expectProjectFileToContain(page, projectId, CHUNKED_FILE, CHUNKED_HEADING);
});

test('[P0] real daemon run surfaces process/parser errors in chat', async ({ page }) => {
  await createProject(page, 'Daemon error smoke');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Return an intentional daemon smoke failure');

  const rawError = 'intentional fake codex failure';
  const card = runErrorCard(page);
  await expect(card).toContainText('The task could not be completed', { timeout: 15_000 });
  await expect(card.getByTestId('chat-run-error-description')).toHaveText(
    'This task failed to run. Please retry. If it fails again, please contact support.',
  );
  await expect(card).not.toContainText(rawError);

  const { projectId, conversationId } = await currentProjectContext(page);
  await expectPersistedAssistantErrorDetail(page, projectId, conversationId, rawError);
});

test('[P0] real daemon run classifies a Claude mid-stream socket drop as a retryable connection error', async ({ page }) => {
  await createProject(page, 'Daemon socket-drop smoke', 'claude');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Return a daemon socket-drop failure');

  // The raw SDK error ("The socket connection was closed unexpectedly") is
  // classified as AGENT_CONNECTION_DROPPED and the error card shows the
  // localized chat.connectionDropped copy (en locale here) instead of echoing
  // the raw SDK string verbatim.
  await expect(runErrorCard(page)).toContainText('Check that your network connection is working', {
    timeout: 15_000,
  });
});

test('[P1] real daemon classifies a Claude prompt-too-long result and preserves it across reload', async ({ page }) => {
  await createProject(page, 'Daemon prompt-too-long smoke', 'claude');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Return a Claude prompt-too-long failure');

  const card = runErrorCard(page);
  await expect(card).toContainText('Conversation too long', { timeout: 15_000 });
  await expect(card.getByTestId('chat-run-error-description')).toHaveText(
    'The current context exceeds the length the model can handle. Please start a new conversation and try again.',
  );
  // OPEND-2807 / G16: a failed local CLI run has exactly these three actions.
  await expect(card.getByRole('button')).toHaveText([
    'Contact us', 'Export logs', 'Switch to OpenPixo Cloud',
  ]);
  await expect(card.getByRole('button', { name: /^Retry$/ })).toHaveCount(0);
  // The Cloud action remains in this one error card, with no separate suggestion card.
  await expect(page.getByRole('button', { name: 'Switch to OpenPixo Cloud', exact: true })).toHaveCount(1);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await expect(runErrorCard(page)).toContainText('Conversation too long', { timeout: 15_000 });
  await expect(runErrorCard(page).getByTestId('chat-run-error-description')).toHaveText(
    'The current context exceeds the length the model can handle. Please start a new conversation and try again.',
  );
});

test('[P0] real daemon run supports a follow-up turn in the same project', async ({ page }) => {
  await createProject(page, 'Daemon follow-up smoke');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Create a deterministic smoke artifact');
  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [GENERATED_FILE]);

  await sendPrompt(page, 'Create a follow-up deterministic smoke artifact');
  await expectProjectFilesToContain(page, projectId, [GENERATED_FILE, FOLLOW_UP_FILE]);

  const response = await page.request.get(`/api/projects/${projectId}/files`);
  expect(response.ok()).toBeTruthy();
  const { files } = (await response.json()) as { files: Array<{ name: string }> };
  expect(files.map((file) => file.name)).toEqual(expect.arrayContaining([GENERATED_FILE, FOLLOW_UP_FILE]));

  await expectProjectFileToContain(page, projectId, FOLLOW_UP_FILE, 'Generated after an earlier daemon turn.');
});

test('[P1] plan-document daemon run creates, opens, and restores an editable markdown plan', async ({ page }) => {
  await createProject(page, 'Plan document markdown smoke');
  await expectWorkspaceReady(page);

  // The composer has no session-mode picker any more (#7635); the plan
  // document flow is driven by the prompt (the fake runtime keys on it), and
  // the run carries the conversation's stored design mode.
  await expect(page.getByTestId('chat-composer').getByTestId('composer-mode-trigger')).toHaveCount(0);
  const runRequestPromise = page.waitForRequest(isCreateRunRequest);
  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic plan document');
  const runRequest = await runRequestPromise;
  expect((runRequest.postDataJSON() as { sessionMode?: string }).sessionMode).toBe('design');

  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, ['plan.md']);
  await expectProjectFileToContain(page, projectId, 'plan.md', '# Deterministic Plan');
  await expect(panelFileLabel(page, /plan\.md/i)).toBeVisible();
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /markdown editor/i })).toHaveValue(/Deterministic Plan/);
  await expect(page.getByTestId('chat-composer')).toBeVisible();
  await expect(page.getByTestId('chat-composer-input')).toBeVisible();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);
  await expect(panelFileLabel(page, /plan\.md/i)).toBeVisible();
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /markdown editor/i })).toHaveValue(/Deterministic Plan/);
  await expect(page.getByTestId('chat-composer')).toBeVisible();
});

test('[P1] media-only turn keeps Game selected and queues the generated image on the Library stack', async ({ page }) => {
  await createProject(page, 'Media-only auto-open smoke');
  await expectWorkspaceReady(page);

  // Establish an already-active project file first. Otherwise the workspace's
  // one-time initial-primary-file fallback can open the first project file and
  // mask whether turn-end media selection actually works.
  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic plan document');
  const workspace = page.getByTestId('file-workspace');
  await expect(panelFileLabel(page, /plan\.md/i)).toBeVisible();

  await selectPanelView(page, 'game');
  await sendPrompt(page, 'Create a deterministic media-only artifact');
  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [MEDIA_ONLY_FILE]);
  await expect.poll(async () => (await listConversationMessages(page, projectId, conversationId))
    .filter(message => message.role === 'assistant' && message.runStatus === 'succeeded').length,
  { timeout: T.medium }).toBeGreaterThanOrEqual(2);
  await expect(workspace).toHaveAttribute('data-panel-view', 'game');
  await expect(page.getByTestId('panel-stack-back')).toBeHidden();
  await selectPanelView(page, 'library');

  const mediaItem = panelFileLabel(page, /media-only\.png/i);
  await expect(mediaItem).toBeVisible({ timeout: T.medium });
  await expect(mediaItem).toBeVisible();
  await expect(workspace.getByRole('img', { name: MEDIA_ONLY_FILE })).toBeVisible();

  const rawHref = await workspace.getByRole('link', { name: 'Open' }).getAttribute('href');
  if (!rawHref) throw new Error('media preview did not expose its raw file URL');
  const rawResponse = await page.request.get(rawHref);
  expect(rawResponse.ok(), await rawResponse.text()).toBeTruthy();
  expect(rawResponse.headers()['content-type']).toContain('image/png');
});

// After the user reviews the generated plan and asks for the final deliverable,
// the next Design-mode turn
// writes the HTML as a project file (Write tool, no inline artifact echo) and
// then touches the plan document again. The viewer must auto-open the
// generated HTML instead of staying on the markdown plan.
test('[P1] plan-document generation turn auto-opens the generated HTML file', async ({ page }) => {
  test.setTimeout(120_000);
  await createProject(page, 'Plan document html auto-open smoke', 'claude');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic plan document');
  const { projectId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, ['plan.md']);
  const planItem = panelFileLabel(page, /plan\.md/i);
  await expect(planItem).toBeVisible();

  // Mirror the current fixed-Design interaction: the user reviews and edits the
  // markdown plan in the split editor (autosave on) before asking for the
  // final deliverable.
  const planEditor = page.getByRole('textbox', { name: /markdown editor/i });
  await page.getByRole('tab', { name: 'Code', exact: true }).click();
  await expect(planEditor).toHaveValue(/Deterministic Plan/);
  await planEditor.click();
  await planEditor.press('End');
  await planEditor.pressSequentially('\n- Reviewed by the user before generation.\n', { delay: 10 });
  await expectProjectFileToContain(page, projectId, 'plan.md', 'Reviewed by the user before generation.');

  await sendPrompt(page, 'Generate the deterministic artifact from the plan document');
  await expectProjectFilesToContain(page, projectId, ['index.html', 'plan.md']);
  const htmlItem = panelFileLabel(page, /index\.html/i);
  await expect(htmlItem).toBeVisible({ timeout: 2_000 });
  await expect(htmlItem).toBeVisible();
});

// Regeneration loop: the fixed Design mode can still follow the workflow
// plan → generate → edit the plan → generate AGAIN. On the second generation
// the HTML file already exists, so a pre/post file-name diff sees no "new"
// file — the viewer must still re-focus the regenerated HTML. Uses the codex
// fake runtime (no tool_use events, like most CLI protocols) so the per-write
// auto-open path cannot mask the turn-end selection.
test('[P1] plan-document regeneration re-opens the existing generated HTML file', async ({ page }) => {
  test.setTimeout(120_000);
  await createProject(page, 'Plan document html regen smoke');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a deterministic plan document');
  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, ['plan.md']);
  const workspace = page.getByTestId('file-workspace');
  await expect(panelFileLabel(page, /plan\.md/i)).toBeVisible();

  await sendPrompt(page, 'Generate the deterministic artifact from the plan document');
  await expectProjectFilesToContain(page, projectId, ['index.html', 'plan.md']);
  const htmlItem = panelFileLabel(page, /index\.html/i);
  await expect(htmlItem).toBeVisible({ timeout: 15_000 });
  await expect(htmlItem).toBeVisible();

  // The user goes back to the plan document to revise it...
  await openPanelFile(page, 'plan.md');
  await expect(panelFileLabel(page, /plan\.md/i)).toBeVisible();

  // ...and asks for another generation. index.html is rewritten in place —
  // no new file name appears, but the fresh deliverable must take focus.
  await sendPrompt(page, 'Generate the deterministic artifact from the plan document');
  await expect
    .poll(async () => {
      const messages = await listConversationMessages(page, projectId, conversationId);
      return messages.filter((m) => m.role === 'assistant' && m.runStatus === 'succeeded').length;
    }, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(3);
  await expect(htmlItem).toBeVisible({ timeout: T.medium });
});

test('[P0] real daemon run restores a delayed artifact turn after reload', async ({ page }) => {
  await createProject(page, 'Delayed daemon reload smoke');
  await expectWorkspaceReady(page);

  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await sendPrompt(page, 'Create a delayed deterministic smoke artifact');
  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [DELAYED_FILE], 20_000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);

  await expectProjectFilesToContain(page, projectId, [DELAYED_FILE]);
  await expectPersistedAssistantContent(
    page,
    projectId,
    conversationId,
    'I recovered the delayed reasoning path and will persist the artifact now.',
  );
  const frame = artifactPreviewFrame(page);
  await expect(frame.getByRole('heading', { name: DELAYED_HEADING })).toBeVisible();

  const files = await listProjectFiles(page, projectId);
  expect(files.map((file) => file.name)).toEqual(expect.arrayContaining([DELAYED_FILE]));
  await expectProjectFileToContain(page, projectId, DELAYED_FILE, 'Generated after a delayed daemon turn.');

  await expectRestoredDelayedAssistantMessage(page, projectId, conversationId, {
    // The fixture skips the discovery brief. Reload must not duplicate the turn.
    expectedUserMessages: 1,
    expectedAssistantMessages: 1,
    requireRunId: true,
    expectedThinking: false,
  });
});

test('[P1] real daemon run reconnects after reload while the run is still active', async ({ page }) => {
  test.setTimeout(90_000);

  await createProject(page, 'Running daemon reload smoke');
  await expectWorkspaceReady(page);

  const runResponse = await sendPrompt(page, 'Create a slow reload deterministic smoke artifact');
  const { runId } = (await runResponse.json()) as { runId: string };
  await expect
    .poll(async () => {
      const status = await page.request.get(`/api/runs/${runId}`);
      if (!status.ok()) return `http-${status.status()}`;
      return ((await status.json()) as { status: string }).status;
    }, { timeout: 10_000 })
    .toBe('running');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);

  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [SLOW_RELOAD_FILE], 40_000);
  // The reattached run queues its artifact on Library's stack; 游戏 stays selected.
  await selectPanelView(page, 'library');
  await expect(panelFileLabel(page, SLOW_RELOAD_FILE)).toBeVisible();
  await expect(artifactPreviewFrame(page).getByRole('heading', { name: SLOW_RELOAD_HEADING })).toBeVisible();
  await expectRestoredDelayedAssistantMessage(page, projectId, conversationId, {
    requireRunId: true,
    expectedThinking: false,
    producedFiles: [SLOW_RELOAD_FILE],
  });
});

// Regression spec for #4607: when the page is reloaded while a real daemon
// run is still active and then reattaches, the artifact write must complete and
// be recorded on the assistant message.  The bug manifests as producedFiles
// being empty even after runStatus reaches succeeded.
test('[P1] artifact persistence survives page reload during an active real daemon run', async ({ page }) => {
  test.setTimeout(120_000);

  await createProject(page, 'Running daemon reload smoke');
  await expectWorkspaceReady(page);

  // Send a prompt that makes the fake agent delay 15 s before emitting the
  // artifact, giving us a reliable window to reload mid-run.
  const runResponse = await sendPrompt(page, 'Create a slow reload deterministic smoke artifact');
  const { runId } = (await runResponse.json()) as { runId: string };

  // Wait until the run is actually in-flight before reloading.
  await expect
    .poll(async () => {
      const status = await page.request.get(`/api/runs/${runId}`);
      if (!status.ok()) return `http-${status.status()}`;
      return ((await status.json()) as { status: string }).status;
    }, { timeout: 10_000 })
    .toBe('running');

  // Capture the conversation identity BEFORE reload so the post-reload poll
  // asserts against the *same* conversation.  Picking by updatedAt after reload
  // would pass even if reattach regressed by switching or recreating the
  // conversation, masking the real failure.
  const { projectId, conversationId } = await currentProjectContext(page);

  // Reload while the run is still active — this is the reattach trigger.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);

  // Criterion 1 + 2: run reaches succeeded and the assistant message is still
  // attached to the original conversation (asserting assistantMessages === 1).
  await expect
    .poll(async () => {
      const messages = await listConversationMessages(page, projectId, conversationId);
      const assistant = messages.find((m) => m.role === 'assistant');
      return {
        runStatus: assistant?.runStatus ?? null,
        assistantMessages: messages.filter((m) => m.role === 'assistant').length,
      };
    }, { timeout: 50_000 })
    .toEqual({ runStatus: 'succeeded', assistantMessages: 1 });

  // Criterion 3: the generated file is written to project storage.
  await expectProjectFileToContain(page, projectId, SLOW_RELOAD_FILE, SLOW_RELOAD_HEADING);

  // Criterion 4: producedFiles on the assistant message records the artifact
  // AND the message retains its runId (proves it was reattached in-place,
  // not recreated).  This is the primary regression assertion — the bug
  // leaves producedFiles empty.
  await expectRestoredDelayedAssistantMessage(page, projectId, conversationId, {
    requireRunId: true,
    producedFiles: [SLOW_RELOAD_FILE],
    expectedThinking: false,
  });
  // Criterion 4b: the runId must equal the *original* runId captured before
  // reload — requireRunId:true above only proves *some* runId is present, not
  // that the message was reattached in-place rather than recreated with a new id.
  await expect
    .poll(async () => {
      const messages = await listConversationMessages(page, projectId, conversationId);
      const assistant = messages.find((m) => m.role === 'assistant');
      return assistant?.runId ?? null;
    }, { timeout: 5_000 })
    .toBe(runId);

  // Criterion 5: the artifact preview restores on Library's stack and renders
  // the artifact heading.
  await selectPanelView(page, 'library');
  await expect(artifactPreviewFrame(page).getByRole('heading', { name: SLOW_RELOAD_HEADING })).toBeVisible({ timeout: 15_000 });
});

test('[P1] real daemon run survives reload before the create response reaches the browser', async ({ page }) => {
  await createProject(page, 'Delayed daemon create-response reload smoke');
  await expectWorkspaceReady(page);

  await sendPromptAndReloadBeforeCreateResponse(
    page,
    'Create a delayed deterministic smoke artifact',
  );
  await expectWorkspaceReady(page);

  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [DELAYED_FILE], 20_000);
  await expectPersistedAssistantContent(
    page,
    projectId,
    conversationId,
    'I recovered the delayed reasoning path and will persist the artifact now.',
  );

  await expectRestoredDelayedAssistantMessage(page, projectId, conversationId, {
    requireRunId: true,
    expectedAssistantMessages: 2,
    expectedThinking: false,
  });
});

test('[P0] empty daemon output fails cleanly, persists after reload, and does not leave ghost files', async ({ page }) => {
  await createProject(page, 'Empty daemon failure smoke');
  await expectWorkspaceReady(page);

  await sendPrompt(page, 'Return an empty daemon smoke response');

  const rawError = 'Agent completed without producing any output.';
  const card = runErrorCard(page);
  await expect(card).toContainText('Unable to generate content', { timeout: 15_000 });
  await expect(card).toContainText('The AI could not generate content. Please start the task again, or switch models and try again.');
  await expect(card).not.toContainText(rawError);

  const { projectId, conversationId } = await currentProjectContext(page);
  await expectPersistedAssistantErrorDetail(page, projectId, conversationId, rawError);
  await expect.poll(async () => {
    const messages = await listConversationMessages(page, projectId, conversationId);
    return messages.find((message) => message.role === 'assistant')?.runStatus ?? 'missing';
  }, { timeout: 15_000 }).toBe('failed');
  expect(await listProjectFiles(page, projectId)).toEqual([]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);
  await expect(runErrorCard(page)).toContainText('Unable to generate content');
  await expect(runErrorCard(page)).toContainText('The AI could not generate content. Please start the task again, or switch models and try again.');
  await expect(runErrorCard(page)).not.toContainText(rawError);
  expect(await listProjectFiles(page, projectId)).toEqual([]);
});

test('[P0] separate projects keep daemon artifacts isolated across recent-project navigation', async ({ page }) => {
  test.setTimeout(2 * T.xlong); // Two complete real-daemon turns and two restores.
  const fileButton = (name: string) => page.getByTestId('file-workspace')
    .getByRole('button', { name: name + ' HTML page', exact: true });
  await createProject(page, 'Real daemon isolation alpha');
  await expectWorkspaceReady(page);
  await sendAndFinish(page, 'Create a deterministic smoke artifact');
  const alpha = await currentProjectContext(page);
  await expectProjectFilesToContain(page, alpha.projectId, [GENERATED_FILE]);

  await leaveProjectForEntry(page);

  await createProject(page, 'Real daemon isolation beta');
  await expectWorkspaceReady(page);
  await sendAndFinish(page, 'Create a follow-up deterministic smoke artifact');
  const beta = await currentProjectContext(page);
  await expectProjectFilesToContain(page, beta.projectId, [FOLLOW_UP_FILE]);
  expect(beta.projectId).not.toBe(alpha.projectId);

  await leaveProjectForEntry(page);
  await page.getByTestId('project-conversation-group').getByText('Real daemon isolation alpha', { exact: true }).click();
  await expectWorkspaceReady(page);
  expect((await currentProjectContext(page)).projectId).toBe(alpha.projectId);
  await openAllProjectFiles(page);
  await expect(fileButton(GENERATED_FILE)).toBeVisible();
  await expect(fileButton(FOLLOW_UP_FILE)).toHaveCount(0);
  expect((await listProjectFiles(page, alpha.projectId)).map((file) => file.name)).toEqual([GENERATED_FILE]);

  await leaveProjectForEntry(page);
  await page.getByTestId('project-conversation-group').getByText('Real daemon isolation beta', { exact: true }).click();
  await expectWorkspaceReady(page);
  expect((await currentProjectContext(page)).projectId).toBe(beta.projectId);
  await openAllProjectFiles(page);
  await expect(fileButton(FOLLOW_UP_FILE)).toBeVisible();
  await expect(fileButton(GENERATED_FILE)).toHaveCount(0);
  expect((await listProjectFiles(page, beta.projectId)).map((file) => file.name)).toEqual([FOLLOW_UP_FILE]);
});

test('[P0] real daemon run previews an artifact from a fake OpenCode runtime', async ({ page }) => {
  await createProject(page, 'Fake OpenCode runtime smoke', 'opencode');
  await expectWorkspaceReady(page);

  const runResponse = await sendPrompt(page, 'Fake runtime smoke for opencode');
  expectCreateRunAgentId(runResponse, 'opencode');

  const fileName = 'fake-agent-runtime-opencode.html';
  const heading = 'Fake Agent Runtime opencode';
  // Review generated output in Library; background turns never switch views.
  await selectPanelView(page, 'library');
  await expect(panelFileLabel(page, fileName)).toBeVisible({ timeout: 15_000 });
  const frame = artifactPreviewFrame(page);
  await expect(frame.getByRole('heading', { name: heading })).toBeVisible();

  const { projectId } = currentProject(page);
  await expectProjectFileToContain(page, projectId, fileName, heading);
});

test('[P2] OpenCode non-zero tool results trigger and persist the repeated-failure warning', async ({ page }) => {
  await createProject(page, 'OpenCode repeated tool failure smoke', 'opencode');
  await expectWorkspaceReady(page);

  const runResponse = await sendPrompt(page, 'Return repeated OpenCode tool failures');
  expectCreateRunAgentId(runResponse, 'opencode');

  const warning = 'Heads up — the agent has repeated a failing bash call 4× and may be stuck.';
  await expect(page.getByText(warning, { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Stopped retrying after repeated tool failures.', { exact: true })).toBeVisible();

  const { projectId, conversationId } = await currentProjectContext(page);
  await expect.poll(async () => {
    const messages = await listConversationMessages(page, projectId, conversationId);
    const assistant = messages.find((message) => message.role === 'assistant');
    return {
      runStatus: assistant?.runStatus ?? null,
      failedToolResults: assistant?.events?.filter(
        (event) => event.kind === 'tool_result' && event.isError === true,
      ).length ?? 0,
      warningDetails: assistant?.events?.filter(
        (event) => event.kind === 'status' && event.detail === warning,
      ).length ?? 0,
    };
  }, { timeout: 15_000 }).toEqual({
    runStatus: 'succeeded',
    failedToolResults: 4,
    warningDetails: 1,
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);
  await expect(page.getByText(warning, { exact: true })).toBeVisible();
  await expect(page.getByText('Stopped retrying after repeated tool failures.', { exact: true })).toBeVisible();
});

test('[P1] BYOK OpenCode run is blocked before spawn when provider config is missing', async ({ page }) => {
  await createByokOpenCodeProject(page, 'BYOK OpenCode missing provider smoke');
  await expectWorkspaceReady(page);
  const projectUrl = page.url();

  // The client-side BYOK preflight (apps/web byok/preflight) catches a missing
  // provider before any POST: it blocks the submit and opens the execution
  // Settings section for the user to complete the config. So "fails clearly
  // before spawn" now means no create-run request is issued and the preflight
  // surfaces the fix, not a daemon-side failed run.
  const runRequests = trackRunRequests(page);

  const { projectId } = await currentProjectContext(page);
  const input = page.getByTestId('chat-composer-input');
  await input.click();
  await input.fill('Create a BYOK OpenCode missing provider smoke artifact');
  await expect(input).toHaveText('Create a BYOK OpenCode missing provider smoke artifact');
  await page.getByTestId('chat-send').click();

  // The preflight opens the execution-mode Settings section.
  const settings = page.locator('.modal-settings');
  await expect(settings).toBeVisible({ timeout: 15_000 });
  await expect(settings.getByRole('tablist', { name: 'Execution mode' })).toBeVisible();

  // No run was created and no artifact was produced — the block is pre-spawn.
  await runRequests.expectNone({
    timeout: 1_000,
    message: 'missing BYOK provider should block before POST /api/runs',
  });
  runRequests.dispose?.();
  expect(await listProjectFiles(page, projectId)).toEqual([]);

  await page.goto(projectUrl, { waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectWorkspaceReady(page);
  expect(await listProjectFiles(page, projectId)).toEqual([]);
});

test('[P1] plugin authoring produces a generated-plugin scaffold with action cards', async ({ page }) => {
  await configureFakeAgent(page, 'codex');
  await installBrowserAgentConfig(page, 'codex');
  await gotoEntryHome(page);
  await setBrowserAgentConfig(page, 'codex');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await setBrowserAgentConfig(page, 'codex');
  await configureFakeAgent(page, 'codex');
  await expectBrowserAgentConfig(page, 'codex');
  await dismissPrivacyDialog(page);

  // Enter plugin authoring through the current Plugins Add panel. The
  // agent-assisted option hands its prompt back to the Home composer; the
  // scaffold and action cards below remain the end-to-end oracle.
  await page.goto('/plugins', { waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByTestId('plugin-create-with-agent').click();
  await expect(page.getByTestId('home-hero-input')).toHaveText(/Create an OpenPixo plugin for:/);

  const projectRequestPromise = page.waitForRequest(isCreateProjectRequest);
  const runRequestPromise = page.waitForRequest(isCreateRunRequest);
  await page.getByTestId('home-hero-submit').click();

  const projectRequest = await projectRequestPromise;
  const projectBody = projectRequest.postDataJSON() as {
    pluginId?: string;
    pendingPrompt?: string;
  };
  expect(projectBody.pluginId).toBe('pixo-plugin-authoring');
  expect(projectBody.pendingPrompt).toContain('produce a folder named generated-plugin');

  const runRequest = await runRequestPromise;
  const runBody = runRequest.postDataJSON() as { message?: string; agentId?: string };
  expect(runBody.agentId).toBe('codex');
  expect(runBody.message).toContain('produce a folder named generated-plugin');

  await expectWorkspaceReady(page);
  const { projectId, conversationId } = await currentProjectContext(page);
  await expectProjectFilesToContain(page, projectId, [
    'generated-plugin/pixo.json',
    'generated-plugin/SKILL.md',
    'generated-plugin/examples/demo.md',
  ]);
  await expectProjectFileToContain(page, projectId, 'generated-plugin/pixo.json', '"name": "generated-plugin"');
  await expectProjectFileToContain(page, projectId, 'generated-plugin/SKILL.md', '# Generated Plugin');

  await expectRestoredDelayedAssistantMessage(page, projectId, conversationId, {
    producedFiles: [
      'generated-plugin/examples/demo.md',
      'generated-plugin/SKILL.md',
      'generated-plugin/pixo.json',
    ],
    expectedThinking: false,
  });

  await expect(page.getByText('Files from this turn')).toBeVisible();
  await expect(page.getByTestId('assistant-plugin-actions-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('assistant-plugin-install-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('assistant-plugin-publish-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('assistant-plugin-contribute-generated-plugin')).toBeVisible();

  // The run queues the produced file in Library; the plugin-folder card lives in
  // the Files ("All project files") view, so navigate there first.
  await openAllProjectFiles(page);
  await expect(page.getByTestId('design-plugin-folder-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('design-plugin-folder-install-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('design-plugin-folder-publish-generated-plugin')).toBeVisible();
  await expect(page.getByTestId('design-plugin-folder-contribute-generated-plugin')).toBeVisible();
});

test('[P0] real daemon run supports fake non-Codex runtime protocols', async ({ page }) => {
  test.setTimeout(180_000);

  for (const agentId of FAKE_AGENT_RUNTIME_IDS) {
    await test.step(agentId, async () => {
      await configureFakeAgent(page, agentId);
      const projectId = `fake-runtime-${agentId}-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
      const { conversationId } = await createProjectViaApi(page, projectId, `Fake ${agentId} runtime smoke`);
      const expectedArtifact = `fake-agent-runtime-${agentId}`;

      expect(conversationId).toBeTruthy();
      await startRunAndWaitForSuccess(page, {
        agentId,
        projectId,
        conversationId,
        message: `Fake runtime smoke for ${agentId}`,
        expectedOutput: expectedArtifact,
      });
    });
  }
});

async function createProject(
  page: Page,
  name: string,
  agentId: FakeAgentId = 'codex',
  conversationMode?: 'design' | 'chat' | 'plan',
) {
  const projectId = `real-daemon-${name}-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  await configureFakeAgent(page, agentId);
  await installBrowserAgentConfig(page, agentId);
  // Keep the branch's conversation-scoped landing (createProjectViaApi returns
  // the seeded conversation here), and take #6161's two improvements: the
  // post-navigation `configureFakeAgent` + `setBrowserAgentConfig` pair is the
  // redundant setup it removed — `installBrowserAgentConfig` above already
  // seeded it — and the goto is guarded against the aborted-navigation races a
  // domcontentloaded wait can lose to.
  const { conversationId } = await createProjectViaApi(
    page,
    projectId,
    name,
    conversationMode,
  );
  try {
    await page.goto(`/projects/${projectId}/conversations/${conversationId}`, {
      waitUntil: 'domcontentloaded',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/ERR_ABORTED|frame was detached/i.test(message)) throw error;
  }
  await waitForLoadingToClear(page);
  await expectBrowserAgentConfig(page, agentId);
  await dismissPrivacyDialog(page);
}

async function expectFakeAgentRuntime(
  page: Page,
  agentId: string,
  version: string,
): Promise<void> {
  const response = await page.request.get('/api/agents');
  expect(response.ok(), await response.text()).toBeTruthy();
  const body = await response.json() as {
    agents?: Array<{ id: string; available: boolean; version?: string }>;
  };
  expect(body.agents?.find((agent) => agent.id === agentId)).toMatchObject({
    available: true,
    version,
  });
}

async function expectDeckThumbnailNavigationUnderBudget(page: Page): Promise<void> {
  const thumbnails = page.locator('.deck-thumbnail-button');
  await expect(thumbnails).toHaveCount(3, { timeout: T.medium });
  await expect(thumbnails.nth(0)).toHaveAttribute('aria-current', 'true');

  const startedAt = Date.now();
  await thumbnails.nth(2).click();
  await expect(thumbnails.nth(2)).toHaveAttribute('aria-current', 'true', {
    timeout: DECK_DIRECT_NAVIGATION_BUDGET_MS,
  });
  expect(
    Date.now() - startedAt,
    'thumbnail navigation must complete before the old ~3 second fallback delay',
  ).toBeLessThan(DECK_DIRECT_NAVIGATION_BUDGET_MS);
  await expect(artifactPreviewFrame(page).getByText('Matrix Slide Three')).toBeVisible();
}

async function createByokOpenCodeProject(page: Page, name: string) {
  await configureByokOpenCodeWithoutProvider(page);
  await installBrowserByokOpenCodeConfig(page);
  await gotoEntryHome(page);
  await setBrowserByokOpenCodeConfig(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await setBrowserByokOpenCodeConfig(page);
  await configureByokOpenCodeWithoutProvider(page);
  await expectBrowserAgentConfig(page, 'byok-opencode');
  await dismissPrivacyDialog(page);
  const projectId = `real-daemon-${name}-${Date.now()}`.replace(/[^A-Za-z0-9._-]/g, '-');
  await createProjectViaApi(page, projectId, name);
  await openProjectFromProjectsView(page, projectId);
}

async function openProjectFromProjectsView(page: Page, projectId: string) {
  await page.goto(`/projects/${projectId}`, { waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
}

async function leaveProjectForEntry(page: Page) {
  const sidebar = page.locator('[data-sidebar-ready="true"]');
  await expect(sidebar).toBeVisible();
  const toggle = sidebar.getByTestId('entry-nav-rail-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await sidebar.getByTestId('entry-nav-home').click();
  await expect(page.getByTestId('home-hero')).toBeVisible();
  await expect(page.getByTestId('file-workspace')).toHaveCount(0);
}

async function gotoEntryHome(page: Page) {
  // Hold until the async projects list settles: its late resolution re-renders
  // the home hero (the rail's 最近项目 rows mounting), which keeps controls
  // like the shortcuts trigger unstable under CI timing. Arm before navigating.
  const projectsSettled = page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/projects' &&
        response.request().method() === 'GET',
      { timeout: 10_000 },
    )
    .catch(() => null);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitForLoadingToClear(page);
  await projectsSettled;
  const privacyDialog = page.getByRole('dialog').filter({ hasText: 'Help us improve OpenPixo' });
  if (await privacyDialog.isVisible()) {
    await privacyDialog.getByRole('button', { name: /I get it|not now|got it|don't share/i }).click();
    await expect(privacyDialog).toHaveCount(0);
  }
  await expect(page.getByTestId('home-hero')).toBeVisible();
  await expect(page.getByTestId('home-hero-input')).toBeVisible();
}

async function expectWorkspaceReady(page: Page) {
  await waitForLoadingToClear(page);
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('chat-composer')).toBeVisible();
  await expect(page.getByTestId('chat-composer-input')).toBeVisible();
  await expect(page.getByTestId('file-workspace')).toBeVisible();
}

async function sendPrompt(page: Page, prompt: string, responseTimeout = T.medium) {
  const input = page.getByTestId('chat-composer-input');
  const sendButton = page.getByTestId('chat-send');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.click();
  await input.fill(prompt);
  await expect(input).toHaveText(prompt);
  await expect(sendButton).toBeEnabled();
  // Split the diagnosis on timeout: track whether the create-run POST was
  // ever issued, so a failure distinguishes "the click never produced a
  // request" (composer/overlay problem) from "the daemon did not answer in
  // time" (runtime problem).
  let createRunRequestSent = false;
  const markRequest = (request: Request) => {
    if (isCreateRunRequest(request)) createRunRequestSent = true;
  };
  page.on('request', markRequest);
  let response: Response;
  try {
    [response] = await Promise.all([
      page.waitForResponse(isCreateRunResponse, { timeout: responseTimeout }),
      sendButton.click(),
    ]);
  } catch (error) {
    throw new Error(
      `sendPrompt did not observe a create-run response (POST /api/runs ${
        createRunRequestSent ? 'was sent but not answered in time' : 'was never issued'
      })`,
      { cause: error },
    );
  } finally {
    page.off('request', markRequest);
  }
  expect(response.ok(), `POST /api/runs returned ${response.status()}`).toBeTruthy();
  return response;
}

async function sendPromptAndReloadBeforeCreateResponse(page: Page, prompt: string) {
  const input = page.getByTestId('chat-composer-input');
  const sendButton = page.getByTestId('chat-send');
  let releaseResponse!: () => void;
  const releaseResponsePromise = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let createResponseReady = false;
  const runRoute = '**/api/runs';

  await page.route(runRoute, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    createResponseReady = true;
    await releaseResponsePromise;
    await route.fulfill({ response }).catch(() => {});
  });

  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.click();
  await input.fill(prompt);
  await expect(input).toHaveText(prompt);
  await expect(sendButton).toBeEnabled();
  await sendButton.click();
  await expect.poll(() => createResponseReady, { timeout: 10_000 }).toBe(true);

  await page.reload({ waitUntil: 'domcontentloaded' });
  releaseResponse();
  await page.unroute(runRoute).catch(() => {});
}

async function dismissPrivacyDialog(page: Page) {
  const privacyDialog = page.getByRole('dialog').filter({ hasText: 'Help us improve OpenPixo' });
  if (await privacyDialog.isVisible()) {
    await privacyDialog.getByRole('button', { name: /I get it|not now|got it|don't share/i }).click();
    await expect(privacyDialog).toHaveCount(0);
  }
}

async function waitForLoadingToClear(page: Page) {
  await page.getByText('Loading OpenPixo…').waitFor({ state: 'hidden', timeout: T.long });
}

async function clickVisible(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: T.medium });
  await locator.evaluate((element: HTMLElement) => element.click());
}

async function expectGeneratedPreviewToRemainStable(page: Page, heading: string) {
  const preview = artifactPreview(page);
  const original = await preview.elementHandle();
  if (!original) throw new Error('generated artifact preview iframe is missing');

  // The regression happened after the first successful paint: the file-route
  // commit briefly re-entered materialization, remounted the pooled iframe,
  // and Electron cancelled its srcdoc navigation. Observe the already-painted
  // frame through that settle window instead of accepting one transiently
  // successful visibility check.
  await original.evaluate(async (frame) => {
    const startedAt = performance.now();
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (!frame.isConnected) {
          reject(new Error('generated artifact preview iframe was detached after first paint'));
          return;
        }
        const style = getComputedStyle(frame);
        const rect = frame.getBoundingClientRect();
        if (
          style.display === 'none'
          || style.visibility === 'hidden'
          || Number(style.opacity) === 0
          || rect.width === 0
          || rect.height === 0
        ) {
          reject(new Error('generated artifact preview became hidden after first paint'));
          return;
        }
        const blockingSurface = Array.from(
          document.querySelectorAll<HTMLElement>('.viewer-loading, .viewer-empty'),
        ).some((element) => {
          const candidateStyle = getComputedStyle(element);
          return candidateStyle.display !== 'none'
            && candidateStyle.visibility !== 'hidden'
            && Number(candidateStyle.opacity) !== 0
            && element.getClientRects().length > 0;
        });
        if (blockingSurface) {
          reject(new Error('loading or empty state masked the generated artifact after first paint'));
          return;
        }
        if (performance.now() - startedAt >= 1_200) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });

  expect(
    await preview.evaluate((frame, firstFrame) => frame === firstFrame, original),
    'generated artifact preview iframe was replaced after first paint',
  ).toBe(true);
  await expect(artifactPreviewFrame(page).getByRole('heading', { name: heading })).toBeVisible();
}

async function enableExperienceSurvey(page: Page) {
  const response = await page.request.put('/api/app-config', {
    data: {
      telemetry: { metrics: true, content: false, artifactManifest: false },
      privacyDecisionAt: 1,
    },
  });
  expect(response.ok()).toBeTruthy();

  await page.addInitScript(({ configKey, deliveriesKey, retiredKey }) => {
    const resetMarker = 'pixo-e2e:experience-survey-reset';
    if (window.sessionStorage.getItem(resetMarker) !== '1') {
      window.localStorage.removeItem(deliveriesKey);
      window.localStorage.removeItem(retiredKey);
      window.sessionStorage.setItem(resetMarker, '1');
    }
    const parsed = JSON.parse(window.localStorage.getItem(configKey) ?? '{}') as Record<string, unknown>;
    parsed.privacyDecisionAt = 1;
    parsed.telemetry = { metrics: true, content: false, artifactManifest: false };
    window.localStorage.setItem(configKey, JSON.stringify(parsed));
  }, {
    configKey: STORAGE_KEY,
    deliveriesKey: EXPERIENCE_SURVEY_DELIVERIES_KEY,
    retiredKey: EXPERIENCE_SURVEY_RETIRED_KEY,
  });
}

async function configureFakeAgent(page: Page, agentId: FakeAgentId) {
  const runtime = fakeRuntimes[agentId];
  const response = await page.request.put('/api/app-config', {
    data: {
      onboardingCompleted: true,
      agentId,
      agentModels: { [agentId]: { model: 'default', reasoning: 'default' } },
      agentCliEnv: { [agentId]: runtime.env },
      skillId: null,
    },
  });
  expect(response.ok()).toBeTruthy();
}

async function configureByokOpenCodeWithoutProvider(page: Page) {
  const response = await page.request.put('/api/app-config', {
    data: {
      onboardingCompleted: true,
      agentId: 'byok-opencode',
      agentModels: { 'byok-opencode': { model: 'default', reasoning: 'default' } },
      // byok-opencode availability resolves through the `opencode` agent's
      // configured cli env (daemon detection maps byok-opencode → opencode).
      // Point it at the fake runtime binary: runners without a real
      // `opencode` on PATH otherwise report the agent unavailable and the
      // web composer refuses to POST /api/runs at all. The run still fails
      // pre-spawn on the missing provider config — this spec's oracle — so
      // the fake binary is never executed.
      agentCliEnv: { opencode: fakeRuntimes.opencode.env },
      skillId: null,
    },
  });
  expect(response.ok()).toBeTruthy();
}

async function setBrowserAgentConfig(page: Page, agentId: FakeAgentId) {
  const payload = { key: STORAGE_KEY, id: agentId, env: fakeRuntimes[agentId].env };
  await installBrowserAgentConfig(page, agentId);
  await page.evaluate(installConfig, payload);
}

async function setBrowserByokOpenCodeConfig(page: Page) {
  await installBrowserByokOpenCodeConfig(page);
  await page.evaluate(installByokOpenCodeConfig, { key: STORAGE_KEY });
}

async function installBrowserAgentConfig(page: Page, agentId: FakeAgentId) {
  await page.addInitScript(installConfig, {
    key: STORAGE_KEY,
    id: agentId,
    env: fakeRuntimes[agentId].env,
  });
}

async function installBrowserByokOpenCodeConfig(page: Page) {
  await page.addInitScript(installByokOpenCodeConfig, { key: STORAGE_KEY });
}

function installConfig({ key, id, env }: { key: string; id: string; env: Record<string, string> }) {
  window.localStorage.setItem(
    key,
    JSON.stringify({
      mode: 'daemon',
      apiKey: '',
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-sonnet-4-5',
      agentId: id,
      skillId: null,
      onboardingCompleted: true,
      agentModels: { [id]: { model: 'default', reasoning: 'default' } },
      agentCliEnv: { [id]: env },
    }),
  );
}

function installByokOpenCodeConfig({ key }: { key: string }) {
  window.localStorage.setItem(
    key,
    JSON.stringify({
      // In 'daemon' mode the app replaces this runtime without a key by an agent it finds.
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: '',
      baseUrl: '',
      model: 'default',
      agentId: 'byok-opencode',
      skillId: null,
      onboardingCompleted: true,
      agentModels: { 'byok-opencode': { model: 'default', reasoning: 'default' } },
      agentCliEnv: {},
    }),
  );
}

async function expectBrowserAgentConfig(page: Page, agentId: string) {
  await expect
    .poll(async () => page.evaluate(({ key }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      try {
        return JSON.parse(raw).agentId ?? null;
      } catch {
        return null;
      }
    }, { key: STORAGE_KEY }), { timeout: 10_000 })
    .toBe(agentId);
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/app-config');
      if (!response.ok()) return null;
      const body = (await response.json()) as { config?: { agentId?: string } };
      return body.config?.agentId ?? null;
    }, { timeout: 10_000 })
    .toBe(agentId);
}

async function resetDaemonAppConfig(page: Page) {
  const response = await page.request.put('/api/app-config', {
    data: {
      onboardingCompleted: true,
      agentId: 'mock',
      agentModels: {},
      agentCliEnv: {},
      skillId: null,
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

// App configuration changes require an idle daemon. A file can appear before
// the turn is committed, so wait for the actual run before switching projects.
async function sendAndFinish(page: Page, prompt: string) {
  const response = await sendPrompt(page, prompt);
  const { runId } = await response.json() as { runId: string };
  await expectRunSucceeded(page, runId);
}

async function expectRunSucceeded(page: Page, runId: string) {
  await expect
    .poll(async () => {
      const status = await page.request.get(`/api/runs/${runId}`);
      if (!status.ok()) return `http-${status.status()}`;
      const body = (await status.json()) as { status: string };
      return body.status;
    }, { timeout: 60_000 })
    .toBe('succeeded');
}

async function startRunAndWaitForSuccess(
  page: Page,
  options: {
    agentId: FakeAgentId;
    projectId: string;
    conversationId: string;
    message: string;
    expectedOutput?: string;
  },
) {
  const requestId = `fake-${options.agentId}-${Date.now()}`;
  const response = await page.request.post('/api/runs', {
    data: {
      agentId: options.agentId,
      message: options.message,
      projectId: options.projectId,
      conversationId: options.conversationId,
      assistantMessageId: `assistant-${requestId}`,
      clientRequestId: requestId,
      skillId: null,
      model: 'default',
      reasoning: 'default',
    },
  });
  expect(response.ok(), `POST /api/runs returned ${response.status()}`).toBeTruthy();
  const { runId } = (await response.json()) as { runId: string };

  await expectRunSucceeded(page, runId);

  if (options.expectedOutput) {
    const events = await page.request.get(`/api/runs/${runId}/events`);
    expect(events.ok()).toBeTruthy();
    await expect(events.text()).resolves.toContain(options.expectedOutput);
  }
}

async function expectProjectFileToContain(
  page: Page,
  projectId: string,
  fileName: string,
  expected: string,
) {
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/projects/${projectId}/files/${fileName}`);
      if (!response.ok()) return '';
      return response.text();
    }, { timeout: 15_000 })
    .toContain(expected);
}

async function readProjectFile(page: Page, projectId: string, fileName: string): Promise<string> {
  const response = await page.request.get(`/api/projects/${projectId}/files/${fileName}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.text();
}

async function expectProjectFilesToContain(
  page: Page,
  projectId: string,
  expectedNames: string[],
  // The first run after a fresh daemon starts can take 15 s on Windows to reach its agent.
  timeout = T.long,
) {
  await expect
    .poll(async () => {
      try {
        const files = await listProjectFiles(page, projectId);
        return files.map((file) => file.name);
      } catch {
        return [];
      }
    }, { timeout })
    .toEqual(expect.arrayContaining(expectedNames));
}

async function listProjectFiles(
  page: Page,
  projectId: string,
) {
  const response = await page.request.get(`/api/projects/${projectId}/files`);
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { files: Array<{ kind: string; name: string }> };
  return body.files;
}

async function currentProjectContext(
  page: Page,
): Promise<{ conversationId: string; projectId: string }> {
  const { projectId } = currentProject(page);
  const response = await page.request.get(`/api/projects/${projectId}/conversations`);
  expect(response.ok()).toBeTruthy();
  const { conversations } = (await response.json()) as {
    conversations: Array<{ id: string; updatedAt: number }>;
  };
  const active = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!active) {
    throw new Error(`no conversations found for project ${projectId}`);
  }
  return { projectId, conversationId: active.id };
}

async function expectRestoredDelayedAssistantMessage(
  page: Page,
  projectId: string,
  conversationId: string,
  options: {
    expectedUserMessages?: number;
    expectedAssistantMessages?: number;
    requireRunId?: boolean;
    expectedThinking?: boolean;
    producedFiles?: string[];
  } = {},
) {
  await expect
    .poll(async () => {
      const messages = await listConversationMessages(page, projectId, conversationId);
      const assistant = messages.filter((message) => message.role === 'assistant').at(-1);
      return {
        userMessages: messages.filter((message) => message.role === 'user').length,
        assistantMessages: messages.filter((message) => message.role === 'assistant').length,
        hasRunId: Boolean(assistant?.runId),
        runStatus: assistant?.runStatus ?? null,
        producedFiles: assistant?.producedFiles?.map((file) => file.name) ?? [],
        hasThinking: Boolean(assistant?.events?.some((event) => event.kind === 'thinking')),
      };
    }, { timeout: 15_000 })
    .toEqual({
      userMessages: options.expectedUserMessages ?? expect.any(Number),
      assistantMessages: options.expectedAssistantMessages ?? 1,
      hasRunId: options.requireRunId ? true : expect.any(Boolean),
      runStatus: 'succeeded',
      producedFiles: options.producedFiles ?? [DELAYED_FILE],
      hasThinking: options.expectedThinking ?? true,
    });
}

async function expectPersistedAssistantContent(
  page: Page,
  projectId: string,
  conversationId: string,
  expectedContent: string,
) {
  await expect.poll(async () => {
    const messages = await listConversationMessages(page, projectId, conversationId);
    return messages.filter((message) => message.role === 'assistant').at(-1)?.content ?? '';
  }, { timeout: 15_000 }).toContain(expectedContent);
}

async function expectPersistedAssistantErrorDetail(
  page: Page,
  projectId: string,
  conversationId: string,
  expectedDetail: string,
) {
  await expect.poll(async () => {
    const messages = await listConversationMessages(page, projectId, conversationId);
    const assistant = messages.find((message) => message.role === 'assistant');
    const errorEvent = [...(assistant?.events ?? [])]
      .reverse()
      .find((event) => event.kind === 'status' && event.label === 'error');
    return errorEvent?.detail ?? '';
  }, { timeout: 15_000 }).toContain(expectedDetail);
}

async function listConversationMessages(
  page: Page,
  projectId: string,
  conversationId: string,
) {
  const response = await page.request.get(
    `/api/projects/${projectId}/conversations/${conversationId}/messages`,
  );
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as {
    messages: Array<{
      id: string;
      role: string;
      content?: string;
      runId?: string;
      runStatus?: string;
      events?: Array<{
        kind: string;
        label?: string;
        content?: string;
        detail?: string;
        isError?: boolean;
        name?: string;
      }>;
      producedFiles?: Array<{ name: string }>;
      traceObjectFiles?: Array<{ name: string }>;
      resultDeliveryState?: string;
    }>;
  };
  return body.messages;
}

function isCreateRunResponse(response: Response): boolean {
  const url = new URL(response.url());
  return url.pathname === '/api/runs' && response.request().method() === 'POST';
}

function isCreateRunRequest(request: Request): boolean {
  const url = new URL(request.url());
  return url.pathname === '/api/runs' && request.method() === 'POST';
}

function isCreateProjectRequest(request: Request): boolean {
  const url = new URL(request.url());
  return url.pathname === '/api/projects' && request.method() === 'POST';
}

function expectCreateRunAgentId(response: Response, agentId: string) {
  expect(response.request().postDataJSON()).toMatchObject({ agentId });
}

function currentProject(page: Page): { projectId: string } {
  const current = new URL(page.url());
  const [, projects, projectId] = current.pathname.split('/');
  if (projects !== 'projects' || !projectId) {
    throw new Error(`unexpected project route: ${current.pathname}`);
  }
  return { projectId };
}
